/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Sheet coloured over rows read a page at a time, flat and grouped
 * (east-workspace#2172): the examples run, and their rows are paged, never
 * read whole, the colourings' indexes among those their one source lists. What
 * a row answers to its colourings, and where their values and ends come from,
 * is `sheet-colors.spec.ts`'.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./sheet-color.examples.js";
import { indexedBatches, indexedWorkOrders } from "./sheet-records.examples.js";

describeEast("Sheet — coloured over rows read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { sheetColorRecords: ex.sheetColorRecords, sheetColorGroups: ex.sheetColorGroups });
}, { platformFns: TestImpl });

for (const [name, example, record] of [
    ["the work orders", ex.sheetColorRecords, indexedWorkOrders],
    ["the batches", ex.sheetColorGroups, indexedBatches],
] as const) {
    test(`${name} are paged, never read whole, and saved through their one record`, () => {
        const manifest = deriveManifest(example.fn);
        assert.deepEqual(manifest.pages, [record.path]);
        assert.deepEqual(manifest.paths, []);
        assert.deepEqual([...new Set(manifest.records)], [record.name]);
    });
}
