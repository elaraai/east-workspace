/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Plan's author leaving Search Records out of its toolbar (#1885), on e3
 * itself: the work orders Plan over its rail's `rows` source, and the same
 * Plan given `searchRecords={false}` (`planNoSearchRecords`). Left as it is,
 * the box is in the row at every width and a work order's key typed into it
 * is sought through e3; turned off, it is drawn at no width, every other item
 * of the row stands where it stands with no row to search, and a search made
 * at each width seeks nothing (`shared/search-left-out.test-utils.ts`). The
 * canvas's own key search over rows paged straight from `data` is not Search
 * Records: `plan-rows-find.dom.test.tsx` holds it.
 */
import { test } from "vitest";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import * as sheet from "@elaraai/e3-ui/examples/sheet/sheet-records";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../../shared/search-left-out.test-utils.js";
import { planHarness } from "./harness.test-utils.js";

// The work orders are the Sheet's records: deployed beside the Plan's.
const h = planHarness({ "plan/plan-records": records, "sheet/sheet-records": sheet });

/** The work orders Plan, with Search Records and without; what is typed, the start of its work orders' keys. */
const examples: SearchRecordsExamples = {
    h,
    shown: () => h.mount(records.planRecordIndexes),
    leftOut: () => h.mount(records.planNoSearchRecords),
    typed: "Works 100",
};

test("left as it is, Search Records is in the toolbar at every width, and a work order's key typed into it is sought through e3 (#1885)", async () => {
    await searchShown(examples);
});

test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no row to search (#1885)", async () => {
    await searchLeftOut(examples);
});

test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
    await searchAsksNothing(examples);
});
