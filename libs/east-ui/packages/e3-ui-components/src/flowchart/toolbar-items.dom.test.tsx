/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Flowchart's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over a flowchart that saves and over one that does not —
 *
 * - the depot's states and transitions under their rail
 *   (`flowchartToolbarItems`), saved through their records;
 * - a support desk's states, transitions and stages read only, with no rail
 *   and no pane (`flowchartToolbarItemsReadOnly`): no history, so the app's
 *   button and More end the row.
 *
 * The Flowchart's row has no title, so the app's choice leads it. On a phone
 * More stands after the Flowchart's own controls that keep their place — the
 * rail's summary, or with no rail the orientation — and before Filters and
 * Find state.
 *
 * Both flowcharts are over records the Flowchart's own module declares
 * (`flowchart/flowchart`), which the Flowchart's harness deploys: the file
 * deploys the examples' module beside it.
 */

import { describe, test } from "vitest";
import * as ex from "@elaraai/e3-ui/examples/flowchart/flowchart-toolbar-items";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../shared/toolbar-items.test-utils.js";
import { flowchartHarness } from "./flowchart.test-utils.js";

const h = flowchartHarness({ "flowchart/flowchart-toolbar-items": ex });

/** The depot under its rail, and what its row says of the app's items. */
const depot = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mountExample(ex.flowchartToolbarItems, { storageKey }),
    // The app's two fold after every step of the rail's and of the Flowchart's own, and the history after them.
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    // Beside a rail the orientation and the zoom are in Find's View, off the row.
    phoneBefore: ["record-summary"],
    phoneAfter: ["record-slices", "seek"],
});

/** The desk read only, and what its row says of the app's items. */
const readOnly = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mountExample(ex.flowchartToolbarItemsReadOnly, { storageKey }),
    // No history: the app's two are the ladder's last steps.
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    // With no rail the orientation keeps the row, and the zoom is in Find's View.
    phoneBefore: ["orientation"],
    phoneAfter: ["seek"],
});

describe("the app's own items in the toolbar of a Flowchart under its rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the Flowchart's own items and before the history; they fold after every step of the Flowchart's own, and into More at the row's floor", async () => {
        await itemsPlaced(depot("flowchart-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(depot("flowchart-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(depot("flowchart-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the summary and before Filters and Find state: its lines a view over the frame", async () => {
        await itemsOnPhone(depot("flowchart-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a read-only Flowchart with no rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More ending it; they fold after every step of the Flowchart's own, and into More at the row's floor", async () => {
        await itemsPlaced(readOnly("flowchart-toolbar-items-read-only-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(readOnly("flowchart-toolbar-items-read-only-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(readOnly("flowchart-toolbar-items-read-only-fold"));
    });

    test("in a phone's row are More, after the orientation and before Find state: its lines a view over the frame", async () => {
        await itemsOnPhone(readOnly("flowchart-toolbar-items-read-only-phone"));
    });
});
