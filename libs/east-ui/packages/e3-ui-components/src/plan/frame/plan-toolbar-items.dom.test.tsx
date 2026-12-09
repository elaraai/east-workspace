/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Plan's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over each of the two forms a Plan's payload takes —
 *
 * - a week of jobs on its presses (`planToolbarItems`), an event kind over a
 *   record of its own: its row holds the rail and the history, so the app's
 *   button stands before the history, and a phone's row draws More before the
 *   rail's Filters, after the Plan's controls that keep their place there —
 *   the rail's summary, the dates and the resolution;
 * - the week's milestones (`planToolbarItemsRows`), rows of the page's own
 *   with no event kind, which reads and saves nothing: no rail and no history,
 *   so the app's button and More end the row, a phone's too.
 *
 * The Plan's row has no title, so the app's choice leads it; its own steps all
 * fold before the app's.
 */

import { describe, test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-toolbar-items";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../../shared/toolbar-items.test-utils.js";
import { planHarness } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-toolbar-items": ex });

/** The week of jobs, an event kind's, and what its row says of the app's items: the history's step alone folds after theirs. */
const jobs = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.planToolbarItems, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: ["record-summary", "time-navigation", "resolution"],
    phoneAfter: ["record-slices"],
});

/** The week's milestones, rows of the page's own, and what its row says of the app's items: nothing folds after them, and nothing follows More. */
const rows = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.planToolbarItemsRows, { storageKey }),
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    phoneBefore: [],
    phoneAfter: [],
});

describe("the app's own items in the toolbar of a Plan of an event kind (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the Plan's own items and before the history; they fold after every step of the Plan's own, and into More at the row's floor", async () => {
        await itemsPlaced(jobs("plan-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(jobs("plan-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(jobs("plan-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the rail's summary, the dates and the resolution and before the rail's Filters: its lines a view over the frame", async () => {
        await itemsOnPhone(jobs("plan-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a Plan of rows of its own (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More ending it; they fold after every step of the Plan's own, and into More at the row's floor", async () => {
        await itemsPlaced(rows("plan-toolbar-items-rows-placed"));
    });

    test("do what the page gives them, the Plan drawn again as they change and nothing else of it does: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(rows("plan-toolbar-items-rows-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(rows("plan-toolbar-items-rows-fold"));
    });

    test("in a phone's row are More, ending it: its lines a view over the frame", async () => {
        await itemsOnPhone(rows("plan-toolbar-items-rows-phone"));
    });
});
