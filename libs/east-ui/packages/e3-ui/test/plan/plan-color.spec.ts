/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Plan coloured over a record read a page at a time (east-workspace#2172):
 * the example runs, and its presses and its jobs are paged, neither read
 * whole, the colourings' indexes among those the jobs' source lists. What a
 * kind carries of its colourings, and each element of its event's, is
 * `color/color-builders.spec.ts`'.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./plan-color.examples.js";

describeEast("Plan — coloured over a record read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { planColorRecords: ex.planColorRecords });
}, { platformFns: TestImpl });

test("the presses and the jobs are paged, neither read whole, and the jobs saved through their one record", () => {
    const manifest = deriveManifest(ex.planColorRecords.fn);
    assert.deepEqual(manifest.pages.map(pathToString).sort(), [ex.planColorJobs.path, ex.planColorPresses.path].map(pathToString));
    assert.deepEqual(manifest.paths, []);
    assert.deepEqual([...new Set(manifest.records)], [ex.planColorJobs.name]);
});
