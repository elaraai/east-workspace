/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Schematic coloured over a record read a page at a time
 * (east-workspace#2172): the example runs, and its racks are paged, never read
 * whole, the colourings' indexes among those its one source lists. What a kind
 * carries of its colourings is `schematic-colorings.spec.ts`'.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./schematic-color.examples.js";

describeEast("Schematic — coloured over a record read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { schematicColorRecords: ex.schematicColorRecords });
}, { platformFns: TestImpl });

test("the racks are paged, never read whole, and saved through their one record; the halls alone are read whole", () => {
    const manifest = deriveManifest(ex.schematicColorRecords.fn);
    assert.deepEqual(manifest.pages, [ex.schematicColorRacks.path]);
    assert.deepEqual(manifest.paths, [ex.schematicColorHalls.path]);
    assert.deepEqual([...new Set(manifest.records)], [ex.schematicColorRacks.name]);
});
