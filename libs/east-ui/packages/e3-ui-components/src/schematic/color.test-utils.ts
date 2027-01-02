/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Schematics whose apps list ways to colour their items (test use,
 * east-workspace#2172). {@link colorSchematic} is the data centre's racks —
 * two warm or hot, two with no place yet, A05 locked — and its frames, which
 * list no colouring. A rack is coloured by:
 *
 * - **owner**, three of them named, any other one of the Others;
 * - **across**, how far along the floor it stands, a number in five steps from
 *   0 to 20, which one with no place has none of;
 * - **watch**, by conditions, which hold for two racks alone;
 * - **asked**, by a function that fails for a rack with no place.
 *
 * {@link colorFloor} is a floor of 20,000 racks, drawn at Fit as their density.
 *
 * @packageDocumentation
 */

import { East, variant } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Color, Data, Record, Schematic } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/schematic/schematic";
import * as stress from "@elaraai/e3-ui/examples/schematic/schematic-records";
import type { Example } from "../e3-web-mount.test-utils.js";

/** What a test asks of the data centre. */
export interface ColorSchematicOptions {
    /** Whether its app lists the colourings; it does unless given. */
    readonly listed?: boolean | undefined;
    /** The colouring it opens with; none unless given. */
    readonly initialColor?: string | undefined;
    /** Whether its racks are read through their source, one owner's chosen and the rest drawn as context. */
    readonly dimmed?: boolean | undefined;
    /** Whether the floor is so large that at Fit every item draws as a dot. */
    readonly far?: boolean | undefined;
}

/** A rack's ways to be coloured. */
const RACK_COLORS = {
    owner: Color.category(ex.DcRack, "owner", { label: "Owner", values: ["Elmway College", "Harbour Labs", "Northwind Media"] }),
    across: Color.range(ex.DcRack, "x", { label: "Across", min: 0, max: 20 }),
    watch: Color.when(ex.DcRack, [
        { label: "Large", color: "danger", if: (rack) => rack.model.equal("48U · 12 kW").and(() => rack.owner.equal("Northwind Media")) },
        { label: "College", color: "warning", if: (rack) => rack.owner.equal("Elmway College") },
    ], { label: "Watch" }),
    asked: Color.category(ex.DcRack, (rack) => rack.x.unwrap("some").lessThan(8.0), { label: "Near the door", values: [true, false] }),
};

/**
 * The data centre's racks and frames.
 *
 * @param options - Whether it lists its colourings, where it opens, and how it draws and reads its racks
 * @returns It, as an example the harness mounts
 */
export const colorSchematic = ({ listed = true, initialColor, dimmed = false, far = false }: ColorSchematicOptions = {}): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const racks = $.let(Record.bind(ex.schematicRacks));
        // Beside racks read through their source their details are read by key, each rack's own.
        const loads = dimmed ? $.let(Data.bindPaged(ex.schematicRackLoads)) : $.let(Data.bind(ex.schematicRackLoads));
        const frames = $.let(Data.bind(ex.schematicFrames));
        const areas = $.let(Data.bind(ex.schematicAreas));
        // A page that reads a record through its source never reads it whole: the slice is bound only where it is asked for.
        const slice = !dimmed ? undefined : $.let(Slice.bindRecords("schematic.color", {
            racks: { source: Data.bindPaged(ex.schematicRacks, { indexes: ["schematic_racks_by_owner"] }), fields: { owner: { label: "Owner" } }, initial: { owner: ["Northwind Media"] } },
        }));
        return Schematic({
            id: "color", extent: far ? { width: 2800, height: 1400 } : { width: 28, height: 14 }, scaleUnit: "m", inspector: true,
            items: {
                racks: Schematic.items(racks, {
                    name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name", locked: (_rack, key) => key.equal("A05"),
                    details: Schematic.details(loads, {
                        meter: (load) => ({ value: load.kw, max: load.capacity }),
                        status: { field: "alarm", cases: {
                            ok: { label: "OK", tone: variant("success", null), ring: false }, warm: { label: "Warm", tone: variant("warning", null), ring: false },
                            hot: { label: "Hot", tone: variant("danger", null), ring: false },
                        } },
                    }),
                    ...(dimmed ? { entries: Data.bindPaged(ex.schematicRacks) } : {}),
                    ...(listed ? { color: RACK_COLORS } : {}),
                }),
                frames: Schematic.items(frames, { name: "Frame", icon: "network-wired", x: "x", y: "y", width: "w", height: "h", label: "name" }),
            },
            zones: { areas: Schematic.zones(areas, { name: "Area", icon: "warehouse", x: "x", y: "y", width: "w", height: "h", label: "name" }) },
            library: [Schematic.library.index(), Schematic.library.backlog()],
            ...(slice === undefined ? {} : { slice: { slice }, narrowed: "dim" }),
            ...(listed && initialColor !== undefined ? { initialColor } : {}),
        });
    }))),
});

/** A floor of 20,000 racks read by area, coloured by hall. */
export const colorFloor: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const racks = $.let(Data.bindPaged(stress.schematicStressRacks));
    const slice = $.let(Slice.bindRecords("schematic.color.floor", {
        racks: { source: Data.bindPaged(stress.schematicStressRacks, { indexes: ["schematic_stress_racks_by_area", "schematic_stress_racks_by_hall"] }) },
    }));
    return Schematic({
        id: "colorFloor", extent: { width: 382, height: 254 }, scaleUnit: "m", slice: { slice }, initialColor: "hall",
        items: { racks: Schematic.items(racks, {
            name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name",
            color: { hall: Color.category(stress.StressRack, "hall", { label: "Hall" }) },
        }) },
    });
}))) };
