/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Calendar coloured over a record read a page at a time
 * (east-workspace#2172): the example runs, and its visits are paged, never
 * read whole, the colourings' indexes among those its one source lists. What a
 * kind carries of its colourings is `color/color-builders.spec.ts`'.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./calendar-color.examples.js";

describeEast("Calendar — coloured over a record read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { calendarColorRecords: ex.calendarColorRecords });
}, { platformFns: TestImpl });

test("the visits are paged, never read whole, and saved through their one record", () => {
    const manifest = deriveManifest(ex.calendarColorRecords.fn);
    assert.deepEqual(manifest.pages, [ex.calendarColorVisits.path]);
    assert.deepEqual(manifest.paths, []);
    assert.deepEqual([...new Set(manifest.records)], [ex.calendarColorVisits.name]);
});
