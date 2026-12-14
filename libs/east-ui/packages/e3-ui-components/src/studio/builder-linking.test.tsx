/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Studio.Builder>` rendered — linking two visuals on the canvas (#1673,
 * LNK-6, LNK-7): a visual's menu's Link puts the canvas in pick mode — a
 * banner, the visuals that can lead marked, the rest not; a click on a leader
 * whose click selects, over one source, links at once, the follower's tile
 * saying so, and Save writes it; a leader whose click was not select is
 * confirmed in a popover that says it will be switched; a placement that can
 * lead nothing says why; Esc and Cancel leave the mode. The record and the
 * builders are `builder.test-utils.tsx`'s.
 */

import { describe, test, expect } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East, NullType, some, variant } from "@elaraai/east";
import { Reactive, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Studio, StudioKeyType } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, settle } from "../e3-web-mount.test-utils.js";
import { components, PAGES, h, ASKED, withEntry, pageAt, readRecord, tile, tilesDrawn, placed, press, share, FULL, CONTENT, type Key } from "./builder.test-utils.js";

describe("<Studio.Builder> — linking on the canvas (#1673)", () => {
    const LINKS: Key = { project: "ops", page: "h-links" };
    const v = Studio.visual;
    /** The Links page, never published: a row of the regions as a list, whose click selects, the sales as bars, whose click filters, and their count; and a note under it. */
    const LINKS_PAGE = pageAt(LINKS, {
        title: "Links",
        cells: [
            ...Studio.across([
                placed("l-regions", v.of("sales", v.list({ item: v.group("region"), values: [v.sum("revenue")] })), share(33.33), FULL),
                placed("l-channels", v.of("sales", v.bar({ x: v.group("channel"), values: [v.sum("revenue")] })), share(33.33), FULL),
                placed("l-count", v.of("sales", v.kpi({ value: v.count() })), share(33.34), FULL),
            ], { height: CONTENT }),
            placed("l-note", v.text("Figures are to last night.")),
        ],
        filters: [],
    });

    /** A builder over the sales, its surface holding the Links page open. */
    const linksBuilder = {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const listed = $.let(components);
            const record = $.let(Record.bind(ex.studioPages, ["patch"]));
            const sales = $.let(Data.bind(ex.studioSales));
            const asked = $.let(State.bind([StudioKeyType], ASKED, { project: "", page: "" }));
            const heard = $.const(East.function([StudioKeyType], NullType, ($2, key) => { $2(asked.write(key)); }));
            return Studio.Builder({
                pages: record, components: listed, project: "ops", page: LINKS, onOpen: heard,
                sources: { sales: Studio.source(sales, { name: "Sales", icon: "receipt" }) },
            });
        }))),
    };

    async function mountLinks() {
        await h.patch(ex.studioPages, withEntry(LINKS, LINKS_PAGE)(PAGES));
        return h.mount(linksBuilder, { storageKey: "studio-builder" });
    }
    /** The Links page's visuals as the record holds them, by their placements' keys. */
    async function saved() {
        const stored = (await readRecord()).get(LINKS)!;
        if (stored.kind.type !== "page") throw new Error("expected a page");
        return new Map(stored.draft.cells.flatMap((cell) => (cell.content.type === "visual" ? [[cell.key, cell.content.value] as const] : [])));
    }
    /** A builder's action on a visual, as a pointer presses it: its tile selected, then its frame's button of that name (#1673). */
    async function frameAction(c: HTMLElement, key: string, name: string) {
        await act(async () => { fireEvent.click(tile(c, key)); });
        await settle();
        await act(async () => { fireEvent.click(within(tile(c, key)).getByRole("button", { name })); });
        await settle();
    }
    /** A content's visual. */
    const visualOf = (content: ReturnType<typeof v.of>) => {
        if (content.type !== "visual") throw new Error("not a visual");
        return content.value;
    };
    const canvas = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-studio-canvas]")!;
    /** The banner's words while a leader is picked; `undefined` outside the mode. */
    const banner = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-studio-linking]")?.textContent ?? undefined;
    /** What each tile is while a leader is picked. */
    const picks = (c: HTMLElement) => ["l-regions", "l-channels", "l-count", "l-note"].map((key) => tile(c, key).querySelector("[data-pick]")?.getAttribute("data-pick") ?? null);
    /** A click on a tile, as a pointer makes it. */
    const clickTile = async (c: HTMLElement, key: string) => {
        await act(async () => { fireEvent.click(tile(c, key)); });
        await settle();
    };
    /** A follower's tag on its tile. */
    const follows = (c: HTMLElement, key: string) => tile(c, key).querySelector("[data-studio-visual-follow]")?.textContent;

    test("LNK-6: Link puts the canvas in pick mode — a banner saying what to do, the visuals that can lead marked; a click on a leader whose click selects links at once, and Save writes it", async () => {
        const { container } = await mountLinks();
        await waitFor(() => expect(tile(container, "l-count")).not.toBeNull());
        expect([canvas(container).hasAttribute("data-linking"), banner(container)]).toEqual([false, undefined]);
        await frameAction(container, "l-count", "Link on the canvas");
        expect(canvas(container).hasAttribute("data-linking")).toBe(true);
        expect(banner(container)).toContain("Click the visual Sales should follow");
        expect(banner(container)).toContain("The outlined visuals can lead. Esc cancels.");
        // A banner, in the frame's banners slot under its toolbar as every builder's banners stand — never floating over it.
        expect(container.querySelector('[data-frame-slot="banners"] [data-studio-linking] [data-banner-title]')?.textContent).toBe("Click the visual Sales should follow");
        // The list and the bars can lead; the visual being linked stands as it is; a text block is neither.
        expect(picks(container)).toEqual(["leader", "leader", "follower", null]);
        await clickTile(container, "l-regions");
        // Linked: the mode left, the follower saying what it follows, the click never the canvas's selection of the leader.
        expect([canvas(container).hasAttribute("data-linking"), banner(container)]).toEqual([false, undefined]);
        // On the canvas a follower names its leader, and its leader says how many follow it.
        await waitFor(() => expect(follows(container, "l-count")).toBe("follows Regions"));
        expect(tile(container, "l-regions").querySelector("[data-studio-visual-leads]")?.textContent).toBe("leads 1");
        expect(tile(container, "l-channels").querySelector("[data-studio-visual-leads]")).toBeNull();
        await press("Save");
        expect((await saved()).get("l-count")!.follow).toEqual(some({ leader: "l-regions", from: "region", to: "region", empty: variant("all", null) }));
        // The leader's click selected already: nothing of it changes.
        expect((await saved()).get("l-regions")!.click).toEqual(variant("select", null));
    });

    test("LNK-7: a leader whose click was not select is confirmed in a popover that says it will be switched; Link writes both", async () => {
        const { container } = await mountLinks();
        await waitFor(() => expect(tile(container, "l-count")).not.toBeNull());
        await frameAction(container, "l-count", "Link on the canvas");
        await clickTile(container, "l-channels");
        // Still in the mode: the popover proposes the match, and says what linking changes.
        expect(canvas(container).hasAttribute("data-linking")).toBe(true);
        const confirm = document.querySelector<HTMLElement>("[data-studio-link-confirm]")!;
        expect(confirm).not.toBeNull();
        expect(document.querySelector("[data-studio-link-match]")!.textContent).toBe("Revenue by channel's channel matches this visual's");
        expect(document.querySelector("[data-studio-link-note=click]")!.textContent).toBe("Revenue by channel will select on click instead of filtering the page.");
        // One source: the match is sure, and says nothing of names.
        expect(document.querySelector("[data-studio-link-note=match]")).toBeNull();
        await act(async () => { fireEvent.click(confirm); });
        await settle();
        expect(canvas(container).hasAttribute("data-linking")).toBe(false);
        await waitFor(() => expect(follows(container, "l-count")).toBe("follows Revenue by channel"));
        await press("Save");
        const now = await saved();
        expect(now.get("l-count")!.follow).toEqual(some({ leader: "l-channels", from: "channel", to: "channel", empty: variant("all", null) }));
        expect(now.get("l-channels")!.click).toEqual(variant("select", null));
    });

    test("LNK-8: a leader's frame's Add a linked visual places a new chart under it, on its source, already following it, selected; a leader whose click was not select is switched; a KPI offers none", async () => {
        const { container } = await mountLinks();
        await waitFor(() => expect(tile(container, "l-regions")).not.toBeNull());
        expect(tilesDrawn(container)).toEqual(["l-regions", "l-channels", "l-count", "l-note"]);
        await frameAction(container, "l-regions", "Add a linked visual");
        // Under the leader, in a column of the two in the row; the new chart selected, saying what it follows.
        await waitFor(() => expect(tilesDrawn(container)).toEqual(["l-regions", "linked-1", "l-channels", "l-count", "l-note"]));
        expect(tile(container, "linked-1").hasAttribute("data-selected")).toBe(true);
        expect(follows(container, "linked-1")).toBe("follows Regions");
        // The bars' click filters: adding a chart that follows them switches it to select.
        await frameAction(container, "l-channels", "Add a linked visual");
        await waitFor(() => expect(tilesDrawn(container)).toEqual(["l-regions", "linked-1", "l-channels", "linked-2", "l-count", "l-note"]));
        // A KPI's clicks tell no field: nothing can follow it, and its frame offers Link alone.
        await clickTile(container, "l-count");
        expect([...tile(container, "l-count").querySelectorAll("[data-snap-grid-action]")].map((b) => b.getAttribute("data-snap-grid-action"))).toEqual(["link"]);
        await press("Save");
        const now = await saved();
        expect(now.get("linked-1")).toEqual(visualOf(v.of("sales", v.column({ x: v.group(""), values: [] }), { follow: { leader: "l-regions", from: "region", to: "region", empty: variant("all", null) } })));
        expect(now.get("linked-2")!.follow).toEqual(some({ leader: "l-channels", from: "channel", to: "channel", empty: variant("all", null) }));
        expect([now.get("l-regions")!.click, now.get("l-channels")!.click]).toEqual([variant("select", null), variant("select", null)]);
    });

    test("a click on a placement that can lead nothing says why and stays in the mode; Esc, and Cancel, leave it with nothing linked", async () => {
        const { container } = await mountLinks();
        await waitFor(() => expect(tile(container, "l-regions")).not.toBeNull());
        await frameAction(container, "l-regions", "Link on the canvas");
        // A KPI's clicks tell no field: nothing can follow it.
        await clickTile(container, "l-count");
        expect(banner(container)).toContain("Sales has nothing to select, so nothing can follow it.");
        expect(canvas(container).hasAttribute("data-linking")).toBe(true);
        // Esc, pressed on the canvas: the mode is left, and the visual being linked is still the canvas's selection.
        await act(async () => { fireEvent.keyDown(tile(container, "l-regions"), { key: "Escape" }); });
        expect([canvas(container).hasAttribute("data-linking"), follows(container, "l-regions")]).toEqual([false, undefined]);
        expect(tile(container, "l-regions").hasAttribute("data-selected")).toBe(true);
        await frameAction(container, "l-regions", "Link on the canvas");
        expect(canvas(container).hasAttribute("data-linking")).toBe(true);
        await act(async () => { fireEvent.click(document.querySelector("[data-studio-link-cancel]")!); });
        expect(canvas(container).hasAttribute("data-linking")).toBe(false);
    });

    test("D-14: one Undo reverses both the follower link / added visual and the leader's switched click (#1963)", async () => {
        const { container } = await mountLinks();
        await waitFor(() => expect(tile(container, "l-count")).not.toBeNull());
        // LNK-7: link l-count to l-channels (whose click filters), switching l-channels to select.
        await frameAction(container, "l-count", "Link on the canvas");
        await clickTile(container, "l-channels");
        await act(async () => { fireEvent.click(document.querySelector<HTMLElement>("[data-studio-link-confirm]")!); });
        await settle();
        await waitFor(() => expect(follows(container, "l-count")).toBe("follows Revenue by channel"));
        // One Undo reverses both the follow and l-channels' click back to filter.
        await press("Undo");
        await waitFor(() => expect(follows(container, "l-count")).toBeUndefined());
        expect((document.querySelector('button[aria-label="Undo"]') as HTMLButtonElement).disabled).toBe(true);
        // LNK-8: Add a linked visual on l-channels (still filter) switches it to select and adds linked-1.
        await frameAction(container, "l-channels", "Add a linked visual");
        await waitFor(() => expect(tilesDrawn(container)).toEqual(["l-regions", "l-channels", "linked-1", "l-count", "l-note"]));
        // One Undo removes linked-1 AND restores l-channels' click back to filter.
        await press("Undo");
        await waitFor(() => expect(tilesDrawn(container)).toEqual(["l-regions", "l-channels", "l-count", "l-note"]));
        expect((document.querySelector('button[aria-label="Undo"]') as HTMLButtonElement).disabled).toBe(true);
    });
});
