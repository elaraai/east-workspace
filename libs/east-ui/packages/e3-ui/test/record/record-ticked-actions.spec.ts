/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An action taken on the ticked rows (east-workspace#1915): the press plan
 * (`recordTickedActions`) evaluates, reads the presses from e3 and commits to
 * them, and the long plan (`recordTickedActionsLong`) pages its presses
 * through the rail's source, reading none whole; and the example's functions
 * over a press — the jobs planned on it in words, a hold's reason in words,
 * and why a press can't act. What the toolbar's cases do over the ticked rows
 * is the Record's, on e3 itself (e3-ui-components'
 * `record/ticked-actions.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, East, OptionType, StringType, equalFor, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./record-ticked-actions.examples.js";

describeEast("Record — an action taken on the ticked rows (east-workspace#1915)", test => {
    Assert.examples(test, { recordTickedActions: ex.recordTickedActions, recordTickedActionsLong: ex.recordTickedActionsLong });
}, { platformFns: TestImpl });

const Words = ArrayType(StringType);
const Why = OptionType(StringType);
type PressValue = ValueTypeOf<typeof ex.ActedPress>;

/** Press 1, planned with six jobs, waiting on nothing. */
const PRESS_1: PressValue = {
    name: "Press 1", hall: "Hall 1", lead: "A. Morgan", status: "running", jobs: 6n, waiting: none, closedAt: none,
    day: variant("planned", null), inks: { cyan: some(12.4), magenta: some(11.9), yellow: some(10.6) },
};

describe("the example", () => {
    test("reads its presses from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordTickedActions.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [pathToString(ex.recordTickedActionsPresses.path)]);
        assert.deepEqual([...new Set(manifest.records)], [ex.recordTickedActionsPresses.name]);
    });

    test("the long plan pages its presses through the rail's source, reading none whole, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordTickedActionsLong.fn);
        assert.deepEqual(manifest.paths.map(pathToString), []);
        assert.deepEqual([...new Set(manifest.records)], [ex.recordTickedActionsLongPresses.name]);
    });

    test("the jobs planned on a press are said one job, or how many jobs", () => {
        const jobsWords = East.compile(ex.jobsWords, []);
        const said = [jobsWords(0n), jobsWords(1n), jobsWords(6n)];
        assert.ok(equalFor(Words)(said, ["0 jobs", "1 job", "6 jobs"]), printFor(Words)(said));
    });

    test("each reason a press is held for has its words", () => {
        const holdWords = East.compile(ex.holdWords, []);
        const said = [holdWords(variant("ink_late", null)), holdWords(variant("plates_missing", null)), holdWords(variant("crew_short", null))];
        assert.ok(equalFor(Words)(said, ["ink delivery", "plates", "crew"]), printFor(Words)(said));
    });

    test("a press waiting on something can't act, saying what it waits on — and one waiting on nothing can", () => {
        const waitingOn = East.compile(ex.waitingOn, []);
        const waits = waitingOn({ ...PRESS_1, waiting: some("ink") });
        assert.ok(equalFor(Why)(waits, some("waiting on ink")), printFor(Why)(waits));
        const free = waitingOn(PRESS_1);
        assert.ok(equalFor(Why)(free, none), printFor(Why)(free));
    });
});
