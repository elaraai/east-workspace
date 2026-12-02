/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Calendar's author leaving Search Records out of its toolbar (#1885), on
 * e3 itself: the indexed Calendar over its 12,000 jobs, and the same Calendar
 * given `searchRecords={false}` (`calendarNoSearchRecords`). Left as it is,
 * the box is in the row at every width and an event's key typed into it is
 * sought through e3; turned off, it is drawn at no width, every other item of
 * the row stands where it stands with no event kind to search, and a search
 * made at each width seeks nothing (`shared/search-left-out.test-utils.ts`).
 */
import { test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/calendar/calendar-records";
import { e3Harness } from "../e3-web-mount.test-utils.js";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../shared/search-left-out.test-utils.js";
import "./index.js";

const h = e3Harness({ "calendar/calendar-records": ex }, { main: "data-calendar-main" });

/** The indexed Calendar, with Search Records and without; what is typed, the start of its production jobs' keys. */
const examples: SearchRecordsExamples = {
    h,
    shown: () => h.mount(ex.calendarRecordIndexes),
    leftOut: () => h.mount(ex.calendarNoSearchRecords),
    typed: "production-100",
};

test("left as it is, Search Records is in the toolbar at every width, and an event's key typed into it is sought through e3 (#1885)", async () => {
    await searchShown(examples);
});

test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no event kind to search (#1885)", async () => {
    await searchLeftOut(examples);
});

test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
    await searchAsksNothing(examples);
});
