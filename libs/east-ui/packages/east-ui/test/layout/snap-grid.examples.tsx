/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/east-ui */
import { ArrayType, DateTimeType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType, example, none, some, variant } from "@elaraai/east";
import { BarStrip, Box, Chart, Dock, Format, HStack, Library, MetricChip, Reactive, SnapGrid, Sparkline, Stat, State, Status, Table, Text, UIComponentType } from "@elaraai/east-ui";

export const snapGridPage = example({
    keywords: [
        "SnapGrid", "tiles", "tile", "grid", "px grid", "page", "canvas", "cell", "SnapGrid.cell", "SnapGrid.group", "group",
        "row", "rows", "column", "across", "down", "parent", "nested", "width", "height", "share", "fixed", "content",
        "Size", "Direction", "frame", "stretch", "responsive", "Studio", "KPI", "Stat", "MetricChip", "Chart", "Area",
        "BarStrip", "Table", "Status", "placement", "kind", "match",
    ],
    description: "A page of tiles in rows on the px grid — a row of four KPI tiles a quarter of its width each, as tall as the tallest; the revenue trend 220 px high beside the regional breakdown, as tall as its row; and the accounts table below at its content's height — each placement a group or a tile, a tile's content chosen by its kind",
    fn: East.function([], UIComponentType, ($) => {
        const Kpi = StructType({ label: StringType, value: FloatType, format: Format.Types.Tick, change: StringType, tone: MetricChip.Types.Tone });
        const Kind = VariantType({ kpi: Kpi, trend: NullType, breakdown: NullType, accounts: NullType });
        // A placement is a group — a row, across — or a tile of a kind; `parent` names the group it sits in, and the
        // placements with none are the page's column, top to bottom.
        const Node = VariantType({ group: SnapGrid.Types.Direction, tile: Kind });
        const Placement = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size, node: Node });
        const placements = $.const([
            { id: "kpis", parent: none, width: variant("share", 100.0), height: variant("content", null), node: variant("group", variant("across", null)) },
            { id: "revenue", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), node: variant("tile", variant("kpi", {
                label: "Revenue", value: 1284000.0, format: Format.Currency({ currency: "USD", compact: "short", maximumFractionDigits: 2n }),
                change: "▲ 6.4% vs Q2", tone: variant("positive", null),
            })) },
            { id: "orders", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), node: variant("tile", variant("kpi", {
                label: "Orders", value: 8412.0, format: Format.Number(), change: "▲ 2.1%", tone: variant("positive", null),
            })) },
            { id: "avg-ticket", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), node: variant("tile", variant("kpi", {
                label: "Avg ticket", value: 152.0, format: Format.Currency({ currency: "USD", maximumFractionDigits: 0n }),
                change: "▼ 1.3%", tone: variant("negative", null),
            })) },
            { id: "fill-rate", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), node: variant("tile", variant("kpi", {
                label: "Fill rate", value: 0.94, format: Format.Percent({ maximumFractionDigits: 0n }), change: "— on target", tone: variant("neutral", null),
            })) },
            { id: "charts", parent: none, width: variant("share", 100.0), height: variant("content", null), node: variant("group", variant("across", null)) },
            { id: "revenue-trend", parent: some("charts"), width: variant("share", 66.67), height: variant("fixed", 220n), node: variant("tile", variant("trend", null)) },
            { id: "breakdown", parent: some("charts"), width: variant("share", 33.33), height: variant("share", 100.0), node: variant("tile", variant("breakdown", null)) },
            { id: "accounts", parent: none, width: variant("share", 100.0), height: variant("content", null), node: variant("tile", variant("accounts", null)) },
        ], ArrayType(Placement));
        const Day = StructType({ day: DateTimeType, revenue: FloatType });
        const revenue = $.const([
            { day: new Date("2026-02-12T00:00:00Z"), revenue: 2640000.0 },
            { day: new Date("2026-02-15T00:00:00Z"), revenue: 2750000.0 },
            { day: new Date("2026-02-18T00:00:00Z"), revenue: 2700000.0 },
            { day: new Date("2026-02-21T00:00:00Z"), revenue: 2900000.0 },
            { day: new Date("2026-02-24T00:00:00Z"), revenue: 2830000.0 },
            { day: new Date("2026-02-27T00:00:00Z"), revenue: 3010000.0 },
            { day: new Date("2026-03-02T00:00:00Z"), revenue: 2960000.0 },
            { day: new Date("2026-03-05T00:00:00Z"), revenue: 3180000.0 },
            { day: new Date("2026-03-08T00:00:00Z"), revenue: 3090000.0 },
            { day: new Date("2026-03-11T00:00:00Z"), revenue: 3300000.0 },
            { day: new Date("2026-03-14T00:00:00Z"), revenue: 3220000.0 },
            { day: new Date("2026-03-18T00:00:00Z"), revenue: 3430000.0 },
            { day: new Date("2026-03-22T00:00:00Z"), revenue: 3380000.0 },
        ], ArrayType(Day));
        const Account = StructType({ account: StringType, owner: StringType, revenue: FloatType, status: StringType, tone: Status.Types.Value });
        const accounts = $.const([
            { account: "Aster Retail", owner: "M. Lee", revenue: 6810.0, status: "Active", tone: variant("success", null) },
            { account: "Meridian Foods", owner: "A. Fox", revenue: 4200.0, status: "Active", tone: variant("success", null) },
            { account: "Cedar Logistics", owner: "R. Yu", revenue: 2850.0, status: "At risk", tone: variant("warning", null) },
        ], ArrayType(Account));
        const statusCell = $.const(East.function([Table.Types.CellRenderContext], UIComponentType, ($, ctx) => {
            const account = $.let(accounts.get(ctx.rowIndex));
            return <Status value={account.tone} label={<Text>{account.status}</Text>} />;
        }));
        return (
            <SnapGrid
                data={placements}
                cell={p => p.node.match({
                    group: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
                    tile: (_$, kind) => SnapGrid.cell({
                        key: p.id, parent: p.parent, width: p.width, height: p.height,
                        content: kind.match({
                            kpi: (_$2, k) => (
                                <Box padding={{ top: some("3"), right: some("4"), bottom: some("3"), left: some("4") }}>
                                    <Stat label={k.label} value={k.value} format={k.format}
                                        baseline={<MetricChip tone={k.tone}><Text>{k.change}</Text></MetricChip>} />
                                </Box>
                            ),
                            trend: () => (
                                <Box padding="4" height="100%">
                                    <Chart height="fill" grid
                                        layers={Chart.Area(revenue, { x: r => r.day, y: r => r.revenue }, { color: "brand.solid", fillOpacity: 0.08, curve: "linear" })}
                                        x={{
                                            format: Chart.format.date("MMM D"),
                                            tickValues: [
                                                new Date("2026-02-12T00:00:00Z"), new Date("2026-02-26T00:00:00Z"),
                                                new Date("2026-03-11T00:00:00Z"), new Date("2026-03-22T00:00:00Z"),
                                            ],
                                        }}
                                        y={{ format: Chart.format.compact(), domain: [2400000, 3600000], tickValues: [2400000, 2800000, 3200000, 3600000] }}
                                    />
                                </Box>
                            ),
                            breakdown: () => (
                                <Box padding={{ top: some("5"), right: some("4"), bottom: some("5"), left: some("4") }}>
                                    <BarStrip showValues={false} items={[
                                        { label: <Text>North</Text>, value: 42.0, trailing: <Text>42%</Text> },
                                        { label: <Text>South</Text>, value: 31.0, trailing: <Text>31%</Text> },
                                        { label: <Text>West</Text>, value: 27.0, trailing: <Text>27%</Text> },
                                    ]} />
                                </Box>
                            ),
                            accounts: () => (
                                <Table data={accounts} columns={{
                                    account: { header: "Account" },
                                    owner: { header: "Owner" },
                                    revenue: { header: "Revenue", format: Format.Currency({ currency: "USD", maximumFractionDigits: 0n }) },
                                    status: { header: "Status", render: statusCell },
                                }} />
                            ),
                        }),
                    }),
                })}
            />
        );
    }),
    inputs: [],
});

export const snapGridWireframe = example({
    keywords: [
        "SnapGrid", "wireframe", "thumbnail", "outline", "template", "preview", "page library", "variant", "tiles", "grid",
        "miniature", "blank", "empty", "group", "SnapGrid.group", "across", "share",
    ],
    description: "Pages as wireframes — each tile drawn as an outline at its size and its content left out, the page library's thumbnails of three pages, each framed by its host: rows of shares, a row of facts over a table, and a trend over a row of two regions; the last, with no cells, is the blank page",
    fn: East.function([], UIComponentType, ($) => {
        // `direction` is `some` for a group; each placement's sizes are shares of the room its group gives it.
        const Placement = StructType({
            id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size,
            direction: OptionType(SnapGrid.Types.Direction),
        });
        const overview = $.const([
            { id: "kpis", parent: none, width: variant("share", 100.0), height: variant("share", 16.0), direction: some(variant("across", null)) },
            { id: "revenue", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), direction: none },
            { id: "orders", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), direction: none },
            { id: "avg-ticket", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), direction: none },
            { id: "fill-rate", parent: some("kpis"), width: variant("share", 25.0), height: variant("share", 100.0), direction: none },
            { id: "charts", parent: none, width: variant("share", 100.0), height: variant("share", 56.0), direction: some(variant("across", null)) },
            { id: "revenue-trend", parent: some("charts"), width: variant("share", 66.67), height: variant("share", 100.0), direction: none },
            { id: "breakdown", parent: some("charts"), width: variant("share", 33.33), height: variant("share", 100.0), direction: none },
            { id: "accounts", parent: none, width: variant("share", 100.0), height: variant("share", 28.0), direction: none },
        ], ArrayType(Placement));
        const accountDetail = $.const([
            { id: "header", parent: none, width: variant("share", 100.0), height: variant("share", 12.0), direction: none },
            { id: "facts", parent: none, width: variant("share", 100.0), height: variant("share", 18.0), direction: some(variant("across", null)) },
            { id: "owner", parent: some("facts"), width: variant("share", 33.33), height: variant("share", 100.0), direction: none },
            { id: "revenue", parent: some("facts"), width: variant("share", 33.33), height: variant("share", 100.0), direction: none },
            { id: "status", parent: some("facts"), width: variant("share", 33.34), height: variant("share", 100.0), direction: none },
            { id: "orders", parent: none, width: variant("share", 100.0), height: variant("share", 70.0), direction: none },
        ], ArrayType(Placement));
        const regionalRollup = $.const([
            { id: "trend", parent: none, width: variant("share", 100.0), height: variant("share", 84.0), direction: none },
            { id: "regions", parent: none, width: variant("share", 100.0), height: variant("share", 16.0), direction: some(variant("across", null)) },
            { id: "north", parent: some("regions"), width: variant("share", 50.0), height: variant("share", 100.0), direction: none },
            { id: "south", parent: some("regions"), width: variant("share", 50.0), height: variant("share", 100.0), direction: none },
        ], ArrayType(Placement));
        const blank = $.const([], ArrayType(Placement));
        return (
            <HStack gap="4" align="stretch">
                <Box display="flex" flexDirection="column" width="160px" padding="3.5" background="bg.subtle">
                    <SnapGrid data={overview} variant="wireframe"
                        cell={p => p.direction.match({
                            some: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
                            none: () => SnapGrid.cell({ key: p.id, parent: p.parent, width: p.width, height: p.height, content: <Text>{p.id}</Text> }),
                        })} />
                </Box>
                <Box display="flex" flexDirection="column" width="160px" padding="3.5" background="bg.subtle">
                    <SnapGrid data={accountDetail} variant="wireframe"
                        cell={p => p.direction.match({
                            some: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
                            none: () => SnapGrid.cell({ key: p.id, parent: p.parent, width: p.width, height: p.height, content: <Text>{p.id}</Text> }),
                        })} />
                </Box>
                <Box display="flex" flexDirection="column" width="160px" padding="3.5" background="bg.subtle">
                    <SnapGrid data={regionalRollup} variant="wireframe"
                        cell={p => p.direction.match({
                            some: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
                            none: () => SnapGrid.cell({ key: p.id, parent: p.parent, width: p.width, height: p.height, content: <Text>{p.id}</Text> }),
                        })} />
                </Box>
                <Box display="flex" flexDirection="column" width="160px" padding="3.5" background="bg.subtle">
                    <SnapGrid data={blank} variant="wireframe"
                        cell={p => p.direction.match({
                            some: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
                            none: () => SnapGrid.cell({ key: p.id, parent: p.parent, width: p.width, height: p.height, content: <Text>{p.id}</Text> }),
                        })} />
                </Box>
            </HStack>
        );
    }),
    inputs: [],
});

export const snapGridEditor = example({
    keywords: [
        "SnapGrid", "edit", "editing", "builder", "canvas", "drag", "drop", "move", "resize", "width", "height", "share",
        "fixed", "content", "parent", "group", "nest", "row", "column", "edit.group", "select", "Library", "palette",
        "component library", "create", "Place", "GroupPlace", "onUpdate", "undo", "Save", "guides", "px grid", "Studio",
        "toolbar", "selection bar", "panes", "Dock", "zoom", "design width", "Desktop", "Tablet", "view", "viewState",
        "icon", "meta", "minWidth", "minHeight",
    ],
    description: "The builder's canvas — an editable SnapGrid over the page's tiles and groups in the builder's frame: one toolbar across it (a status, the grid chip, the width readout, the zoom, the history item and Desktop · Tablet), the component library in a pane beside the page, and the selection bar naming the selected tile; a component dropped beside a tile lands at the sizes the drop gives it — a KPI rail in a column at its content's height — in a new row or column where the drop makes one, and every move, resize and removal is a draft the history item undoes, redoes, discards and saves",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const Kind = VariantType({ kpis: NullType, breakdown: NullType, trend: NullType, orders: NullType, visits: NullType, board: NullType, roster: NullType });
            const Component = StructType({ id: StringType, name: StringType, meta: StringType, icon: StringType, group: StringType, kind: Kind });
            // The component library: what the operator can place, grouped.
            const library = $.const([
                { id: "kpi", name: "KPI rail", meta: "Stat ×4 · metrics.today", icon: "gauge-high", group: "Display", kind: variant("kpis", null) },
                { id: "region", name: "Breakdown bars", meta: "BarStrip · by region", icon: "chart-bar", group: "Display", kind: variant("breakdown", null) },
                { id: "trend", name: "Revenue trend", meta: "Chart.Area · 90 d", icon: "chart-area", group: "Charts", kind: variant("trend", null) },
                { id: "orders", name: "Orders by week", meta: "Chart.Column · 8 wk", icon: "chart-column", group: "Charts", kind: variant("orders", null) },
                { id: "spark", name: "Visits sparkline", meta: "Sparkline · 14 d", icon: "chart-line", group: "Charts", kind: variant("visits", null) },
                { id: "board", name: "Assignment board", meta: "Table · areas × shifts", icon: "border-all", group: "Collections", kind: variant("board", null) },
                { id: "roster", name: "Shift roster", meta: "Table · people × days", icon: "calendar-week", group: "Collections", kind: variant("roster", null) },
            ], ArrayType(Component));
            // The page's tiles and groups, held where the canvas writes them back: a group lays out the entries whose
            // `parent` names it, across or down.
            const Node = VariantType({ group: SnapGrid.Types.Direction, tile: Kind });
            const Tile = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size, name: StringType, node: Node });
            const tiles = $.let(State.bind([ArrayType(Tile)], "snap-grid-editor.tiles", [
                { id: "kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), name: "KPI rail", node: variant("tile", variant("kpis", null)) },
                { id: "charts", parent: none, width: variant("share", 100.0), height: variant("content", null), name: "Row", node: variant("group", variant("across", null)) },
                { id: "trend", parent: some("charts"), width: variant("share", 66.67), height: variant("content", null), name: "Revenue trend", node: variant("tile", variant("trend", null)) },
                { id: "region", parent: some("charts"), width: variant("share", 33.33), height: variant("share", 100.0), name: "Breakdown bars", node: variant("tile", variant("breakdown", null)) },
                { id: "board", parent: none, width: variant("share", 100.0), height: variant("content", null), name: "Assignment board", node: variant("tile", variant("board", null)) },
            ]));
            const selection = $.let(State.bind([SnapGrid.Types.UiState], "snap-grid-editor.selection", SnapGrid.uiState({ selected: "trend" })));
            // The design width and the zoom the toolbar sets, held where a preview beside it could read them.
            const view = $.let(State.bind([SnapGrid.Types.ViewState], "snap-grid-editor.view", SnapGrid.viewState()));
            // Each tile's icon and meta line, from its component in the library.
            const byKind = $.const(library.toDict((_$2, c) => c.kind.getTag(), (_$2, c) => c));
            // What the tiles show.
            const Kpi = StructType({ label: StringType, value: FloatType, format: Format.Types.Tick, change: StringType, tone: MetricChip.Types.Tone });
            const kpis = $.const([
                { label: "Revenue", value: 1284000.0, format: Format.Currency({ currency: "USD", compact: "short", maximumFractionDigits: 2n }), change: "▲ 6.4%", tone: variant("positive", null) },
                { label: "Orders", value: 8412.0, format: Format.Number(), change: "▲ 2.1%", tone: variant("positive", null) },
                { label: "Avg ticket", value: 152.0, format: Format.Currency({ currency: "USD", maximumFractionDigits: 0n }), change: "▼ 1.3%", tone: variant("negative", null) },
                { label: "Fill rate", value: 0.94, format: Format.Percent({ maximumFractionDigits: 0n }), change: "— flat", tone: variant("neutral", null) },
            ], ArrayType(Kpi));
            const Day = StructType({ day: DateTimeType, revenue: FloatType });
            const revenue = $.const([
                { day: new Date("2026-02-12T00:00:00Z"), revenue: 2640000.0 },
                { day: new Date("2026-02-15T00:00:00Z"), revenue: 2750000.0 },
                { day: new Date("2026-02-18T00:00:00Z"), revenue: 2700000.0 },
                { day: new Date("2026-02-21T00:00:00Z"), revenue: 2900000.0 },
                { day: new Date("2026-02-24T00:00:00Z"), revenue: 2830000.0 },
                { day: new Date("2026-02-27T00:00:00Z"), revenue: 3010000.0 },
                { day: new Date("2026-03-02T00:00:00Z"), revenue: 2960000.0 },
                { day: new Date("2026-03-05T00:00:00Z"), revenue: 3180000.0 },
                { day: new Date("2026-03-08T00:00:00Z"), revenue: 3090000.0 },
                { day: new Date("2026-03-11T00:00:00Z"), revenue: 3300000.0 },
                { day: new Date("2026-03-14T00:00:00Z"), revenue: 3220000.0 },
                { day: new Date("2026-03-18T00:00:00Z"), revenue: 3430000.0 },
                { day: new Date("2026-03-22T00:00:00Z"), revenue: 3380000.0 },
            ], ArrayType(Day));
            const Week = StructType({ week: StringType, orders: IntegerType });
            const orders = $.const([
                { week: "W9", orders: 96n }, { week: "W10", orders: 158n }, { week: "W11", orders: 214n }, { week: "W12", orders: 271n },
                { week: "W13", orders: 248n }, { week: "W14", orders: 196n }, { week: "W15", orders: 132n }, { week: "W16", orders: 74n },
            ], ArrayType(Week));
            const visits = $.const([412.0, 438.0, 401.0, 466.0, 490.0, 455.0, 512.0, 538.0, 501.0, 560.0, 587.0, 549.0, 603.0, 621.0], ArrayType(FloatType));
            return (
                <SnapGrid
                    data={tiles}
                    ui={selection}
                    view={view}
                    sources={["palette"]}
                    guides
                    width="1440px"
                    widths={[
                        { label: "Desktop", icon: "desktop", width: "1440px" },
                        { label: "Tablet", icon: "tablet-screen-button", width: "1024px" },
                    ]}
                    toolbar={{ start: [<Status label="Draft" ring showIcon={false} />] }}
                    panes={{
                        start: (
                            <Dock icon="shapes" label="Components" badge="7" expandedSize="264px" surface="shell">
                                <Library id="palette" data={library}
                                    item={c => ({ key: c.id, label: c.name, sublabel: c.meta, icon: c.icon })}
                                    groupBy={[{ key: "category", label: "Category", value: c => c.group }]}
                                    search={c => c.name} />
                            </Dock>
                        ),
                    }}
                    cell={t => t.node.match({
                        group: (_$2, direction) => SnapGrid.group({ key: t.id, parent: t.parent, direction, width: t.width, height: t.height, label: some(t.name) }),
                        tile: (_$2, kind) => SnapGrid.cell({
                            key: t.id, parent: t.parent, width: t.width, height: t.height, label: some(t.name),
                            icon: some(byKind.get(kind.getTag()).icon),
                            meta: some(byKind.get(kind.getTag()).meta),
                            // The least each tile is laid out at, a drag included: four stats side by side, a chart's plot, a table's columns.
                            minWidth: kind.match({
                                kpis: () => some(560n), breakdown: () => some(160n), trend: () => some(200n), orders: () => some(200n),
                                visits: () => some(240n), board: () => some(240n), roster: () => some(240n),
                            }),
                            minHeight: kind.match({
                                kpis: () => some(100n), breakdown: () => some(120n), trend: () => some(140n), orders: () => some(140n),
                                visits: () => some(80n), board: () => some(160n), roster: () => some(160n),
                            }),
                            content: kind.match({
                                kpis: () => (
                                    <HStack gap="0" align="stretch">
                                        {kpis.map(($3, k, i) => (
                                            <Box flex="1" borderColor="border.subtle"
                                                borderWidth={i.equal(kpis.size().subtract(1n)).ifElse(_$4 => "0", _$4 => "0 1px 0 0")}
                                                padding={{ top: some("3"), right: some("4"), bottom: some("3"), left: some("4") }}>
                                                <Stat label={k.label} value={k.value} format={k.format}
                                                    baseline={<MetricChip tone={k.tone}><Text>{k.change}</Text></MetricChip>} />
                                            </Box>
                                        ))}
                                    </HStack>
                                ),
                                breakdown: () => (
                                    <Box padding="4">
                                        <BarStrip showValues={false} items={[
                                            { label: <Text>North</Text>, value: 42.0, trailing: <Text>42%</Text> },
                                            { label: <Text>South</Text>, value: 31.0, trailing: <Text>31%</Text> },
                                            { label: <Text>West</Text>, value: 27.0, trailing: <Text>27%</Text> },
                                        ]} />
                                    </Box>
                                ),
                                // A plot's natural height is its box's; a tile given a height gives it that one.
                                trend: () => (
                                    <Box height="168px" padding={{ top: some("4"), right: some("4"), bottom: some("3"), left: some("3") }}>
                                        <Chart height="fill" grid
                                            layers={Chart.Area(revenue, { x: r => r.day, y: r => r.revenue }, { color: "brand.solid", fillOpacity: 0.08, curve: "linear" })}
                                            x={{
                                                format: Chart.format.date("MMM D"),
                                                tickValues: [
                                                    new Date("2026-02-12T00:00:00Z"), new Date("2026-02-26T00:00:00Z"),
                                                    new Date("2026-03-11T00:00:00Z"), new Date("2026-03-22T00:00:00Z"),
                                                ],
                                            }}
                                            y={{ format: Chart.format.compact(), domain: [2400000, 3600000], tickValues: [2400000, 2800000, 3200000, 3600000] }}
                                        />
                                    </Box>
                                ),
                                orders: () => (
                                    <Box height="168px" padding={{ top: some("4"), right: some("4"), bottom: some("3"), left: some("3") }}>
                                        <Chart height="fill" grid layers={Chart.Column(orders, { x: w => w.week, y: w => w.orders }, { color: "brand.solid" })}
                                            y={{ format: Chart.format.compact() }} />
                                    </Box>
                                ),
                                visits: () => (
                                    <HStack gap="5" align="center" padding={{ top: some("3"), right: some("5"), bottom: some("3"), left: some("5") }}>
                                        <Stat label="Visits · 14 d" value={9840.0} format={Format.Number()} />
                                        <Box flex="1" minWidth="0" height="48px">
                                            <Sparkline data={visits} type="area" height="100%" />
                                        </Box>
                                    </HStack>
                                ),
                                board: () => (
                                    <Table data={[
                                        { area: "North", shift: "AM", people: "A.F., R.Y.", required: 2n },
                                        { area: "North", shift: "PM", people: "Open", required: 1n },
                                        { area: "North", shift: "Night", people: "M.L.", required: 1n },
                                        { area: "South", shift: "AM", people: "K.A.", required: 1n },
                                        { area: "South", shift: "PM", people: "T.I., P.R.", required: 2n },
                                        { area: "South", shift: "Night", people: "Open", required: 1n },
                                    ]} columns={["area", "shift", "people", "required"]} />
                                ),
                                roster: () => (
                                    <Table data={[
                                        { person: "A.F.", Mon: 8n, Tue: 8n, Wed: 0n, Thu: 0n, Fri: 0n },
                                        { person: "K.A.", Mon: 0n, Tue: 0n, Wed: 6n, Thu: 0n, Fri: 0n },
                                        { person: "M.L.", Mon: 0n, Tue: 0n, Wed: 0n, Thu: 8n, Fri: 6n },
                                    ]} columns={["person", "Mon", "Tue", "Wed", "Thu", "Fri"]} />
                                ),
                            }),
                        }),
                    })}
                    edit={{
                        key: "id", parent: "parent", width: "width", height: "height",
                        // A component dropped on the page: its library entry's name and kind, at the sizes the drop gives
                        // it — but a KPI rail landing in a column takes its content's height.
                        create: ($2, card, at) => {
                            const placed = $2.let(library.filter((_$3, c) => c.id.equal(card.key)).get(0n));
                            const height = $2.let(at.height, SnapGrid.Types.Size);
                            $2.if(placed.kind.hasTag("kpis"), ($3) => {
                                $3.if(at.direction.hasTag("down"), ($4) => { $4.assign(height, variant("content", null)); });
                            });
                            const node = $2.let(variant("tile", placed.kind), Node);
                            return { id: at.key, parent: at.parent, width: at.width, height, name: placed.name, node };
                        },
                        // A group the canvas makes, or turns: a row across, a column down.
                        group: ($2, at) => {
                            const name = $2.let(at.direction.hasTag("across").ifElse(_$3 => "Row", _$3 => "Column"));
                            const node = $2.let(variant("group", at.direction), Node);
                            return { id: at.key, parent: at.parent, width: at.width, height: at.height, name, node };
                        },
                    }}
                    editing={{ onUpdate: tiles.write }}
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const snapGridNested = example({
    keywords: [
        "SnapGrid", "nested", "group", "SnapGrid.group", "across", "down", "row", "column", "beside", "stacked", "side",
        "fixed", "share", "320 px", "40 60", "parent", "width", "height", "minWidth", "minHeight", "master-detail", "list",
        "detail", "support desk", "tickets", "messages", "response times", "Table", "Chart", "Line",
    ],
    description: "Rows and columns that nest — a support desk: its open tickets as a list 320 px wide down the page's side, beside a column of the picked ticket's messages as a table over its response times as a line chart, at 40 and 60 percent of the column's height; the list keeps its width on any screen wide enough, and the column takes the rest",
    fn: East.function([], UIComponentType, ($) => {
        const Kind = VariantType({ tickets: NullType, messages: NullType, response: NullType });
        // A placement is a group — across or down — or a tile of a kind; `parent` names the group it sits in.
        const Node = VariantType({ group: SnapGrid.Types.Direction, tile: Kind });
        const Placement = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size, node: Node });
        const placements = $.const([
            { id: "desk", parent: none, width: variant("share", 100.0), height: variant("share", 100.0), node: variant("group", variant("across", null)) },
            { id: "open-tickets", parent: some("desk"), width: variant("fixed", 320n), height: variant("share", 100.0), node: variant("tile", variant("tickets", null)) },
            { id: "ticket-detail", parent: some("desk"), width: variant("share", 100.0), height: variant("share", 100.0), node: variant("group", variant("down", null)) },
            { id: "ticket-messages", parent: some("ticket-detail"), width: variant("share", 100.0), height: variant("share", 40.0), node: variant("tile", variant("messages", null)) },
            { id: "response-times", parent: some("ticket-detail"), width: variant("share", 100.0), height: variant("share", 60.0), node: variant("tile", variant("response", null)) },
        ], ArrayType(Placement));
        const Ticket = StructType({ ticket: StringType, subject: StringType, priority: StringType });
        const tickets = $.const([
            { ticket: "T-1042", subject: "Refund not received", priority: "High" },
            { ticket: "T-1043", subject: "Cannot reset password", priority: "Normal" },
            { ticket: "T-1047", subject: "Order arrived damaged", priority: "High" },
            { ticket: "T-1050", subject: "Change delivery address", priority: "Low" },
            { ticket: "T-1051", subject: "Invoice shows wrong total", priority: "Normal" },
            { ticket: "T-1055", subject: "Account locked after update", priority: "Normal" },
        ], ArrayType(Ticket));
        const Message = StructType({ sent: StringType, from: StringType, text: StringType });
        const messages = $.const([
            { sent: "09:12", from: "Customer", text: "My refund for order 5521 has not arrived." },
            { sent: "09:40", from: "Agent", text: "I can see it was issued on Monday; banks take up to five days." },
            { sent: "10:05", from: "Customer", text: "It has been seven days now." },
            { sent: "10:21", from: "Agent", text: "I have raised it with payments and will update you today." },
        ], ArrayType(Message));
        const Day = StructType({ day: StringType, minutes: FloatType });
        const response = $.const([
            { day: "Mon", minutes: 42.0 }, { day: "Tue", minutes: 38.0 }, { day: "Wed", minutes: 51.0 },
            { day: "Thu", minutes: 33.0 }, { day: "Fri", minutes: 29.0 },
        ], ArrayType(Day));
        return (
            <SnapGrid
                data={placements}
                cell={p => p.node.match({
                    group: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
                    tile: (_$, kind) => SnapGrid.cell({
                        key: p.id, parent: p.parent, width: p.width, height: p.height,
                        // The least each is laid out at: a list's and a table's rows, a chart's plot.
                        minWidth: kind.match({ tickets: () => some(160n), messages: () => some(240n), response: () => some(200n) }),
                        minHeight: kind.match({ tickets: () => some(160n), messages: () => some(160n), response: () => some(140n) }),
                        content: kind.match({
                            tickets: () => <Table data={tickets} columns={["ticket", "subject", "priority"]} />,
                            messages: () => <Table data={messages} columns={["sent", "from", "text"]} />,
                            response: () => (
                                <Box padding="4" height="100%">
                                    <Chart height="fill" grid layers={Chart.Line(response, { x: d => d.day, y: d => d.minutes }, { color: "brand.solid" })} />
                                </Box>
                            ),
                        }),
                    }),
                })}
            />
        );
    }),
    inputs: [],
});
