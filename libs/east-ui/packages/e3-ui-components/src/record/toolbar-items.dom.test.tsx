/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in the Record's toolbar (`toolbarItems`,
 * east-workspace#1844), over the presses on e3 itself (`recordToolbarItems`),
 * each test a workspace of its own: the checks every builder runs of them
 * (`shared/toolbar-items.test-utils.ts`). The Record's row has a title, which
 * the app's choice follows; its own steps all fold before the app's, the
 * history's alone after; and a phone's row draws More after the title and the
 * rail's summary, before the rail's Filters and Add.
 *
 * And six items, one of each kind (`recordToolbarItemsMany`): two choices and
 * a component of the page's own at the row's start, three buttons at its end,
 * one with no icon — placed in the order given, each drawn, and at the row's
 * floor the choices and the buttons in More, the start side's then the end
 * side's, the component staying in the row in its narrowest form; a phone's
 * row draws none of the component. More opened where the row has room to
 * spare moves nothing of the row.
 */

import { describe, expect, test } from "vitest";
import { waitFor } from "@testing-library/react";
import { faIcons } from "@elaraai/east-ui-components/testing";
import * as ex from "@elaraai/e3-ui/examples/record/record-toolbar-items";
import { sheetHarness } from "../sheet/frame/harness.test-utils.js";
import { atPhone, phone, rowOf, shownOf } from "../shared/toolbar-layout.test-utils.js";
import {
    atFloor, atFolded, atRoomy, bar, itemsAct, itemsFold, itemsOnPhone, itemsPlaced, line, lines, more, open, pick, type ToolbarItemsExample,
} from "../shared/toolbar-items.test-utils.js";
import { RECORD_TITLE_ITEM } from "./toolbar.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-toolbar-items": ex }, frame: 2000 });

/** The Record's example, and what its row says of the app's items. */
const given = (storageKey: string): ToolbarItemsExample => ({
    mount: () => h.mount(ex.recordToolbarItems, { storageKey }),
    title: RECORD_TITLE_ITEM,
    ladderEnd: ["app.item.shift>1", "app.item.publish>1", "history>1"],
    phoneBefore: [RECORD_TITLE_ITEM, "record-summary"],
    phoneAfter: ["record-slices", "record-actions"],
});

describe("the app's own items in the Record's toolbar (east-workspace#1844)", () => {
    test("stand in their places: the choice after the title, the button and More after Add and Delete and before the history; they fold after every step of the Record's own, and into More at the row's floor", async () => {
        await itemsPlaced(given("record-toolbar-items-placed"));
    });

    test("do what the page gives them: a pick writes the page's shift, a press publishes it, and the button is off once it has", async () => {
        await itemsAct(given("record-toolbar-items-act"));
    });

    test("fold with the row: the choice to its chip and the button to its icon, each doing what it did; then both into More, whose lines do what the controls do; and back with room", async () => {
        await itemsFold(given("record-toolbar-items-fold"));
    });

    test("in a phone's row are More, after the title and the rail's summary and before Filters and Add: its lines a view over the frame", async () => {
        await itemsOnPhone(given("record-toolbar-items-phone"));
    });
});

/** The six-item page's line, as it reads: the shift and the run it plans, the shift last published, and how often it was exported and printed. */
function manyReads(container: HTMLElement): string[] {
    const said = /Planning the (\w+) shift, (\w+) runs · last published: (\w+) · exported (\d+) · printed (\d+)/.exec(container.textContent ?? "");
    if (said === null) throw new Error("the page's line says no plan");
    return said.slice(1);
}

/** One of the app's items in the row, by its key: what it draws, or none. */
const drawn = (container: HTMLElement, key: string) => bar(container).querySelector<HTMLElement>(`[data-toolbar-item="app.item.${key}"]`);

describe("six items of the app's own, one of each kind, in the Record's toolbar (east-workspace#1844)", () => {
    test("stand in the order given — the choices and the component after the title, the buttons before the history — each drawn with its own part; the component folds on the ladder and takes no rung of the floor, a button with no icon folds only into More", async () => {
        const { container } = await h.mount(ex.recordToolbarItemsMany, { storageKey: "record-toolbar-items-many-placed" });
        await atRoomy();
        const row = rowOf(container);
        expect(row.items.filter((key) => key.startsWith("app.")), "the app's items in the order given, More the last")
            .toEqual(["app.item.shift", "app.item.run", "app.item.state", "app.item.export", "app.item.print", "app.item.publish", "app.more"]);
        expect(row.items.indexOf("app.item.shift"), "the first start item after the title").toBe(row.items.indexOf(RECORD_TITLE_ITEM) + 1);
        expect(row.items.slice(row.items.indexOf("app.item.export")), "the end items and More before the history, which ends the row")
            .toEqual(["app.item.export", "app.item.print", "app.item.publish", "app.more", "history"]);
        // With room: each choice its strip, the component its widest form, each button its words — an icon where it has one.
        expect(shownOf(container).filter((key) => key.startsWith("app.")), "drawn with room")
            .toEqual(["app.item.shift", "app.item.run", "app.item.state", "app.item.export", "app.item.print", "app.item.publish"]);
        const strips = [...bar(container).querySelectorAll<HTMLElement>("[data-app-seg]")].map((strip) =>
            `${strip.getAttribute("aria-label")}: ${[...strip.querySelectorAll('[role="radio"]')].map((radio) => `${radio.getAttribute("aria-checked") === "true" ? "●" : "○"} ${radio.textContent}`).join(" ")}`);
        expect(strips, "the two choices' strips").toEqual(["Shift: ○ Early ● Late ○ Night", "Run: ○ Short ● Long"]);
        expect(drawn(container, "state")?.textContent, "the component's widest form").toBe("Not published");
        const buttons = [...bar(container).querySelectorAll<HTMLButtonElement>("[data-app-button]")].map((button) =>
            `${button.getAttribute("data-app-button")}: ${button.textContent}${button.querySelector("svg") === null ? "" : " (icon)"}${button.disabled ? " (off)" : ""}`);
        expect(buttons, "the three buttons, an icon where one is given").toEqual(["export: Export (icon)", "print: Print run sheet", "publish: Publish plan (icon)"]);
        expect(faIcons(drawn(container, "export")!, "file-export").length, "Export's icon").toBe(1);
        // The ladder: each item's fold step in the row's order, a button with no icon having none; the floor: all but the component, with More.
        const first = row.ladder.findIndex((step) => step.startsWith("app."));
        expect(row.ladder.slice(first), "the ladder from the app's first step")
            .toEqual(["app.item.shift>1", "app.item.run>1", "app.item.state>1", "app.item.export>1", "app.item.publish>1", "history>1"]);
        expect(row.floor.slice(-6), "the floor's last rung: every choice and button, and More")
            .toEqual(["app.item.shift>2", "app.item.run>2", "app.item.export>2", "app.item.print>1", "app.item.publish>2", "app.more>1"]);
    });

    test("at the row's floor the choices and the buttons are More's lines — the start side's, a rule, the end side's — each doing what its control does; the component stays in the row in its narrowest form, and a phone's row draws none of it", async () => {
        const { container } = await h.mount(ex.recordToolbarItemsMany, { storageKey: "record-toolbar-items-many-floor" });
        await atFloor();
        expect(shownOf(container).filter((key) => key.startsWith("app.")), "at the floor: the component and More").toEqual(["app.item.state", "app.more"]);
        expect(drawn(container, "state")?.textContent, "the component's narrowest form").toBe("Draft");
        expect(bar(container).querySelector("[data-app-seg], [data-app-segmenu], [data-app-button]"), "no choice and no button in the row").toBeNull();
        await open(more(container)!);
        expect(lines(), "More's lines").toEqual([
            "Shift:", "○ Early", "● Late", "○ Night", "Run:", "○ Short", "● Long", "—", "Export", "Print run sheet", "Publish plan",
        ]);
        expect([line("Export").querySelector("svg") !== null, line("Print run sheet").querySelector("svg") !== null, line("Publish plan").querySelector("svg") !== null],
            "an icon on the lines of the buttons that have one").toEqual([true, false, true]);
        // Each line does what its control does.
        expect(manyReads(container), "the page as it opens").toEqual(["late", "long", "none", "0", "0"]);
        await pick("Short");
        await waitFor(() => expect(manyReads(container), "after Run's pick").toEqual(["late", "short", "none", "0", "0"]));
        await open(more(container)!);
        await pick("Publish plan");
        await waitFor(() => expect(manyReads(container), "after Publish plan").toEqual(["late", "short", "late", "0", "0"]));
        // Published: the component says so, and Publish plan's line is off; the other buttons' lines still act.
        await waitFor(() => expect(drawn(container, "state")?.textContent, "the component once published").toBe("Live"));
        await open(more(container)!);
        expect(lines().slice(-3), "the buttons' lines once published").toEqual(["Export", "Print run sheet", "Publish plan (off)"]);
        await pick("Export");
        await waitFor(() => expect(manyReads(container), "after Export").toEqual(["late", "short", "late", "1", "0"]));
        await open(more(container)!);
        await pick("Print run sheet");
        await waitFor(() => expect(manyReads(container), "after Print run sheet").toEqual(["late", "short", "late", "1", "1"]));

        // A phone's row: More in the items' place, and nothing of the component.
        await atPhone();
        expect(phone(container), "a phone's frame").toBe(true);
        expect(shownOf(container), "a phone's row").toEqual([RECORD_TITLE_ITEM, "record-summary", "app.more", "record-slices", "record-actions"]);
        expect(drawn(container, "state"), "none of the component in a phone's row").toBeNull();
    });

    test("More opened where the row has room to spare moves nothing: under its menu, and once a line is picked, the row is the one the menu opened from", async () => {
        const { container } = await h.mount(ex.recordToolbarItemsMany, { storageKey: "record-toolbar-items-many-open" });
        /** Every item's form, as the row lists it. */
        const forms = () => bar(container).querySelector("[data-toolbar]")?.getAttribute("data-toolbar-state");
        // A row that holds every folded form but a button with no icon's words: the app's items leave for More, and
        // what they leave is room the Record's own items would unfold into, were the row chosen afresh around More.
        await atFolded();
        expect(shownOf(container).filter((key) => key.startsWith("app.")), "short of the button with no icon: the component and More").toEqual(["app.item.state", "app.more"]);
        const before = forms();
        await open(more(container)!);
        expect(forms(), "the row under More's open menu").toBe(before);
        await pick("Short");
        await waitFor(() => expect(manyReads(container)[1], "after Run's pick").toBe("short"));
        expect(forms(), "the row once the menu has closed").toBe(before);
    });
});
