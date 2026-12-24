/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The examples of loaded rows naming their source (east-workspace#2079), one
 * for `Record.bind` and one for each builder: each evaluates, and declares the
 * one composite record it reads and saves to. What a tag may be, and what
 * `Record.bind` refuses, is `record.spec.ts`'s; how each builder draws the tag
 * and refuses an edit of a loaded row is the renderers' (e3-ui-components'
 * `<builder>/lock.dom.test.tsx`), and how each looks the showcase's responsive
 * suite's (`source-tags.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import { allocationSources, sourcedBookings } from "../../allocation/allocation-sources.examples.js";
import { calendarSources } from "../../calendar/calendar-sources.examples.js";
import { flowchartSources, sourcedStates } from "../../flowchart/flowchart-sources.examples.js";
import { planSources } from "../../plan/plan-sources.examples.js";
import { recordSources } from "../../record/record-sources.examples.js";
import { rosterSources, sourcedDuties } from "../../roster/roster-sources.examples.js";
import { schematicSources, sourcedRacks } from "../../schematic/schematic-sources.examples.js";
import { sheetSources, sourcedOrders } from "../../sheet/sheet-sources.examples.js";
import { recordBindSources, sourcedJobs } from "./record-sources.examples.js";

describeEast("Record.bind — loaded rows naming their source (east-workspace#2079)", (test) => {
    Assert.examples(test, {
        recordBindSources, sheetSources, recordSources, calendarSources, planSources, rosterSources, allocationSources, flowchartSources, schematicSources,
    });
}, { platformFns: TestImpl });

describe("the examples of loaded rows naming their source", () => {
    const each = { recordBindSources, recordSources, calendarSources, planSources, sheetSources, rosterSources, allocationSources, flowchartSources, schematicSources };
    const over: Record<keyof typeof each, { readonly name: string }> = {
        recordBindSources: sourcedJobs, recordSources: sourcedJobs, calendarSources: sourcedJobs, planSources: sourcedJobs,
        sheetSources: sourcedOrders, rosterSources: sourcedDuties, allocationSources: sourcedBookings, flowchartSources: sourcedStates, schematicSources: sourcedRacks,
    };
    for (const [name, example] of Object.entries(each) as [keyof typeof each, (typeof each)[keyof typeof each]][]) {
        test(`${name} declares the composite record it reads and saves to`, () => {
            assert.ok(deriveManifest(example.fn).records.includes(over[name].name));
        });
    }
});
