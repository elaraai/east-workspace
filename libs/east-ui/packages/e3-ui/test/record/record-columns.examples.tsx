/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * The Record's Columns pane (east-workspace#1844): a network of monitoring
 * stations — where each stands, when it was last serviced, and the last
 * reading of each of its channels, a column a channel under the bank it is
 * wired to. The frame's start pane lists every column in the grid's order
 * under its group, the one bank of more than twelve channels closed to start;
 * its eyes hide columns from the grid and show them again, and the rail says
 * how many are hidden, its × showing them all. A group folds too, from its
 * label in the grid or its row in the pane: one stand-in column in its
 * columns' place, counting what each row holds of them. The same stations
 * with no pane — a group folding from its label still — and in a phone's
 * frame, where the pane is a tab of the strip at its foot. And a group the
 * page keeps unfolded (`foldable: false`): its label its words alone.
 */

import { BooleanType, DateTimeType, DictType, East, FloatType, IntegerType, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A bank of channels on a station's panel. */
export const Bank = StructType({ name: StringType });

/** A channel: its name, the bank it is wired to by the bank's code, and the unit it reads in, where it reads in one. */
export const Channel = StructType({ name: StringType, bank: StringType, unit: OptionType(StringType) });

/**
 * A station: its name, the site it stands at and its region, the day it was last serviced and every how many days it
 * is, whether it is in service, the last reading of each of its channels by the channel's code, and a note.
 */
export const Station = StructType({
    name: StringType,
    site: StringType,
    region: StringType,
    serviced: DateTimeType,
    interval: IntegerType,
    active: BooleanType,
    readings: DictType(StringType, FloatType),
    notes: StringType,
});

/** The banks, by code: the climate bank's fourteen channels, the power bank's four and the water bank's three. */
export const recordColumnsBanks = e3.record("record_columns_banks", DictType(StringType, Bank), {
    initial: new Map([
        ["B-1", { name: "Climate" }],
        ["B-2", { name: "Power" }],
        ["B-3", { name: "Water" }],
    ]),
});

/** The channels, by code, each on its bank. The UV index reads in no unit. */
export const recordColumnsChannels = e3.record("record_columns_channels", DictType(StringType, Channel), {
    initial: new Map([
        ["C-01", { name: "Air temp N", bank: "B-1", unit: some("°C") }],
        ["C-02", { name: "Air temp S", bank: "B-1", unit: some("°C") }],
        ["C-03", { name: "Air temp E", bank: "B-1", unit: some("°C") }],
        ["C-04", { name: "Air temp W", bank: "B-1", unit: some("°C") }],
        ["C-05", { name: "Humidity N", bank: "B-1", unit: some("%") }],
        ["C-06", { name: "Humidity S", bank: "B-1", unit: some("%") }],
        ["C-07", { name: "Humidity E", bank: "B-1", unit: some("%") }],
        ["C-08", { name: "Humidity W", bank: "B-1", unit: some("%") }],
        ["C-09", { name: "Wind speed", bank: "B-1", unit: some("m/s") }],
        ["C-10", { name: "Wind gust", bank: "B-1", unit: some("m/s") }],
        ["C-11", { name: "Pressure", bank: "B-1", unit: some("hPa") }],
        ["C-12", { name: "Rainfall", bank: "B-1", unit: some("mm") }],
        ["C-13", { name: "Solar", bank: "B-1", unit: some("W/m²") }],
        ["C-14", { name: "UV index", bank: "B-1", unit: none }],
        ["P-01", { name: "Battery", bank: "B-2", unit: some("V") }],
        ["P-02", { name: "Panel", bank: "B-2", unit: some("V") }],
        ["P-03", { name: "Load", bank: "B-2", unit: some("A") }],
        ["P-04", { name: "Charge", bank: "B-2", unit: some("%") }],
        ["W-01", { name: "Level", bank: "B-3", unit: some("m") }],
        ["W-02", { name: "Flow", bank: "B-3", unit: some("L/s") }],
        ["W-03", { name: "Turbidity", bank: "B-3", unit: some("NTU") }],
    ]),
});

/** The stations. The plateau's is out of service, and each reports only some of its channels. */
export const recordColumnsStations = e3.record("record_columns_stations", DictType(StringType, Station), {
    initial: new Map([
        ["S-101", {
            name: "Ridge", site: "North ridge", region: "North", serviced: new Date("2026-10-02T00:00:00Z"), interval: 90n, active: true,
            readings: new Map([["C-01", 14.2], ["C-05", 61.0], ["C-09", 4.8], ["C-11", 1012.4], ["P-01", 12.6], ["P-04", 88.0], ["W-01", 1.42]]),
            notes: "Mast re-guyed in October",
        }],
        ["S-102", {
            name: "Harbour", site: "East harbour", region: "East", serviced: new Date("2026-08-18T00:00:00Z"), interval: 60n, active: true,
            readings: new Map([["C-01", 17.9], ["C-02", 18.1], ["C-05", 74.0], ["C-10", 11.3], ["P-01", 12.9], ["W-01", 2.05], ["W-02", 0.8]]),
            notes: "",
        }],
        ["S-103", {
            name: "Valley", site: "Lower valley", region: "South", serviced: new Date("2026-11-20T00:00:00Z"), interval: 90n, active: true,
            readings: new Map([["C-03", 12.6], ["C-07", 82.0], ["C-12", 3.4], ["C-14", 2.0], ["P-02", 18.4], ["W-03", 4.1]]),
            notes: "",
        }],
        ["S-104", {
            name: "Plateau", site: "High plateau", region: "West", serviced: new Date("2026-06-30T00:00:00Z"), interval: 120n, active: false,
            readings: new Map([["C-04", 6.3], ["C-08", 55.0], ["C-13", 412.0], ["P-03", 0.4]]),
            notes: "Out of service for a panel replacement",
        }],
    ]),
    mutations: (mutation) => ({
        // The stations' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordColumns = example({
    keywords: ["Record", "Columns pane", "columns", "hide columns", "show columns", "column visibility", "eye", "columnsPane", "start pane",
        "column groups", "columnGroups", "columns from data", "each", "groups", "Record.register.members", "parent", "Show all",
        "fold a column group", "collapse columns", "stand-in", "#1844"],
    description: "The Record's Columns pane: the frame's start pane, collapsed until a viewer opens it, lists the columns in the grid's order — the title, then each column group's row with its columns under it, a row for each member of a column from data under the group its register makes, then the columns in no group — each with an eye that hides it from the grid or shows it again; a group's eye shows or hides every column under it, mixed while some are hidden. A group of more than twelve columns starts closed in the pane, and the pane searches headers, members and groups. While any column is hidden the rail says how many, its × showing them all, and the pane's foot says so with Show all. A conflict or an issue in a hidden column is still counted where it always is, and the rail's chip and the pane's rows flag it; Go to shows the column again and rings the cell. A monitoring network's stations: where each stands and when it was serviced, under two groups — a service interval under one day an issue of `ready` — and the last reading of each of its twenty-one channels, a column a channel under the bank it is wired to. A group folds as one, with nothing to write: a press on its label in the grid, or on Fold in its row of the pane, draws one stand-in column in the place of its columns shown — its header the fold's icon and how many it stands for, each row's cell how many of its cells there hold a value (`2 of 4`) and wearing what any of them wears, an unsaved change or a conflict — which edits nothing and which a paste, a fill and a clear pass over, saying so; the label, the stand-in's header, ⏎ on its cell and Go to on a place behind it unfold. What a viewer hides and folds is kept in their browser under the Record's name: no change to the record, and no step of its history",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const stations = $.let(Record.bind(recordColumnsStations));
            const bankRows = $.let(Data.bind(recordColumnsBanks));
            const channelRows = $.let(Data.bind(recordColumnsChannels));
            // A station is serviced every so many days: one at least.
            const readyStation = $.const(East.function([Record.Types.Draft(Station), Record.Types.DraftContext(Station)], Record.Types.Readiness, ($, row) => {
                const short = $.const(row.interval.match({ value: (_$2, days) => East.less(days, 1n) }, () => false));
                $.if(short, ($2) => {
                    $2.return(East.value(variant("incomplete", [{ field: "interval", message: "Give 1 day or more" }]), Record.Types.Readiness));
                });
                return East.value(variant("ready", null), Record.Types.Readiness);
            }));
            return (
                <Box height="440px">
                    <Record
                        record={stations}
                        title="Stations"
                        noun={{ singular: "station", plural: "stations" }}
                        // The stations come from the network's register: this page keeps them, and adds none.
                        edits={{ insertRows: false }}
                        ready={{ row: readyStation }}
                        registers={{
                            banks: Record.register.members(bankRows.read(), { kind: "bank", key: (_bank, code) => code, label: (bank) => bank.name }),
                            // Each channel stands under the bank it is wired to, and reads in its own unit.
                            channels: Record.register.members(channelRows.read(), {
                                kind: "channel", key: (_channel, code) => code, label: (channel) => channel.name,
                                parent: (channel) => some(channel.bank), unit: (channel) => channel.unit,
                            }),
                        }}
                        columns={{
                            name:     Record.column.title(Station, { header: "Station", width: "144px" }),
                            site:     Record.column.text(Station, { header: "Site", width: "144px" }),
                            region:   Record.column.text(Station, { header: "Region", width: "96px" }),
                            serviced: Record.column.date(Station, { header: "Serviced", width: "120px" }),
                            interval: Record.column.integer(Station, { header: "Every (days)", width: "112px" }),
                            active:   Record.column.toggle(Station, { header: "In service", width: "96px", on: "yes", off: "no" }),
                            // A column for each channel, under its bank: the station's last reading on it.
                            readings: Record.column.quantity(Station, { each: "channels", groups: "banks", width: "112px" }),
                            notes:    Record.column.text(Station, { header: "Notes", width: "240px" }),
                        }}
                        // Two groups of the author's; the channels are grouped by their banks.
                        columnGroups={[
                            { label: "Where", columnKeys: ["site", "region"] },
                            { label: "Service", columnKeys: ["serviced", "interval", "active"] },
                        ]}
                        inspector
                        name="recordColumns"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordColumnsNone = example({
    keywords: ["Record", "Columns pane", "columnsPane", "none", "no pane", "every column shown", "column groups", "fold a column group", "#1844"],
    description: "A Record with no Columns pane: `columnsPane=\"none\"` draws no start pane and shows every column, and its rail says nothing of hidden columns — whatever a viewer hid under the same name stays hidden nowhere here. A column group still folds from its label in the grid, and unfolds from its stand-in's header. The stations' names, sites, regions and service days, the two that say where under one group",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const stations = $.let(Record.bind(recordColumnsStations));
            return (
                <Box height="324px">
                    <Record
                        record={stations}
                        title="Stations"
                        noun={{ singular: "station", plural: "stations" }}
                        // The stations come from the network's register: this page keeps them, and adds none.
                        edits={{ insertRows: false }}
                        columns={{
                            name:     Record.column.title(Station, { header: "Station", width: "144px" }),
                            site:     Record.column.text(Station, { header: "Site", width: "144px" }),
                            region:   Record.column.text(Station, { header: "Region", width: "96px" }),
                            serviced: Record.column.date(Station, { header: "Serviced", width: "120px" }),
                        }}
                        // One group, which a viewer folds from its label.
                        columnGroups={[{ label: "Where", columnKeys: ["site", "region"] }]}
                        // The page shows every column, always.
                        columnsPane="none"
                        name="recordColumnsNone"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordColumnsUnfoldable = example({
    keywords: ["Record", "column groups", "columnGroups", "foldable", "fold a column group", "keep a group unfolded", "never fold", "stand-in", "#1844"],
    description: "A column group the page keeps unfolded: `foldable: false` on Where keeps a station's site and region in view — its label is its words alone, and its row in the Columns pane has no Fold — while Service folds from its label, or its Fold in the pane, as every group does unless its page says otherwise. The stations' names, where they stand, and when they were serviced and are due",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const stations = $.let(Record.bind(recordColumnsStations));
            return (
                <Box height="324px">
                    <Record
                        record={stations}
                        title="Stations"
                        noun={{ singular: "station", plural: "stations" }}
                        // The stations come from the network's register: this page keeps them, and adds none.
                        edits={{ insertRows: false }}
                        columns={{
                            name:     Record.column.title(Station, { header: "Station", width: "144px" }),
                            site:     Record.column.text(Station, { header: "Site", width: "144px" }),
                            region:   Record.column.text(Station, { header: "Region", width: "96px" }),
                            serviced: Record.column.date(Station, { header: "Serviced", width: "120px" }),
                            interval: Record.column.integer(Station, { header: "Every (days)", width: "112px" }),
                            active:   Record.column.toggle(Station, { header: "In service", width: "96px", on: "yes", off: "no" }),
                        }}
                        columnGroups={[
                            // Where a station stands stays in view: a viewer may fold Service, never Where.
                            { label: "Where", columnKeys: ["site", "region"], foldable: false },
                            { label: "Service", columnKeys: ["serviced", "interval", "active"] },
                        ]}
                        name="recordColumnsUnfoldable"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordColumnsMobile = example({
    keywords: ["Record", "Columns pane", "columns", "hide columns", "mobile", "phone", "compact", "pane strip", "phoneTabs", "pager", "#1844"],
    description: "recordColumns in a phone-width frame: the Columns pane is a tab of the pane strip on the frame's bottom edge, before Inspector, its detail the columns shown of all of them (`28 of 28`); a tap opens it over the whole frame. Inside, a 44px row a column — its kind and →, which closes the view and pages the grid to it, and its eye — under a row for each group. The title stays pinned at the left, and the pager steps through the columns shown alone",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const stations = $.let(Record.bind(recordColumnsStations));
            const bankRows = $.let(Data.bind(recordColumnsBanks));
            const channelRows = $.let(Data.bind(recordColumnsChannels));
            // A station is serviced every so many days: one at least.
            const readyStation = $.const(East.function([Record.Types.Draft(Station), Record.Types.DraftContext(Station)], Record.Types.Readiness, ($, row) => {
                const short = $.const(row.interval.match({ value: (_$2, days) => East.less(days, 1n) }, () => false));
                $.if(short, ($2) => {
                    $2.return(East.value(variant("incomplete", [{ field: "interval", message: "Give 1 day or more" }]), Record.Types.Readiness));
                });
                return East.value(variant("ready", null), Record.Types.Readiness);
            }));
            return (
                <Box width="390px" maxWidth="100%" height="760px">
                    <Record
                        record={stations}
                        title="Stations"
                        noun={{ singular: "station", plural: "stations" }}
                        // The stations come from the network's register: this page keeps them, and adds none.
                        edits={{ insertRows: false }}
                        ready={{ row: readyStation }}
                        registers={{
                            banks: Record.register.members(bankRows.read(), { kind: "bank", key: (_bank, code) => code, label: (bank) => bank.name }),
                            // Each channel stands under the bank it is wired to, and reads in its own unit.
                            channels: Record.register.members(channelRows.read(), {
                                kind: "channel", key: (_channel, code) => code, label: (channel) => channel.name,
                                parent: (channel) => some(channel.bank), unit: (channel) => channel.unit,
                            }),
                        }}
                        columns={{
                            name:     Record.column.title(Station, { header: "Station", width: "144px" }),
                            site:     Record.column.text(Station, { header: "Site", width: "144px" }),
                            region:   Record.column.text(Station, { header: "Region", width: "96px" }),
                            serviced: Record.column.date(Station, { header: "Serviced", width: "120px" }),
                            interval: Record.column.integer(Station, { header: "Every (days)", width: "112px" }),
                            active:   Record.column.toggle(Station, { header: "In service", width: "96px", on: "yes", off: "no" }),
                            // A column for each channel, under its bank: the station's last reading on it.
                            readings: Record.column.quantity(Station, { each: "channels", groups: "banks", width: "112px" }),
                            notes:    Record.column.text(Station, { header: "Notes", width: "240px" }),
                        }}
                        // Two groups of the author's; the channels are grouped by their banks.
                        columnGroups={[
                            { label: "Where", columnKeys: ["site", "region"] },
                            { label: "Service", columnKeys: ["serviced", "interval", "active"] },
                        ]}
                        inspector
                        name="recordColumnsMobile"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
