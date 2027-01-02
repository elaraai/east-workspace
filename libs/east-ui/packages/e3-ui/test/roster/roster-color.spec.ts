/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Roster coloured over a record read a page at a time (east-workspace#2172):
 * the example runs, and its duties are paged, never read whole. What a kind
 * carries of its colourings is `color/color-builders.spec.ts`'.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./roster-color.examples.js";

describeEast("Roster — coloured over a record read a page at a time (east-workspace#2172)", (test) => {
    Assert.examples(test, { rosterColorRecords: ex.rosterColorRecords });
}, { platformFns: TestImpl });

test("the duties are paged, never read whole, and saved through their own record", () => {
    const manifest = deriveManifest(ex.rosterColorRecords.fn), duties = pathToString(ex.rosterColorDuties.path);
    assert.deepEqual(manifest.pages.map(pathToString), [duties]);
    assert.ok(!manifest.paths.map(pathToString).includes(duties));
    assert.ok(manifest.records.includes(ex.rosterColorDuties.name));
});
