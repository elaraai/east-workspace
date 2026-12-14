/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Studio.Builder>` rendered (#1000), publishing: Save as template (D7,
 * #997); the publish preview (#998), in the canvas's place — its bar (E1), the
 * page (E2), the rail along its foot (E3, E5) — its change list shut or shown
 * by its toggle, Preview opening it shut and Publish shown (ruled 20 November
 * 2026) — every mark in it Font Awesome's (#1263), and its actions (E6); and
 * the conflicts example, a save another session's overtakes. The record and
 * the builders are `builder.test-utils.tsx`'s.
 */

import { describe, test, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { East, applyFor } from "@elaraai/east";
import { markOf } from "@elaraai/east-ui-components/testing";
import { Studio, StudioPagesType } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { conflictCards, act, settle } from "../e3-web-mount.test-utils.js";
import {
    REGIONAL, h, before, mountBuilder, withEntry, templateAt, openPage, readRecord, commits, tile, widthOf, keyOn, press, share, FULL, type Key,
} from "./builder.test-utils.js";

const applyPages = applyFor(StudioPagesType);

/** The Overview's trend's width a grid cell wider, as the canvas names it. */
const WIDER = "68%";
/** The Regional's trend's width a grid cell narrower, as the canvas and the change list name it. */
const NARROWER = "65%";

describe("<Studio.Builder> — Save as template (#997)", () => {
    const TEMPLATE: Key = { project: "ops", page: "Overview template" };

    /** Open its popover from the toolbar. */
    async function openPopover() {
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save as template" })); });
        await settle();
        return within(screen.getByRole("dialog"));
    }

    test("D7: it names a template — offering the page's title — and saves the open page, as last saved, in one commit", async () => {
        const { container } = await mountBuilder();
        // A draft the canvas has not saved is not what it saves.
        await keyOn(container, "c-trend", { key: "]" });
        const popover = await openPopover();
        // The design system's edit popover, hanging from the button: its head names the page it saves.
        expect(screen.getByRole("button", { name: "Save as template" }).closest("[data-part=trigger]")!.getAttribute("data-state")).toBe("open");
        expect(popover.getByText("Save as template ·").textContent).toBe("Save as template · Overview");
        expect(popover.getByText("Saves the page as last saved — unsaved edits on screen are not included.")).toBeTruthy();
        expect((popover.getByRole("textbox", { name: "Template name" }) as HTMLInputElement).value).toBe("Overview template");
        await act(async () => { fireEvent.click(popover.getByRole("button", { name: "Save template" })); });
        await settle();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(await commits()).toEqual(["patch", ...before]);
        const template = (await readRecord()).get(TEMPLATE)!;
        if (template.kind.type !== "template") throw new Error("expected a template");
        expect(template.title).toBe("Overview template");
        expect(template.draft.cells.map((c) => [c.key, c.width])).toEqual([["c-kpi", FULL], ["c-trend", share(66.67)]]);
        // The page's draft is still the canvas's to save.
        expect(widthOf(container, "c-trend")).toBe(WIDER);
    });

    test("D7: a name the project holds is the field's error, an empty one asks for a name, and nothing is written", async () => {
        await mountBuilder();
        const popover = await openPopover();
        const name = popover.getByRole("textbox", { name: "Template name" });
        await act(async () => { fireEvent.change(name, { target: { value: "b-weekly" } }); });
        expect(popover.getByText("b-weekly is already a page or a template here.")).toBeTruthy();
        expect(name.getAttribute("aria-invalid")).toBe("true");
        expect((popover.getByRole("button", { name: "Save template" }) as HTMLButtonElement).disabled).toBe(true);
        await act(async () => { fireEvent.change(name, { target: { value: " " } }); });
        expect(popover.getByText("Give the template a name to save it.")).toBeTruthy();
        expect((popover.getByRole("button", { name: "Save template" }) as HTMLButtonElement).disabled).toBe(true);
        await act(async () => { fireEvent.click(popover.getByRole("button", { name: "Cancel" })); });
        await settle();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(await commits()).toEqual(before);
    });

    test("D7: a name another write took first is refused in the popover, in its words, and the other write stands", async () => {
        await mountBuilder();
        const popover = await openPopover();
        // Another operator saves a template under the same name between this popover's read and its commit.
        await h.race(ex.studioPages, () => { fireEvent.click(popover.getByRole("button", { name: "Save template" })); },
            withEntry(TEMPLATE, templateAt(TEMPLATE, { title: "Theirs", cells: [], filters: [] })));
        expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Another write took the name Overview template first — choose another");
        const template = (await readRecord()).get(TEMPLATE)!;
        if (template.kind.type !== "template") throw new Error("expected a template");
        expect(template.title).toBe("Theirs");
        expect(await commits()).toEqual(["patch", ...before]);
    });

    test("D7: while a template is open it is disabled, and says why", async () => {
        await mountBuilder();
        expect((screen.getByRole("button", { name: "Save as template" }) as HTMLButtonElement).disabled).toBe(false);
        await openPage("e-starter");
        const button = screen.getByRole("button", { name: "Save as template" }) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.title).toBe("A template is open — open a page to save it as a template");
    });
});

describe("<Studio.Builder> — in-place preview and Publish… popover (#998)", () => {
    /** The in-place preview container. */
    const preview = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-studio-publish]")!;
    /** The open publish popover dialog. */
    const publishDialog = () => screen.getByRole("dialog");
    /** An element of the preview or open publish popover, by its `data-publish-*` attribute. */
    const partIn = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`[data-publish-${name}]`);
    /** The change list's rows in the open publish popover: each sign's Font Awesome icon (#1263), its words and its detail. */
    const rows = () => [...publishDialog().querySelectorAll("[data-publish-change]")]
        .map((row) => [...row.children].flatMap((el) => (el.children.length > 0 && el.tagName === "DIV" ? [...el.children] : [el]))
            .map((el) => (el.hasAttribute("data-sign") ? markOf(el) : el.textContent)));
    /** The popover foot's buttons. */
    const saveButton = () => partIn(publishDialog(), "save") as HTMLButtonElement | null;
    const publishButton = () => partIn(publishDialog(), "publish") as HTMLButtonElement;

    /** Open a page and its in-place preview, from the toolbar's Preview. */
    async function previewPage(page: string) {
        await openPage(page);
        await press("Preview");
    }

    /** Open a page and its Publish… popover, from the toolbar's Publish…. */
    async function openPublish(page?: string) {
        if (page !== undefined) await openPage(page);
        await press("Publish…");
        await waitFor(() => expect(screen.getByRole("dialog").querySelector("[data-studio-publish-popover]")).not.toBeNull());
    }

    test("E1: Preview opens in-place inside BuilderFrame — Desktop · Tablet · Mobile seg, Exit preview, and Publish…; Exit preview returns to the canvas", async () => {
        const { container } = await mountBuilder();
        await previewPage("f-regional");
        const frame = preview(container).querySelector<HTMLElement>("[data-builder-frame]")!;
        expect(frame.firstElementChild!.getAttribute("data-frame-slot")).toBe("toolbar");
        const devices = [...partIn(preview(container), "devices")!.querySelectorAll("button")];
        expect(devices.map((b) => [b.textContent, b.getAttribute("aria-pressed")]))
            .toEqual([["Desktop", "true"], ["Tablet", "false"], ["Mobile", "false"]]);
        expect(within(frame).getByRole("button", { name: "Publish…" })).toBeTruthy();
        await act(async () => { fireEvent.click(partIn(preview(container), "exit")!); });
        await settle();
        expect(container.querySelector("[data-studio-publish]")).toBeNull();
        expect(container.querySelector<HTMLElement>("[data-studio-canvas]")!.hidden).toBe(false);
    });

    test("E2: Preview draws the page as it will publish — its project, its title, and its layout: Desktop the panel's own width, Tablet and Mobile the device's, unscaled where there is no room to measure", async () => {
        const { container } = await mountBuilder();
        await previewPage("f-regional");
        const frame = () => partIn(preview(container), "frame")!;
        expect(frame().firstElementChild!.textContent).toBe("opsRegional");
        expect(frame().querySelector("h2")!.textContent).toBe("Regional");
        expect([frame().style.width, frame().style.zoom]).toEqual(["100%", ""]);
        expect([...frame().querySelectorAll("[data-snap-grid-cell]")].map((cell) => cell.getAttribute("data-snap-grid-cell")))
            .toEqual(["p-kpi", "p-trend", "p-bars"]);
        await act(async () => { fireEvent.click(partIn(preview(container), 'device="tablet"')!); });
        expect([frame().style.width, frame().style.zoom]).toEqual(["1024px", ""]);
        await act(async () => { fireEvent.click(partIn(preview(container), 'device="mobile"')!); });
        expect(frame().style.width).toBe("390px");
        expect(frame().getAttribute("data-publish-frame")).toBe("mobile");
        expect(partIn(preview(container), 'device="mobile"')!.getAttribute("aria-pressed")).toBe("true");
        // The builder's canvas keeps its own width.
        expect(container.querySelector<HTMLElement>("[data-snap-grid-canvas]")!.style.maxWidth).toBe("1440px");
    });

    test("#1759: the page is named by its layout's title, the one its publish lists it under: Preview's heading, Publish…'s popover and the published entry's title are one", async () => {
        const { container } = await mountBuilder();
        const key = { project: "ops", page: "f-regional" };
        const entry = (await readRecord()).get(key)!;
        expect([entry.title, entry.draft.title]).toEqual(["Regional", "Regional"]);
        await h.patch(ex.studioPages, withEntry(key, { ...entry, title: "Regional, as listed" })(await readRecord()));
        await previewPage("f-regional");
        expect(partIn(preview(container), "frame")!.querySelector("h2")!.textContent).toBe("Regional");
        // Publish directly from Preview's toolbar.
        await act(async () => { fireEvent.click(within(preview(container)).getByRole("button", { name: "Publish…" })); });
        await settle();
        expect(partIn(publishDialog(), "versions")!.textContent).toBe("Regional · v3 → v4");
        await act(async () => { fireEvent.click(publishButton()); });
        await settle();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        const published = (await readRecord()).get(key)!;
        expect([published.title, published.draft.title]).toEqual(["Regional", "Regional"]);
        // Reopening Publish… shows it up to date at v4 live.
        await act(async () => { fireEvent.click(within(preview(container)).getByRole("button", { name: "Publish…" })); });
        await settle();
        expect([partIn(publishDialog(), "head")!.textContent, partIn(publishDialog(), "versions")!.textContent]).toEqual(["Up to date", "Regional · v4 live"]);
    });

    test("E3, E5: Publish… popover — anchored to its button, ready to publish with version transition and changes since live", async () => {
        await mountBuilder();
        await openPublish("f-regional");
        expect(screen.getByRole("button", { name: "Publish…" }).closest("[data-part=trigger]")!.getAttribute("data-state")).toBe("open");
        expect(within(publishDialog()).getByText("Publish ·").textContent).toBe("Publish · Regional");
        expect(partIn(publishDialog(), "head")!.textContent).toBe("Ready to publish");
        expect(partIn(publishDialog(), "versions")!.textContent).toBe("Regional · v3 → v4");
        expect(partIn(publishDialog(), "versions")!.lastElementChild!.textContent).toBe("v4");
        expect(partIn(publishDialog(), "count")!.textContent).toBe("3 changes since v3");
        expect(rows()).toEqual([
            ["fas plus-minus", "Moved Revenue trend", "page → row 1"],
            ["fas plus-minus", "Resized Revenue trend", "width 100% → 67% · height content → 100%"],
            ["fas plus", "Added Breakdown bars", "row 1 · 33% × 100%"],
        ]);
        expect(publishButton().textContent).toBe("Publish v4");
        expect(publishButton().disabled).toBe(false);
        // Nothing unsaved: Save as draft is omitted from the foot.
        expect(saveButton()).toBeNull();
    });

    test("E3: a page never published is its first version — every placement added", async () => {
        await mountBuilder();
        await openPublish("a-overview");
        expect(partIn(publishDialog(), "head")!.textContent).toBe("Ready to publish");
        expect(partIn(publishDialog(), "versions")!.textContent).toBe("Overview · v1");
        expect(partIn(publishDialog(), "count")!.textContent).toBe("2 changes · first version");
        expect(rows()).toEqual([["fas plus", "Added KPI rail", "page · 100% × content"], ["fas plus", "Added Revenue trend", "page · 67% × content"]]);
        expect(publishButton().textContent).toBe("Publish v1");
    });

    test("E3: a placement the draft removes since the live version is signed with Font Awesome's minus (#1263)", async () => {
        const { container } = await mountBuilder();
        await openPage("f-regional");
        await keyOn(container, "p-kpi", { key: "Delete" });
        await openPublish();
        expect(rows().map((row) => row.slice(0, 2))).toEqual([
            ["fas plus-minus", "Moved Revenue trend"],
            ["fas plus-minus", "Resized Revenue trend"],
            ["fas plus", "Added Breakdown bars"],
            ["fas minus", "Removed KPI rail"],
        ]);
    });

    test("E3: a page live as it stands is up to date — nothing to publish", async () => {
        await mountBuilder();
        await openPublish("b-weekly");
        expect(partIn(publishDialog(), "head")!.textContent).toBe("Up to date");
        expect(partIn(publishDialog(), "versions")!.textContent).toBe("Weekly · v1 live");
        expect(partIn(publishDialog(), "count")!.textContent).toBe("No changes since v1");
        expect(partIn(publishDialog(), "changes")).toBeNull();
        expect(publishButton().disabled).toBe(true);
        expect(saveButton()).toBeNull();
    });

    test("E3: a template is not published — no change list", async () => {
        await mountBuilder();
        await openPublish("e-starter");
        expect(partIn(publishDialog(), "head")!.textContent).toBe("Templates are not published");
        expect(partIn(publishDialog(), "versions")!.textContent).toBe("Starter · template");
        expect(partIn(publishDialog(), "count")).toBeNull();
        expect(publishButton().textContent).toBe("Publish");
        expect(publishButton().disabled).toBe(true);
    });

    test("E6: Publish is one commit — the draft the next live version — closes the popover and updates the status", async () => {
        const { container } = await mountBuilder();
        await openPublish("f-regional");
        await act(async () => { fireEvent.click(publishButton()); });
        await settle();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(await commits()).toEqual(["patch", ...before]);
        const regional = (await readRecord()).get(REGIONAL)!;
        if (regional.kind.type !== "page" || regional.live.type !== "some") throw new Error("expected a published page");
        expect(regional.live.value.version).toBe(4n);
        expect(regional.live.value.page).toEqual(regional.draft);
        expect(container.querySelector("[data-studio-status]")!.textContent).toBe("Live");
    });

    test("E6: with drafts on the canvas, Publish… shows the drafted changes and Publish saves them first, then publishes", async () => {
        const { container } = await mountBuilder();
        await openPage("f-regional");
        await keyOn(container, "p-trend", { key: "[" });
        await openPublish();
        expect(rows()[1]).toEqual(["fas plus-minus", "Resized Revenue trend", `width 100% → ${NARROWER} · height content → 100%`]);
        expect(saveButton()).not.toBeNull();
        expect(saveButton()!.disabled).toBe(false);
        await act(async () => { fireEvent.click(publishButton()); });
        await settle();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(await commits()).toEqual(["patch", "patch", ...before]);
        const regional = (await readRecord()).get(REGIONAL)!;
        if (regional.kind.type !== "page" || regional.live.type !== "some") throw new Error("expected a published page");
        expect(regional.live.value.version).toBe(4n);
        expect(regional.live.value.page.cells.map((c) => c.key)).toEqual(["p-kpi", "across-p-trend", "p-trend", "p-bars"]);
        expect(regional.live.value.page.cells.find((c) => c.key === "p-trend")!.width).not.toEqual(share(66.67));
    });

    test("E6: Save as draft in the popover foot is the canvas's Save alone — one commit to the draft, nothing published", async () => {
        const { container } = await mountBuilder();
        await openPage("f-regional");
        await keyOn(container, "p-trend", { key: "[" });
        await openPublish();
        await act(async () => { fireEvent.click(saveButton()!); });
        await settle();
        await waitFor(() => expect(saveButton()).toBeNull());
        expect(await commits()).toEqual(["patch", ...before]);
        const regional = (await readRecord()).get(REGIONAL)!;
        if (regional.kind.type !== "page" || regional.live.type !== "some") throw new Error("expected a page");
        expect(regional.draft.cells.find((c) => c.key === "p-trend")!.width).not.toEqual(share(66.67));
        expect(regional.live.value.version).toBe(3n);
        expect(partIn(publishDialog(), "head")!.textContent).toBe("Ready to publish");
    });

    test("E6: a publish another overtook is refused in the popover, which stays open — and the other stands", async () => {
        await mountBuilder();
        await openPublish("f-regional");
        const publish = East.compile(Studio.publish, []);
        await h.race(ex.studioPages, () => { fireEvent.click(publishButton()); }, (now) => applyPages(now, publish(now, REGIONAL)));
        await waitFor(() => expect(partIn(publishDialog(), "refused")).not.toBeNull());
        expect(partIn(publishDialog(), "refused")!.getAttribute("role")).toBe("alert");
        expect(partIn(publishDialog(), "refused")!.textContent).toBe("Another write changed this page first — review it and publish again");
        expect(await commits()).toEqual(["patch", ...before]);
    });
});

describe("the conflicts example (studioConflicts)", () => {
    test("a tile narrowed here, then Someone else saves, is one conflict named by the tile's title, the tile wearing the ring until it is chosen", async () => {
        const { container } = await h.mount(ex.studioConflicts, { storageKey: "studio-conflicts" });
        await settle();
        await waitFor(() => expect(container.querySelector('[data-snap-grid-tile="a-orders"]')).not.toBeNull());
        // Two grid cells narrower here, the room going to the bars beside it; someone else's save makes every tile a share
        // 5 narrower: the orders conflict, and so do the bars.
        await keyOn(container, "a-orders", { key: "[" });
        await keyOn(container, "a-orders", { key: "[" });
        await act(async () => { fireEvent.click(within(container).getByRole("button", { name: "Someone else saves" })); });
        await settle();
        const [card, ...more] = await conflictCards(container);
        expect(more.map((other) => other.item)).toEqual(["Breakdown bars"]);
        expect(card!.item).toBe("Orders by week");
        expect(tile(container, "a-orders").hasAttribute("data-conflict")).toBe(true);
        await act(async () => { fireEvent.click(card!.radio("source")); });
        await settle();
        expect(tile(container, "a-orders").hasAttribute("data-conflict")).toBe(false);
    });
});
