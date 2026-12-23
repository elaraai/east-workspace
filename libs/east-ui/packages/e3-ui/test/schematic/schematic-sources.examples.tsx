/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * A Schematic of racks from several systems (`e3.recordComposite`,
 * east-workspace#2079): each loaded rack names its source after its label.
 */

import { DictType, East, FloatType, StringType, StructType, example, variant } from "@elaraai/east";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Record, Schematic } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A rack: its name, its centre, its box and its model. */
export const SourcedRack = StructType({ name: StringType, x: FloatType, y: FloatType, w: FloatType, h: FloatType, model: StringType });
/** One source's racks, keyed by its own codes. */
const SourcedRackRows = DictType(StringType, SourcedRack);

/** The racks the asset register holds. */
export const sourcedRacksAssets = e3.input("sourced_racks_assets", SourcedRackRows, variant("value", new Map([
    ["1", { name: "A01", x: 2.6, y: 2.4, w: 3.6, h: 1.4, model: "42U · 8 kW" }],
    ["2", { name: "Core switch rack", x: 7.0, y: 2.4, w: 3.6, h: 1.4, model: "48U · 12 kW" }],
])));

/** The racks a colocation customer runs. */
export const sourcedRacksCustomer = e3.input("sourced_racks_customer", SourcedRackRows, variant("value", new Map([
    ["C", { name: "C01", x: 2.6, y: 6.4, w: 3.6, h: 1.4, model: "42U · 8 kW" }],
])));

/** The racks, one record: what two systems load, read only here, beside the racks the floor's team places itself. */
export const sourcedRacks = e3.recordComposite("sourced_racks", SourcedRack, {
    sources: (source) => ({
        assets: source.loadDiff(StringType, sourcedRacksAssets, East.function([SourcedRackRows], SourcedRackRows, (_$, rows) => rows)),
        customer: source.loadDiff(StringType, sourcedRacksCustomer, East.function([SourcedRackRows], SourcedRackRows, (_$, rows) => rows)),
        floor: source.mutations(StringType),
    }),
    initial: {
        floor: new Map([
            ["F-1", { name: "F01", x: 7.0, y: 6.4, w: 3.6, h: 1.4, model: "42U · 8 kW" }],
            ["F-2", { name: "F02", x: 11.4, y: 6.4, w: 3.6, h: 1.4, model: "42U · 8 kW" }],
        ]),
    },
    mutations: (mutation) => ({
        // The floor's own racks' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const schematicSources = example({
    keywords: ["Schematic", "Schematic.items", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded item", "read only", "locked", "origin"],
    description: "A Schematic over a composite record: each loaded rack names the system it came from after its label — a long label trimmed to fit, or an icon — and neither moves, resizes nor goes, saying why under it where that is tried; the floor's own racks draw no tag and take every gesture",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const racks = $.let(Record.bind(sourcedRacks, {
                sources: { assets: variant("label", "Asset register"), customer: variant("icon", { prefix: "fas", name: "building" }) },
            }));
            return (
                <Box height="520px">
                    <Schematic
                        id="schematicSources"
                        extent={{ width: 14, height: 9 }}
                        scaleUnit="m"
                        inspector
                        items={{ racks: Schematic.items(racks, {
                            name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name", sublabel: (r) => r.model,
                        }) }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
