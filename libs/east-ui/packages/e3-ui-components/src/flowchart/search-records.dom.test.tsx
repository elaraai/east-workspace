/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Flowchart's author leaving Find state out of its toolbar (#1885), on e3
 * itself: the depot's flowchart over its four records, and the same
 * flowchart given `searchRecords={false}` (`flowchartNoSearchRecords`). Left
 * as it is, Find state is in the row at every width and a state's key typed
 * into it is sought through e3; turned off, it is drawn at no width, ⌘F finds
 * nothing, every other item of the row stands where it stands with no state
 * to find — the orientation and the zoom, which fold into Find's View no more
 * — and a search made at each width seeks nothing
 * (`shared/search-left-out.test-utils.ts`).
 */
import { test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/flowchart/flowchart";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../shared/search-left-out.test-utils.js";
import { flowchartHarness } from "./flowchart.test-utils.js";

const h = flowchartHarness();

/**
 * The depot, with Find state and without; what is typed, the start of one of its states' keys; and the steps that fold
 * the orientation and the zoom into Find's View, which a flowchart with no state to find has not: its orientation does
 * not combine, its zoom keeps its strip (`toolbar.tsx`' `folds`).
 */
const examples: SearchRecordsExamples = {
    h,
    shown: () => h.mountExample(ex.flowchartDepot),
    leftOut: () => h.mountExample(ex.flowchartNoSearchRecords),
    typed: "RC",
    intoView: ["orientation>2", "zoom>1"],
};

test("left as it is, Find state is in the toolbar at every width, and a state's key typed into it is sought through e3 (#1885)", async () => {
    await searchShown(examples);
});

test("`searchRecords={false}` draws Find state at no width, a phone's included, and every other item of the toolbar stands where it stands with no state to find (#1885)", async () => {
    await searchLeftOut(examples);
});

test("`searchRecords={false}` seeks nothing for ⌘F or a host's key, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
    await searchAsksNothing(examples);
});
