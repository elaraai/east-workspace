/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An action's functions handed the Record's day (east-workspace#1915): the
 * presses (`recordActionDay`) evaluate, read the presses from e3 and commit
 * to them; and the example's functions over a press — a day's count read and
 * written by its date, whether the press has closed a day, and the one mark
 * both counts are given, locking a day the press has closed. That an action's
 * `blocked`, `initial` and `updates` are handed the day is the action
 * column's (`test/sheet/sheet-actions.spec.ts`), and the Record's on e3
 * itself (e3-ui-components' `record/action-day.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, BooleanType, East, OptionType, equalFor, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Record, deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./record-action-day.examples.js";

describeEast("Record — an action's functions handed the Record's day (east-workspace#1915)", test => {
    Assert.examples(test, { recordActionDay: ex.recordActionDay });
}, { platformFns: TestImpl });

const Mark = OptionType(Record.Types.Mark);
const Counts = ArrayType(ex.Count);
const Booleans = ArrayType(BooleanType);
type PressValue = ValueTypeOf<typeof ex.Press>;

/** The Friday before the Monday the example's page opens at, the Monday and the Tuesday after it, each at UTC midnight. */
const FRIDAY = new Date("2026-11-13T00:00:00Z");
const MONDAY = new Date("2026-11-16T00:00:00Z");
const TUESDAY = new Date("2026-11-17T00:00:00Z");

/** Press 1: closed through the Friday. */
const PRESS_1: PressValue = {
    name: "Press 1",
    good: [{ day: FRIDAY, sheets: 4200n }, { day: MONDAY, sheets: 3900n }],
    waste: [{ day: FRIDAY, sheets: 180n }, { day: MONDAY, sheets: 150n }],
    closed: some(FRIDAY), closing: some(variant("day", null)),
};
/** Press 2: never closed. */
const PRESS_2: PressValue = {
    name: "Press 2", good: [{ day: MONDAY, sheets: 2600n }], waste: [{ day: MONDAY, sheets: 240n }], closed: none, closing: none,
};

describe("the example", () => {
    test("reads its presses from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordActionDay.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [pathToString(ex.recordActionDayPresses.path)]);
        assert.deepEqual([...new Set(manifest.records)], [ex.recordActionDayPresses.name]);
    });

    test("a press's count on a day is its entry on that date, whatever time of day the day holds, and none where it holds none", () => {
        const sheetsOn = East.compile(ex.sheetsOn, []);
        for (const [day, sheets] of [[FRIDAY, some(4200n)], [MONDAY, some(3900n)], [new Date("2026-11-16T15:30:00Z"), some(3900n)], [TUESDAY, none]] as const) {
            const read = sheetsOn(PRESS_1.good, day);
            assert.ok(equalFor(ex.Counted)(read, { sheets }), printFor(ex.Counted)(read));
        }
    });

    test("an edit sets the date's entry in its place, or adds one at its date's midnight after the rest; a clear takes it out; and no other day's entry changes", () => {
        const withSheets = East.compile(ex.withSheets, []);
        const set = withSheets(PRESS_1.good, { sheets: some(4000n) }, MONDAY);
        assert.ok(equalFor(Counts)(set, [PRESS_1.good[0]!, { day: MONDAY, sheets: 4000n }]), printFor(Counts)(set));
        const added = withSheets(PRESS_1.good, { sheets: some(800n) }, new Date("2026-11-17T09:00:00Z"));
        assert.ok(equalFor(Counts)(added, [...PRESS_1.good, { day: TUESDAY, sheets: 800n }]), printFor(Counts)(added));
        const cleared = withSheets(PRESS_1.good, { sheets: none }, FRIDAY);
        assert.ok(equalFor(Counts)(cleared, [PRESS_1.good[1]!]), printFor(Counts)(cleared));
        const nothing = withSheets(PRESS_1.good, { sheets: none }, TUESDAY);
        assert.ok(equalFor(Counts)(nothing, PRESS_1.good), printFor(Counts)(nothing));
    });

    test("a press has closed a day on and before its closed date, whatever time of day the day holds — and no day where it never closed one", () => {
        const closedOn = East.compile(ex.closedOn, []);
        const days = [
            closedOn(PRESS_1, new Date("2026-11-12T00:00:00Z")), closedOn(PRESS_1, FRIDAY), closedOn(PRESS_1, new Date("2026-11-13T18:00:00Z")),
            closedOn(PRESS_1, MONDAY), closedOn(PRESS_2, FRIDAY),
        ];
        assert.ok(equalFor(Booleans)(days, [true, true, true, false, false]), printFor(Booleans)(days));
    });

    test("the one mark both counts are given locks a day the press has closed, and no other", () => {
        const closedMark = East.compile(ex.closedMark, []);
        const locked = some(variant("lock", "Day closed"));
        for (const [press, day, mark] of [[PRESS_1, FRIDAY, locked], [PRESS_1, MONDAY, none], [PRESS_2, FRIDAY, none]] as const) {
            const given = closedMark(press.good, day, press);
            assert.ok(equalFor(Mark)(given, mark), `${press.name}: ${printFor(Mark)(given)}`);
        }
    });
});
