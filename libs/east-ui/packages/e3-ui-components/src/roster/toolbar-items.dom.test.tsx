/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Roster's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over a Roster that saves and publishes and over one that does neither —
 *
 * - the press crew under its rail (`rosterToolbarItems`), its duties saved
 *   through their record and its weeks published: its row holds the rail, the
 *   layouts, the period's steps, the week's status, Search Records, the
 *   history and the Roster's own Publish, so the app's button stands after
 *   Search Records and before the history, the Roster's Publish still last;
 * - the same crew read only, with no rail and no weeks
 *   (`rosterToolbarItemsReadOnly`): no history and no Publish, so the app's
 *   button and More end the row.
 *
 * The Roster's row has no title, so the app's choice leads it; its own steps
 * all fold before the app's. A phone's row keeps the Roster's layouts, period,
 * display, dates, days and status in their place, then draws More, before the
 * rail's Filters, Search Records and the Roster's own Publish.
 */

import { describe, test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/roster/roster-toolbar-items";
import { e3Harness } from "../e3-web-mount.test-utils.js";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../shared/toolbar-items.test-utils.js";
import "./index.js";

const h = e3Harness({ "roster/roster-toolbar-items": ex }, { main: "data-roster-main" });

/** The press crew under its rail, and what its row says of the app's items: the history's step alone folds after theirs, and the Roster's Publish follows the history. */
const crew = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.rosterToolbarItems, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: ["record-summary", "roster.layout", "roster.period", "roster.display", "roster.navigation", "roster.days", "roster.status"],
    phoneAfter: ["record-slices", "seek", "roster.publish"],
    after: ["roster.publish"],
});

/** The same crew read only, and what its row says of the app's items: nothing folds after them. */
const readOnly = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.rosterToolbarItemsReadOnly, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    phoneBefore: ["roster.layout", "roster.period", "roster.display", "roster.navigation", "roster.days"],
    phoneAfter: ["seek"],
});

describe("the app's own items in the toolbar of a Roster under its rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the Roster's own items and before the history, the Roster's Publish still last; they fold after every step of the Roster's own, and into More at the row's floor", async () => {
        await itemsPlaced(crew("roster-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(crew("roster-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(crew("roster-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the Roster's layouts, period, display, dates, days and status and before the rail's Filters, Search Records and the Roster's Publish: its lines a view over the frame", async () => {
        await itemsOnPhone(crew("roster-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a read-only Roster with no rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More ending it; they fold after every step of the Roster's own, and into More at the row's floor", async () => {
        await itemsPlaced(readOnly("roster-toolbar-items-read-only-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(readOnly("roster-toolbar-items-read-only-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(readOnly("roster-toolbar-items-read-only-fold"));
    });

    test("in a phone's row are More, after the Roster's layouts, period, display, dates and days and before Search Records: its lines a view over the frame", async () => {
        await itemsOnPhone(readOnly("roster-toolbar-items-read-only-phone"));
    });
});
