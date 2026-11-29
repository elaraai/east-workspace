/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, test } from "vitest";
import { runBarHitZones } from "./SpanRow.js";

const BAR_MIN = 4;
const HIT_MIN = 14;

describe("narrow span bar hit zones (#1816)", () => {
    test("isolated narrow runs expand symmetrically to reach hitMinWidth; wide runs stay plain", () => {
        const zones = runBarHitZones([
            // 1px duration -> clamps to 4px visual -> needs 5px each side for 14px target
            { left: 0.1, width: 0.001 },
            // 6px duration -> needs 4px each side for 14px target
            { left: 0.3, width: 0.006 },
            // 20px duration -> >= 14px, not narrow
            { left: 0.5, width: 0.02 },
        ], 1000, BAR_MIN, HIT_MIN);
        expect(zones).toEqual([
            { narrow: true, hitL: 5, hitR: 5 },
            { narrow: true, hitL: 4, hitR: 4 },
            { narrow: false, hitL: 0, hitR: 0 },
        ]);
    });

    test("touching narrow runs never overlap each other's hit zones", () => {
        // Three back-to-back 6px runs at [100..106], [106..112], [112..118]
        const zones = runBarHitZones([
            { left: 0.100, width: 0.006 },
            { left: 0.106, width: 0.006 },
            { left: 0.112, width: 0.006 },
        ], 1000, BAR_MIN, HIT_MIN);
        expect(zones).toEqual([
            { narrow: true, hitL: 4, hitR: 0 },
            { narrow: true, hitL: 0, hitR: 0 },
            { narrow: true, hitL: 0, hitR: 4 },
        ]);
    });

    test("nearby narrow runs split the gap between them evenly", () => {
        // [100..104] and [110..114]: 6px gap -> 3px each side
        const zones = runBarHitZones([
            { left: 0.100, width: 0.004 },
            { left: 0.110, width: 0.004 },
        ], 1000, BAR_MIN, HIT_MIN);
        expect(zones).toEqual([
            { narrow: true, hitL: 5, hitR: 3 },
            { narrow: true, hitL: 3, hitR: 5 },
        ]);
    });

    test("runs at the plot's edges clamp their hit halo inside the plot", () => {
        const zones = runBarHitZones([
            { left: 0, width: 0.002 },
            { left: 0.996, width: 0.004 },
        ], 1000, BAR_MIN, HIT_MIN);
        expect(zones).toEqual([
            { narrow: true, hitL: 0, hitR: 5 },
            { narrow: true, hitL: 5, hitR: 0 },
        ]);
    });

    test("unsorted and overlapping runs keep neighbour bounds exact", () => {
        // Unsorted: bar 1 [100..200] encloses bar 0 [120..124]
        const zones = runBarHitZones([
            { left: 0.120, width: 0.004 },
            { left: 0.100, width: 0.100 },
        ], 1000, BAR_MIN, HIT_MIN);
        expect(zones).toEqual([
            { narrow: true, hitL: 0, hitR: 0 },
            { narrow: false, hitL: 0, hitR: 0 },
        ]);
    });

    test("unmeasured plot width leaves every bar plain", () => {
        expect(runBarHitZones([{ left: 0.1, width: 0.004 }], undefined, BAR_MIN, HIT_MIN)).toEqual([
            { narrow: false, hitL: 0, hitR: 0 },
        ]);
    });
});
