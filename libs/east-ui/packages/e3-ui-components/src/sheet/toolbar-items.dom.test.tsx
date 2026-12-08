/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Sheet's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over a sheet whose row holds controls of its own and over one whose row
 * holds none —
 *
 * - the press runs (`sheetToolbarItems`), a record's rows under one rail and
 *   saved through the record: its row holds Search Records, the rail and the
 *   history, so the app's button stands before the history, and a phone's row
 *   draws More after the views' tabs and the rail's summary, before the rail's
 *   Filters and Search Records;
 * - the day's runs (`sheetToolbarItemsReadOnly`), rows of the page's own, read
 *   only: a sheet with no control of its own, which draws its toolbar for the
 *   app's items alone, so the app's button and More end the row, a phone's too.
 *
 * The Sheet's row has no title, so the app's choice leads it; its own steps
 * all fold before the app's.
 */

import { describe, test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-toolbar-items";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../shared/toolbar-items.test-utils.js";
import { sheetHarness } from "./frame/harness.test-utils.js";

const h = sheetHarness({ modules: { "sheet/sheet-toolbar-items": ex }, frame: 2000 });

/** The press runs, a record's under its rail, and what its row says of the app's items: the history's step alone folds after theirs. */
const runs = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.sheetToolbarItems, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: ["tabs", "record-summary"],
    phoneAfter: ["record-slices", "seek"],
});

/** The day's runs, read only, and what its row says of the app's items: nothing folds after them, and nothing follows More. */
const readOnly = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.sheetToolbarItemsReadOnly, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    phoneBefore: [],
    phoneAfter: [],
});

describe("the app's own items in the toolbar of a Sheet over a record and its rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the Sheet's own items and before the history; they fold after every step of the Sheet's own, and into More at the row's floor", async () => {
        await itemsPlaced(runs("sheet-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(runs("sheet-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(runs("sheet-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the views' tabs and the rail's summary and before the rail's Filters and Search Records: its lines a view over the frame", async () => {
        await itemsOnPhone(runs("sheet-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a read-only Sheet with no control of its own (east-workspace#1844)", () => {
    test("stand in their places, the toolbar drawn for them alone: the choice leading the row, the button and More ending it; into More at the row's floor", async () => {
        await itemsPlaced(readOnly("sheet-toolbar-items-read-only-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(readOnly("sheet-toolbar-items-read-only-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(readOnly("sheet-toolbar-items-read-only-fold"));
    });

    test("in a phone's row are More, ending it: its lines a view over the frame", async () => {
        await itemsOnPhone(readOnly("sheet-toolbar-items-read-only-phone"));
    });
});
