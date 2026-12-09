/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { type ExprType } from "@elaraai/east";
import { Trace, UIComponentType } from "@elaraai/east-ui/internal";
import * as ex from "./trace.examples.js";

describeEast("Trace", (test) => {
    Assert.examples(test, {
        traceBasic: ex.traceBasic,
        traceDomain: ex.traceDomain,
        traceNoValue: ex.traceNoValue,
        traceWithChipRail: ex.traceWithChipRail,
        traceVariants: ex.traceVariants,
    });

    // =========================================================================
    // Panels — every merged example stays mounted as a captioned row (#462).
    // The mono-uppercase Text captions are the stable per-mini anchors.
    // =========================================================================

    test("traceVariants drives its preview from inline option tables", $ => {
        // Everything the configurator needs — the density / scale / future /
        // now / label-width / dataset tables — is declared inside the example
        // body, because the documentation capture only extracts `fn`. That puts
        // the tables inside the Reactive body, which TestImpl does not execute,
        // so they cannot be asserted from here; `Assert.examples` above still
        // compiles and evaluates the outer function. The per-axis coverage
        // lives in the Trace.Root tests below, which construct each value
        // directly.
        const panel = $.const(ex.traceVariants.fn() as ExprType<UIComponentType>);
        $(Assert.equal(panel.unwrap().hasTag("ReactiveComponent"), true));
    });

    // =========================================================================
    // Basic creation
    // =========================================================================

    test("creates a trace with two tracks (defaults)", $ => {
        const trace = $.let(Trace.Root([
            { name: "A", values: [1.0, 2.0, 3.0] },
            { name: "B", values: [3.0, 2.0, 1.0] },
        ]));

        $(Assert.equal(trace.unwrap().unwrap("Trace").tracks.size(), 2n));
        $(Assert.equal(trace.unwrap().unwrap("Trace").now.hasTag("none"), true));
        $(Assert.equal(trace.unwrap().unwrap("Trace").density.hasTag("none"), true));
        $(Assert.equal(trace.unwrap().unwrap("Trace").scale.hasTag("none"), true));
    });

    test("preserves track name + values", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [10.0, 20.0] }]));
        const track = $.let(trace.unwrap().unwrap("Trace").tracks.get(0n));

        $(Assert.equal(track.name, "A"));
        $(Assert.equal(track.values.size(), 2n));
        $(Assert.equal(track.values.get(1n), 20.0));
    });

    // =========================================================================
    // now-line
    // =========================================================================

    test("stores the now index when provided", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [1.0, 2.0, 3.0, 4.0] }], { now: 2n }));

        $(Assert.equal(trace.unwrap().unwrap("Trace").now.unwrap("some"), 2n));
    });

    // =========================================================================
    // Density / scale / future
    // =========================================================================

    test("stores density", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [1.0] }], { density: "compact" }));
        $(Assert.equal(trace.unwrap().unwrap("Trace").density.unwrap("some").hasTag("compact"), true));
    });

    test("stores scale", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [1.0] }], { scale: "diverge" }));
        $(Assert.equal(trace.unwrap().unwrap("Trace").scale.unwrap("some").hasTag("diverge"), true));
    });

    test("stores future style", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [1.0] }], { future: "hatch" }));
        $(Assert.equal(trace.unwrap().unwrap("Trace").future.unwrap("some").hasTag("hatch"), true));
    });

    test("stores one domain for every track, and none without it (east-workspace#1728)", $ => {
        const shared = $.let(Trace.Root([{ name: "A", values: [1.0] }, { name: "B", values: [9.0] }], { domain: [0.0, 40.0] }));
        const domain = $.let(shared.unwrap().unwrap("Trace").domain.unwrap("some"));
        $(Assert.equal(domain.min, 0.0));
        $(Assert.equal(domain.max, 40.0));
        const own = $.let(Trace.Root([{ name: "A", values: [1.0] }]));
        $(Assert.equal(own.unwrap().unwrap("Trace").domain.hasTag("none"), true));
    });

    test("keeps a value that is no finite number in its place: a step with no reading is the renderer's to draw empty (east-workspace#1915)", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [12.0, NaN, 18.0, Infinity] }], { now: 2n }));
        const values = $.let(trace.unwrap().unwrap("Trace").tracks.get(0n).values);

        $(Assert.equal(values.size(), 4n));
        $(Assert.equal(values.get(0n), 12.0));
        $(Assert.equal(values.get(1n), NaN));
        $(Assert.equal(values.get(2n), 18.0));
        $(Assert.equal(values.get(3n), Infinity));
    });

    // =========================================================================
    // axis + style escape hatches
    // =========================================================================

    test("stores axis labels", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [1.0, 2.0] }], { axis: ["t0", "t1"] }));
        const axis = $.let(trace.unwrap().unwrap("Trace").axis.unwrap("some"));

        $(Assert.equal(axis.size(), 2n));
        $(Assert.equal(axis.get(0n), "t0"));
    });

    test("stores colour overrides", $ => {
        const trace = $.let(Trace.Root([{ name: "A", values: [1.0] }], {
            brandColor: "accent.purple",
            nowLineColor: "fg.default",
        }));
        const style = $.let(trace.unwrap().unwrap("Trace").style.unwrap("some"));

        $(Assert.equal(style.brandColor.unwrap("some"), "accent.purple"));
        $(Assert.equal(style.nowLineColor.unwrap("some"), "fg.default"));
    });
}, { platformFns: TestImpl });
