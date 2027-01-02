/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Record coloured over rows read a page at a time (east-workspace#2172): the
 * example runs, and its tools are paged, never read whole, the colourings'
 * indexes among those its one source lists. What a row answers to its
 * colourings, and where their values and ends come from, is
 * `sheet/sheet-colors.spec.ts`', whose root a Record's is.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./record-color.examples.js";

describeEast("Record — coloured over rows read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { recordColorRecords: ex.recordColorRecords });
}, { platformFns: TestImpl });

test("the tools are paged, never read whole, and saved through their one record", () => {
    const manifest = deriveManifest(ex.recordColorRecords.fn);
    assert.deepEqual(manifest.pages, [ex.recordColorTools.path]);
    assert.deepEqual(manifest.paths, []);
    assert.deepEqual([...new Set(manifest.records)], [ex.recordColorTools.name]);
});
