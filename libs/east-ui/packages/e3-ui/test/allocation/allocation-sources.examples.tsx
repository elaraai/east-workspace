/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * An Allocation board of bins from several systems (`e3.recordComposite`,
 * east-workspace#2079): each loaded bin names its source at the end of its
 * second line.
 */

import { DictType, East, StringType, example, none, some, variant } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui";
import { arrivals, kilns, minimalKilnOf, minimalLoadOf, yardBays } from "./allocation.examples.js";
import { MinimalBin, yardDay } from "./kiln-yard.js";

/** One source's bins, keyed by its own codes. */
const SourcedBinRows = DictType(StringType, MinimalBin);

/** The bins a mill's delivery system has booked. */
export const sourcedBinsMill = e3.input("sourced_bins_mill", SourcedBinRows, variant("value", new Map([
    ["1", { bay: "B-1", at: new Date("2027-05-11T06:00:00Z"), load: some("LD-2231"), m3: 21.0, kilns: new Map([["K-101", 21.0]]), dryFor: variant("days", 8.0) }],
    ["2", { bay: "B-2", at: new Date("2027-05-11T08:00:00Z"), load: some("LD-2232"), m3: 30.0, kilns: new Map([["K-102", 30.0]]), dryFor: variant("days", 8.0) }],
])));

/** The bins a haulier has booked. */
export const sourcedBinsHaulier = e3.input("sourced_bins_haulier", SourcedBinRows, variant("value", new Map([
    ["H-4", { bay: "B-3", at: new Date("2027-05-11T07:00:00Z"), load: some("LD-2234"), m3: 18.0, kilns: new Map([["K-106", 18.0]]), dryFor: variant("days", 9.0) }],
])));

/** The bins, one record: what two systems load, read only here, beside the bins the yard books itself. */
export const sourcedBins = e3.recordComposite("sourced_bins", MinimalBin, {
    sources: (source) => ({
        mill: source.loadDiff(StringType, sourcedBinsMill, East.function([SourcedBinRows], SourcedBinRows, (_$, rows) => rows)),
        haulier: source.loadDiff(StringType, sourcedBinsHaulier, East.function([SourcedBinRows], SourcedBinRows, (_$, rows) => rows)),
        yard: source.mutations(StringType),
    }),
    initial: {
        yard: new Map([
            ["b-1", { bay: "B-1", at: new Date("2027-05-11T09:00:00Z"), load: some("LD-2235"), m3: 8.0, kilns: new Map([["K-107", 8.0]]), dryFor: variant("days", 9.0) }],
            ["b-2", { bay: "B-3", at: new Date("2027-05-11T10:00:00Z"), load: some("LD-2233"), m3: 26.0, kilns: new Map<string, number>(), dryFor: variant("days", 8.0) }],
        ]),
    },
    mutations: (mutation) => ({
        // The yard's own bins' patch door: every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** A bin's key: its source, and its code there. */
const SourcedBinKey = sourcedBins.type.key;

/** The board's fit, on e3: the built-in rules over every source's bins, each part made over the bins' key type. */
export const sourcedFit = e3.function("yard_sourced_fit", {
    inputs: [sourcedBins, kilns, arrivals],
    drafts: [sourcedBins],
    args: [Allocation.Types.FitRequest({ key: SourcedBinKey })],
    output: Allocation.Types.FitResult({ key: SourcedBinKey }),
}, ($, bins, kilnRows, loadRows, request) => {
    const kiln = $.const(minimalKilnOf);
    const load = $.const(minimalLoadOf);
    const roles = $.const(East.function([MinimalBin], Schedule.Types.AllocationRoles, (_$2, b) => ({
        at: b.at, lane: b.bay, arrival: b.load, quantity: b.m3, parts: b.kilns, hold: b.dryFor, kind: none,
    })));
    const context = $.const({
        bins: bins.map((_$2, b) => roles(b)), arrivals: loadRows.map((_$2, l, key) => load(l, key)), resources: kilnRows.map((_$2, k, key) => kiln(k, key)),
        rules: { under: true }, unit: "m³",
    }, Allocation.Types.FitContext({ key: SourcedBinKey }));
    const answer = $.const(Allocation.answer({ key: SourcedBinKey }));
    const rule = $.const(Allocation.fit({ key: SourcedBinKey }));
    return answer(request, context, rule, "ranked by load, kind and spare days");
});

export const allocationSources = example({
    keywords: ["Allocation", "Schedule.events", "Record.bind", "sources", "source tag", "label", "icon", "e3.recordComposite", "composite", "loaded bin", "read only", "locked", "origin", "fit", "key"],
    description: "An Allocation board over a composite record: each loaded bin names the system that booked it at the end of its second line — a long label trimmed to fit, or an icon — and neither moves, relinks nor goes, saying why under it where that is tried; the yard's own bins draw no tag and take every gesture. The board's fit is made over the bins' key type, a source and a code",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const bins = $.let(Record.bind(sourcedBins, {
                sources: { mill: variant("label", "Brookside Sawmill"), haulier: variant("icon", { prefix: "fas", name: "truck" }) },
            }));
            const loads = $.let(Data.bind(arrivals));
            const yard = $.let(Data.bind(kilns));
            const bays = $.let(Data.bind(yardBays));
            const fit = $.let(Func.bind(sourcedFit));
            return (
                <Box height="720px" width="100%">
                    <Allocation
                        id="allocationSources"
                        fit={fit}
                        inspector
                        view={{ date: yardDay }}
                        events={{ bin: Schedule.events(bins, {
                            name: "Bin", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, arrival: "load",
                            quantity: { field: "m3", unit: "m³" }, parts: { field: "kilns", of: "kilns" }, hold: "dryFor",
                        }) }}
                        resources={{
                            bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                            kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
                        }}
                        arrivals={Allocation.arrivals(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) })}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
