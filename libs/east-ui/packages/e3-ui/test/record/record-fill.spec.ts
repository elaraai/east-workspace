/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The fill handle (east-workspace#1915): the print jobs (`recordFill`)
 * evaluate, read their jobs from e3 and declare the one record their Saves
 * commit to, and the one function given to the running columns' `mark` locks
 * a job's cells while it is on press and once it is printed, saying which. The
 * handle itself — the square, the extent, the previews, a fill and what it
 * leaves — is the renderer's, on e3 itself (e3-ui-components'
 * `record/fill-handle.dom.test.tsx` and `sheet/fill-handle.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, OptionType, equalFor, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Record, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-fill.examples.js";

describeEast("Record — the fill handle (east-workspace#1915)", test => {
    Assert.examples(test, {
        recordFill: ex.recordFill,
    });
}, { platformFns: TestImpl });

const MarkOption = OptionType(Record.Types.Mark);
const markEqual = equalFor(MarkOption);
const printMark = printFor(MarkOption);

describe("the example's lock", () => {
    test("a job on press, or printed, locks the cells its mark is given to, saying which; a queued job's none", () => {
        const mark = East.compile(ex.runningMark, refusingPlatform);
        const job: ValueTypeOf<typeof ex.FillJob> = {
            name: "Annual report", press: "P1", stock: "c150", sheets: 2000n, colours: 4n, varnish: true, proof: true,
            due: new Date("2026-11-18T00:00:00Z"), status: "queued", notes: "",
        };
        const day = new Date("2026-11-16T00:00:00Z");
        const saidFor: readonly (readonly [string, ValueTypeOf<typeof MarkOption>])[] = [
            ["queued", none],
            ["on-press", some(variant("lock", "On press"))],
            ["printed", some(variant("lock", "Printed"))],
        ];
        for (const [status, said] of saidFor) {
            const got = mark({ ...job, status }, day);
            assert.ok(markEqual(got, said), `${status}: ${printMark(got)}`);
        }
    });
});

describe("the example", () => {
    test("reads its jobs from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordFill.fn);
        assert.deepEqual(manifest.paths.map(pathToString).sort(), [pathToString(ex.recordFillJobs.path)]);
        assert.deepEqual([...new Set(manifest.records)], [ex.recordFillJobs.name]);
    });
});
