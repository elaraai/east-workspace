/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Roster's author leaving Search Records out of its toolbar (#1885), on
 * e3 itself: the indexed roster over its 500 staff, and the same roster given
 * `searchRecords={false}` (`rosterNoSearchRecords`). Left as it is, the box is
 * in the row at every width, and the people a key typed into it lists —
 * sought among the staff the Roster holds whole — are read through e3 for
 * what hides them; turned off, it is drawn at no width, every other item of
 * the row stands where it stands with no one to search, and a search made at
 * each width seeks nothing (`shared/search-left-out.test-utils.ts`).
 */
import { test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/roster/roster-records";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../shared/search-left-out.test-utils.js";
import { rosterHarness } from "./harness.test-utils.js";

// The indexed examples read the warehouse's activities, cover targets and suggestions beside their own records.
const h = rosterHarness({ "roster/roster-records": ex });

/** The indexed roster, with Search Records and without; what is typed, the start of the pool's staff's keys. */
const examples: SearchRecordsExamples = {
    h,
    shown: () => h.mount(ex.rosterRecordIndexes),
    leftOut: () => h.mount(ex.rosterNoSearchRecords),
    typed: "pool-10",
};

test("left as it is, Search Records is in the toolbar at every width, and the people a key typed into it lists are read through e3 (#1885)", async () => {
    await searchShown(examples);
});

test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no one to search (#1885)", async () => {
    await searchLeftOut(examples);
});

test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
    await searchAsksNothing(examples);
});
