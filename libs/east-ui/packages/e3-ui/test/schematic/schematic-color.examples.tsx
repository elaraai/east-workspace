/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Schematic coloured over a record read a page at a time
 * (east-workspace#2172): what a colouring needs of every item — whose they
 * are, the lowest and the highest of what they draw — is read off an index of
 * the record that starts with the field, whatever the window and the rail
 * hold, so the colouring names neither its values nor its ends. Some of the
 * items run warm and hot, and say so whatever they are coloured by.
 */

import { DictType, East, FloatType, NullType, OptionType, StringType, StructType, VariantType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Color, Data, Record, Schematic } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** How a rack runs: a planned one is not in service yet. */
export const SchematicColorAlarm = VariantType({ ok: NullType, warm: NullType, hot: NullType, planned: NullType });
/** A rack: whose it is, what it draws, how it runs, and its centre, none for one not placed yet, in a box 0.8 m by 1.2 m. */
export const SchematicColorRack = StructType({
    name: StringType, owner: StringType, kw: FloatType, alarm: SchematicColorAlarm,
    x: OptionType(FloatType), y: OptionType(FloatType), w: FloatType, h: FloatType,
});
/** A hall of the floor: its box and its name. */
export const SchematicColorHall = StructType({ name: StringType, x: FloatType, y: FloatType, w: FloatType, h: FloatType });

/** Two halls' racks, and two with no place yet, read through their indexes. */
export const schematicColorRacks = e3.record("schematic_color_racks", DictType(StringType, SchematicColorRack), {
    initial: new Map([
        ["A01", { name: "A01", owner: "Harbour Labs", kw: 2.4, alarm: variant("ok", null), x: some(2.0), y: some(2.5), w: 0.8, h: 1.2 }],
        ["A02", { name: "A02", owner: "Granite Mill", kw: 3.1, alarm: variant("ok", null), x: some(4.5), y: some(2.5), w: 0.8, h: 1.2 }],
        ["A03", { name: "A03", owner: "Elmway College", kw: 7.8, alarm: variant("warm", null), x: some(7.0), y: some(2.5), w: 0.8, h: 1.2 }],
        ["A04", { name: "A04", owner: "Harbour Labs", kw: 9.6, alarm: variant("hot", null), x: some(9.5), y: some(2.5), w: 0.8, h: 1.2 }],
        ["A05", { name: "A05", owner: "Granite Mill", kw: 5.2, alarm: variant("ok", null), x: some(12.0), y: some(2.5), w: 0.8, h: 1.2 }],
        ["B01", { name: "B01", owner: "Elmway College", kw: 4.4, alarm: variant("ok", null), x: some(2.0), y: some(8.5), w: 0.8, h: 1.2 }],
        ["B02", { name: "B02", owner: "Harbour Labs", kw: 8.3, alarm: variant("warm", null), x: some(4.5), y: some(8.5), w: 0.8, h: 1.2 }],
        ["B03", { name: "B03", owner: "Quay House", kw: 1.2, alarm: variant("planned", null), x: some(7.0), y: some(8.5), w: 0.8, h: 1.2 }],
        ["B04", { name: "B04", owner: "Quay House", kw: 6.0, alarm: variant("ok", null), x: some(9.5), y: some(8.5), w: 0.8, h: 1.2 }],
        ["B05", { name: "B05", owner: "Granite Mill", kw: 6.9, alarm: variant("ok", null), x: some(12.0), y: some(8.5), w: 0.8, h: 1.2 }],
        ["C01", { name: "C01", owner: "Harbour Labs", kw: 3.0, alarm: variant("planned", null), x: none, y: none, w: 0.8, h: 1.2 }],
        ["C02", { name: "C02", owner: "Elmway College", kw: 9.0, alarm: variant("planned", null), x: none, y: none, w: 0.8, h: 1.2 }],
    ]),
    indexes: (index) => ({
        // The racks the window shows: what the canvas reads them through.
        schematic_color_racks_by_area: index.area({ x: "x", y: "y", width: "w", height: "h", at: "centre", cell: 0.01 }),
        // The racks by owner, and by power: what a colouring by either reads its values and its ends off.
        schematic_color_racks_by_owner: index.on(["owner"]),
        schematic_color_racks_by_kw: index.on(["kw"]),
    }),
    mutations: (mutation) => ({
        // The racks' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** The halls the racks stand in. */
export const schematicColorHalls = e3.record("schematic_color_halls", DictType(StringType, SchematicColorHall), {
    initial: new Map([
        ["hall-1", { name: "Hall 1", x: 0.5, y: 0.5, w: 13.0, h: 4.5 }],
        ["hall-2", { name: "Hall 2", x: 0.5, y: 6.5, w: 13.0, h: 4.5 }],
    ]),
});

export const schematicColorRecords = example({
    keywords: ["Schematic", "Schematic.items", "Color", "Color.category", "Color.range", "Color.when", "color", "colour", "colour by", "Colour by", "initialColor", "Data.bindPaged", "indexes",
        "index.on", "index.area", "values", "ends", "min", "max", "alarm", "status", "Slice.bindRecords", "paged", "records", "#2172"],
    description: "Colour a Schematic's items over a record too large to read whole: a data centre's racks, read a window at a time through their area index, coloured by owner or by the power they draw with neither named. `Color.category` gives no `values` and `Color.range` no `min` or `max`: each is read off the index of the record that starts with its field (`index.on([\"owner\"])`, `index.on([\"kw\"])`), which the page lists in `Data.bindPaged`'s `indexes` beside the area index. They are every rack's, whatever the window and the rail hold, so a colour means one thing while the floor is panned. `Color.when` colours the racks past a limit. A rack running warm or hot keeps its alarm as the edge of its dot, whatever it is coloured by.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const racks = $.let(Record.bind(schematicColorRacks));
            const entries = $.let(Data.bindPaged(schematicColorRacks));
            const halls = $.let(Data.bind(schematicColorHalls));
            // The rail's one source: the area index the window is read through, and an index for each colouring.
            const slice = $.let(Slice.bindRecords("ex.schematicColorRecords", {
                racks: {
                    source: Data.bindPaged(schematicColorRacks, {
                        indexes: ["schematic_color_racks_by_area", "schematic_color_racks_by_owner", "schematic_color_racks_by_kw"],
                    }),
                    icon: { prefix: "fas", name: "server" }, fields: { owner: { label: "Owner" } },
                },
            }));
            return (
                <Box height="640px">
                    <Schematic
                        id="schematicColorRecords"
                        extent={{ width: 14, height: 11.5 }}
                        scaleUnit="m"
                        slice={{ slice }}
                        library={[Schematic.library.index(), Schematic.library.backlog()]}
                        inspector
                        items={{
                            racks: Schematic.items(racks, {
                                name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name", entries,
                                sublabel: (rack) => rack.owner,
                                metric: (rack) => some(East.str`${East.Float.printFixed(rack.kw, 1n)} kW`),
                                status: { field: "alarm", cases: {
                                    ok: { label: "OK", tone: variant("success", null), ring: false },
                                    warm: { label: "Warm", tone: variant("warning", null), ring: false },
                                    hot: { label: "Hot", tone: variant("danger", null), ring: false },
                                    planned: { label: "Planned", tone: variant("neutral", null), ring: true },
                                } },
                                color: {
                                    owner: Color.category(SchematicColorRack, "owner", { label: "Owner" }),
                                    power: Color.range(SchematicColorRack, "kw", { label: "Power, kW" }),
                                    limits: Color.when(SchematicColorRack, [
                                        { label: "Over 8 kW", color: "danger", if: (rack) => rack.kw.greater(8.0) },
                                        { label: "Over 6 kW", color: "warning", if: (rack) => rack.kw.greater(6.0) },
                                    ], { label: "Power, limits" }),
                                },
                            }),
                        }}
                        zones={{
                            halls: Schematic.zones(halls, { name: "Hall", icon: "warehouse", x: "x", y: "y", width: "w", height: "h", label: "name" }),
                        }}
                        initialColor="owner"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
