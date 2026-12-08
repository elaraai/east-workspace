/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Schematic's toolbar (`toolbarItems`,
 * east-workspace#1844), on e3 itself, each test a workspace of its own: the
 * checks every builder runs of them (`shared/toolbar-items.test-utils.ts`),
 * over a floor that saves and over one that does not —
 *
 * - the data centre floor's racks under their rail (`schematicToolbarItems`),
 *   saved through their record;
 * - one hall's racks read only, with no rail and no pane
 *   (`schematicToolbarItemsReadOnly`): no history, so the app's button and
 *   More end the row.
 *
 * The Schematic's row has no title, so the app's choice leads it. On a phone
 * More stands after the Schematic's own controls that keep their place — the
 * rail's summary, the tools and the zoom — and before Filters and Find.
 *
 * Both floors are over the data centre's records, which the Schematic's own
 * module declares (`schematic/schematic`): the file deploys it beside the
 * examples'. jsdom lays nothing out: the canvas is given the box a page would
 * give it, 1080 × 540 px at the client origin.
 */

import { describe, test } from "vitest";
import * as floor from "@elaraai/e3-ui/examples/schematic/schematic";
import * as ex from "@elaraai/e3-ui/examples/schematic/schematic-toolbar-items";
import { e3Harness } from "../e3-web-mount.test-utils.js";
import { itemsAct, itemsFold, itemsOnPhone, itemsPlaced, type ToolbarItemsExample } from "../shared/toolbar-items.test-utils.js";
import { layOutCanvas } from "./schematic.test-utils.js";
import "./index.js";

const h = e3Harness({ "schematic/schematic": floor, "schematic/schematic-toolbar-items": ex }, { main: "data-schematic-canvas" });

// jsdom lays nothing out: the canvas is given the box a page would give it, 1080 × 540 px.
layOutCanvas();

/** The floor's racks under their rail, and what its row says of the app's items. */
const racks = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.schematicToolbarItems, { storageKey }),
    // The app's two fold after every step of the rail's and of the Schematic's own, and the history after them.
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: ["record-summary", "tools", "zoom"],
    phoneAfter: ["record-slices", "seek"],
});

/** One hall's racks read only, and what its row says of the app's items. */
const readOnly = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.schematicToolbarItemsReadOnly, { storageKey }),
    // No history: the app's two are the ladder's last steps.
    ladderEnd: ["app.item.shift>1", "app.item.publish>1"],
    phoneBefore: ["tools", "zoom"],
    phoneAfter: ["seek"],
});

describe("the app's own items in the toolbar of a Schematic under its rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More after the Schematic's own items and before the history; they fold after every step of the Schematic's own, and into More at the row's floor", async () => {
        await itemsPlaced(racks("schematic-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(racks("schematic-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(racks("schematic-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the summary, the tools and the zoom and before Filters and Find: its lines a view over the frame", async () => {
        await itemsOnPhone(racks("schematic-toolbar-items-phone"));
    });
});

describe("the app's own items in the toolbar of a read-only Schematic with no rail (east-workspace#1844)", () => {
    test("stand in their places: the choice leading the row, the button and More ending it; they fold after every step of the Schematic's own, and into More at the row's floor", async () => {
        await itemsPlaced(readOnly("schematic-toolbar-items-read-only-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(readOnly("schematic-toolbar-items-read-only-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(readOnly("schematic-toolbar-items-read-only-fold"));
    });

    test("in a phone's row are More, after the tools and the zoom and before Find: its lines a view over the frame", async () => {
        await itemsOnPhone(readOnly("schematic-toolbar-items-read-only-phone"));
    });
});
