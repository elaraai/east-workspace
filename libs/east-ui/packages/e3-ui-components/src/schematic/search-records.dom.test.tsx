/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Schematic's author leaving Find out of its toolbar (#1885), on e3
 * itself: the floor of 20,000 racks read by area, and the same floor given
 * `searchRecords={false}` (`schematicNoSearchRecords`). Left as it is, Find is
 * in the row at every width and a rack's key typed into it is sought through
 * e3; turned off, it is drawn at no width, ⌘F finds nothing, every other item
 * of the row stands where it stands with no item kind to find — the tools, the
 * zoom, Fit and the steps, which fold into Find's View no more — and a search
 * made at each width seeks nothing (`shared/search-left-out.test-utils.ts`).
 *
 * jsdom lays nothing out: the canvas is given the box a page would give it,
 * 1080 × 540 px at the client origin.
 */
import { test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/schematic/schematic-records";
import { e3Harness } from "../e3-web-mount.test-utils.js";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../shared/search-left-out.test-utils.js";
import { layOutCanvas } from "./schematic.test-utils.js";
import "./index.js";

const h = e3Harness({ "schematic/schematic-records": ex }, { main: "data-schematic-canvas" });

// jsdom lays nothing out: the canvas is given the box a page would give it, 1080 × 540 px.
layOutCanvas();

/**
 * The floor, with Find and without; what is typed, the start of its racks' keys; and the steps that fold the tools and
 * the zoom into Find's View, which a floor with no item kind to find has not: its tools fold to their chip and no
 * further, its zoom keeps its strip.
 */
const examples: SearchRecordsExamples = {
    h,
    shown: () => h.mount(ex.schematicRecordIndexes),
    leftOut: () => h.mount(ex.schematicNoSearchRecords),
    typed: "R1000",
    intoView: ["tools>3", "zoom>1"],
};

test("left as it is, Find is in the toolbar at every width, and a rack's key typed into it is sought through e3 (#1885)", async () => {
    await searchShown(examples);
});

test("`searchRecords={false}` draws Find at no width, a phone's included, and every other item of the toolbar stands where it stands with no item kind to find (#1885)", async () => {
    await searchLeftOut(examples);
});

test("`searchRecords={false}` seeks nothing for ⌘F or a host's key, at a desktop's width, the row's floor or a phone's (#1885)", async () => {
    await searchAsksNothing(examples);
});
