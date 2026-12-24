/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Allocation's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over a board that saves and publishes and over one that does neither —
 *
 * - the kiln yard's board under its rail (`allocationToolbarItems`), its bookings
 *   saved through their record and its days published: its row holds the
 *   rail, the layouts, the day's steps, the day's status, the issues, Search
 *   Records, the history and the board's own Publish, so the app's button
 *   stands after Search Records and before the history, the board's Publish
 *   still last;
 * - the smallest board read only, with no rail and no days
 *   (`allocationToolbarItemsReadOnly`): no history and no Publish, so the
 *   app's button and More end the row.
 *
 * The board's row has no title, so the app's choice leads it; its own steps
 * all fold before the app's. A phone's row keeps the board's layouts, the
 * day's steps and the day's status in their place, then draws More, before the
 * rail's Filters, Search Records, the issues and the board's own Publish.
 *
 * Both boards are over the kiln yard's records, which the yard's own module
 * declares (`allocation/allocation`): the file deploys it beside the
 * examples'.
 */

import { describe, test } from "vitest";
import * as yard from "@elaraai/e3-ui/examples/allocation/allocation";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation-toolbar-items";
import { e3Harness } from "../e3-web-mount.test-utils.js";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../shared/toolbar-items.test-utils.js";
import "./index.js";

const h = e3Harness({ "allocation/allocation": yard, "allocation/allocation-toolbar-items": ex }, { main: "data-allocation-main" });

/** The yard's board under its rail, and what its row says of the app's items: the history's step alone folds after theirs, and the board's Publish follows the history. */
const board = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.allocationToolbarItems, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: ["record-summary", "allocation.layout", "allocation.navigation", "allocation.status"],
    phoneAfter: ["record-slices", "seek", "allocation.issues", "allocation.publish"],
    after: ["allocation.publish"],
});

/** The smallest board read only, and what its row says of the app's items: nothing folds after them. */
const readOnly = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.allocationToolbarItemsReadOnly, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    phoneBefore: ["allocation.layout", "allocation.navigation"],
    phoneAfter: [],
});

describe("the app's own items in the toolbar of an Allocation under its rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the board's own items and before the history, the board's Publish still last; they fold after every step of the board's own, and into More at the row's floor", async () => {
        await itemsPlaced(board("allocation-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(board("allocation-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(board("allocation-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the board's layouts, the day's steps and its status and before the rail's Filters, Search Records, the issues and the board's Publish: its lines a view over the frame", async () => {
        await itemsOnPhone(board("allocation-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a read-only Allocation with no rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More ending it; they fold after every step of the board's own, and into More at the row's floor", async () => {
        await itemsPlaced(readOnly("allocation-toolbar-items-read-only-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(readOnly("allocation-toolbar-items-read-only-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(readOnly("allocation-toolbar-items-read-only-fold"));
    });

    test("in a phone's row are More, after the board's layouts and the day's steps, ending the row: its lines a view over the frame", async () => {
        await itemsOnPhone(readOnly("allocation-toolbar-items-read-only-phone"));
    });
});
