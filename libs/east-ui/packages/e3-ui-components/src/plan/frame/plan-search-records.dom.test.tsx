/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Plan's author leaving Search Records out of its toolbar (#1885), on e3
 * itself. Off, the toolbar holds no key search, over its rail's `rows` source
 * or over rows paged straight from `data`; the seeks the canvas makes itself
 * stay. Each is checked with two examples, alike but for the prop: the work
 * orders Plan over its rail's `rows` source (`planRecordIndexes`,
 * `planNoSearchRecords`), and the windows Plan, its 2,000 presses paged
 * straight from `data` through their `seek` (`planWindows`,
 * `planWindowsNoSearchRecords`). Left as it is, the box is in the row at every
 * width and a key typed into it is sought through e3; turned off, it is drawn
 * at no width, every other item of the row stands where it stands with no row
 * to search, and a search made at each width seeks nothing
 * (`shared/search-left-out.test-utils.ts`).
 */
import { describe, test } from "vitest";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import * as windows from "@elaraai/e3-ui/examples/plan/plan-windows";
import * as sheet from "@elaraai/e3-ui/examples/sheet/sheet-records";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../../shared/search-left-out.test-utils.js";
import { planHarness } from "./harness.test-utils.js";

// The work orders are the Sheet's records: deployed beside the Plan's, and the windows' presses and jobs beside them.
const h = planHarness({ "plan/plan-records": records, "plan/plan-windows": windows, "sheet/sheet-records": sheet });

/** The work orders Plan, its rows its rail's `rows` source, with Search Records and without; what is typed, the start of its work orders' keys. */
const rail: SearchRecordsExamples = {
    h,
    shown: () => h.mount(records.planRecordIndexes),
    leftOut: () => h.mount(records.planNoSearchRecords),
    typed: "Works 100",
};

/** The windows Plan, its presses paged straight from `data`, with Search Records and without; what is typed, the start of a press's key past the first window. */
const data: SearchRecordsExamples = {
    h,
    shown: () => h.mount(windows.planWindows),
    leftOut: () => h.mount(windows.planWindowsNoSearchRecords),
    typed: "P-28",
};

describe("over its rail's `rows` source", () => {
    test("left as it is, Search Records is in the toolbar at every width, and a work order's key typed into it is sought through e3 (#1885)", async () => {
        await searchShown(rail);
    });

    test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no row to search (#1885)", async () => {
        await searchLeftOut(rail);
    });

    test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
        await searchAsksNothing(rail);
    });
});

describe("over rows paged straight from `data`", () => {
    test("left as it is, the key search is in the toolbar at every width, and a press's key typed into it is sought through e3 (#1885)", async () => {
        await searchShown(data);
    });

    test("`searchRecords={false}` draws no key search at any width, a phone's included, and every other item of the toolbar stands where it stands with no row to search (#1885)", async () => {
        await searchLeftOut(data);
    });

    test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
        await searchAsksNothing(data);
    });
});
