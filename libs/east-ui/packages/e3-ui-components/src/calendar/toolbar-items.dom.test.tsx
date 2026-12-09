/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Calendar's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over a Calendar that saves and over one that does not —
 *
 * - the press runs under their rail (`calendarToolbarItems`), a record's
 *   events saved through the record: its row holds the rail, the layouts, the
 *   period's steps, Search Records and the history, so the app's button stands
 *   after Search Records and before the history;
 * - the same runs read only, with no rail (`calendarToolbarItemsReadOnly`): no
 *   history, so the app's button and More end the row.
 *
 * The Calendar's row has no title, so the app's choice leads it; its own steps
 * all fold before the app's. A phone's row keeps the Calendar's layouts, period
 * and dates in their place, then draws More, before the rail's Filters and
 * Search Records.
 */

import { describe, test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/calendar/calendar-toolbar-items";
import { e3Harness } from "../e3-web-mount.test-utils.js";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../shared/toolbar-items.test-utils.js";
import "./index.js";

const h = e3Harness({ "calendar/calendar-toolbar-items": ex }, { main: "data-calendar-main" });

/** The press runs under their rail, and what its row says of the app's items: the history's step alone folds after theirs. */
const runs = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.calendarToolbarItems, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: ["record-summary", "calendar.layout", "calendar.period", "calendar.navigation"],
    phoneAfter: ["record-slices", "seek"],
});

/** The same runs read only, and what its row says of the app's items: nothing folds after them. */
const readOnly = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.calendarToolbarItemsReadOnly, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    phoneBefore: ["calendar.layout", "calendar.period", "calendar.navigation", "calendar.count"],
    phoneAfter: ["seek"],
});

describe("the app's own items in the toolbar of a Calendar under its rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the Calendar's own items and before the history; they fold after every step of the Calendar's own, and into More at the row's floor", async () => {
        await itemsPlaced(runs("calendar-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(runs("calendar-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(runs("calendar-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the Calendar's layouts, period and dates and before the rail's Filters and Search Records: its lines a view over the frame", async () => {
        await itemsOnPhone(runs("calendar-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a read-only Calendar with no rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More ending it; they fold after every step of the Calendar's own, and into More at the row's floor", async () => {
        await itemsPlaced(readOnly("calendar-toolbar-items-read-only-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(readOnly("calendar-toolbar-items-read-only-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(readOnly("calendar-toolbar-items-read-only-fold"));
    });

    test("in a phone's row are More, after the Calendar's layouts, period, dates and count and before Search Records: its lines a view over the frame", async () => {
        await itemsOnPhone(readOnly("calendar-toolbar-items-read-only-phone"));
    });
});
