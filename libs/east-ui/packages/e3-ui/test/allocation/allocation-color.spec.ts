/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An Allocation coloured over a record read a page at a time
 * (east-workspace#2172): the example runs, and its windows are paged, never
 * read whole. What a kind and the requests carry of their colourings is
 * `color/color-builders.spec.ts`'.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import { windowDeliveries, windowWarehouses } from "./delivery-windows.js";
import * as ex from "./allocation-color.examples.js";

describeEast("Allocation — coloured over a record read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { allocationColorRecords: ex.allocationColorRecords });
}, { platformFns: TestImpl });

test("the windows are paged, never read whole, and saved through their one record", () => {
    const manifest = deriveManifest(ex.allocationColorRecords.fn);
    assert.deepEqual(manifest.pages.map(pathToString), [pathToString(ex.allocationColorWindows.path)]);
    assert.deepEqual(manifest.paths.map(pathToString).sort(), [windowDeliveries.path, windowWarehouses.path].map(pathToString));
    assert.deepEqual([...new Set(manifest.records)], [ex.allocationColorWindows.name]);
});
