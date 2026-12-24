/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Allocation's author leaving Search Records out of its toolbar (#1885),
 * on e3 itself: the kiln yard's Table, and the same Table given
 * `searchRecords={false}` (`allocationNoSearchRecords`). Left as it is, the
 * box is in the row at every width and a booking's key typed into it is sought
 * through e3; turned off, it is drawn at no width, every other item of the
 * row stands where it stands with no booking to search, and a search made at each
 * width seeks nothing (`shared/search-left-out.test-utils.ts`).
 */
import { test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../shared/search-left-out.test-utils.js";
import { allocationHarness } from "./harness.test-utils.js";

const h = allocationHarness();

/** The kiln yard's Table, with Search Records and without; what is typed, the start of one of its bookings' keys. */
const examples: SearchRecordsExamples = {
    h,
    shown: () => h.mount(ex.allocationTable),
    leftOut: () => h.mount(ex.allocationNoSearchRecords),
    typed: "310",
};

test("left as it is, Search Records is in the toolbar at every width, and a booking's key typed into it is sought through e3 (#1885)", async () => {
    await searchShown(examples);
});

test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no booking to search (#1885)", async () => {
    await searchLeftOut(examples);
});

test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
    await searchAsksNothing(examples);
});
