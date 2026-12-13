/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Studio.Library>` in place (east-workspace#1890), over the studio
 * examples' in-place pages record on e3 — the examples themselves, as the
 * showcase mounts them:
 *
 * - **The cards** (#1893): a group of buttons — the press its primary's, Open
 *   or, for a page never published, Edit; an author's status, Edit and More; a
 *   published page's card its live version's.
 * - **One frame** (#1893): a press shows the page in the library's frame,
 *   under Back to library, the library waiting under it; View · Edit switches
 *   the same page to the builder, its unsaved changes kept and counted; the
 *   host is told what shows, and draws its breadcrumb from it.
 * - **By key** (#1892): the page and the builder read the one entry they show,
 *   and the builder saves and publishes through it — the record is never read
 *   whole.
 * - **A page's actions** (#1895): Duplicate…, Save as template… and Delete…,
 *   which asks first in a popover, says what was done in a band, and deletes
 *   nothing where it meets a newer save; a deleted page's alerts go with it.
 * - **For readers** (#1894): nothing writes — only published pages, no
 *   Templates, New page, status, Edit or More — and the library holds what its
 *   frame shows itself, kept for a reload.
 */

import { describe, test, expect, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { East, SortedMap, StringType, compareFor, none, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Studio, StudioKeyType } from "@elaraai/e3-ui/internal";
import * as alertsExamples from "@elaraai/e3-ui/examples/studio/alerts";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, e3Harness, reloadPage, settle } from "../e3-web-mount.test-utils.js";
// The page library is an extension: its renderer registers as it loads.
import "./library.js";

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Pages = ValueTypeOf<typeof Studio.Types.Pages>;
type Alerts = ValueTypeOf<typeof Studio.Types.Alerts>;

const keys = compareFor(StudioKeyType);
const names = compareFor(StringType);
const OVERVIEW: Key = { project: "Ops console", page: "Overview" };
const REGIONAL: Key = { project: "Ops console", page: "Regional rollup" };
const DETAIL: Key = { project: "Ops console", page: "Account detail" };

// The cards are read a window at a time into a measured view: the harness measures one.
const h = e3Harness({ "studio/studio": ex, "studio/alerts": alertsExamples }, { measure: true });

/** The record as e3 holds it now. */
const readRecord = (): Promise<Pages> => h.read(ex.studioPlacePages);
/** The mutations the record committed, newest first. */
const commits = async (): Promise<string[]> => (await h.history(ex.studioPlacePages)).commits.map((c) => c.mutation);
/** The reads of the pages record whole: none, on a surface that pages it. */
const wholeReads = () => h.requests("read").filter((request) => request.record === ex.studioPlacePages.name);

/** The library, under what its frame shows. */
const stage = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-stage]")!;
/** What the frame shows in the library's place; `null` while it shows the library. */
const shown = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-shown]");
/** A slot of a builder frame inside an element. */
const slotIn = (el: HTMLElement, name: string) => el.querySelector<HTMLElement>(`[data-builder-frame] [data-frame-slot="${name}"]`)!;
/** The cards, in order. */
const cards = (c: HTMLElement) => [...stage(c).querySelectorAll<HTMLElement>("[data-library-gallery] [data-library-card]")];
/** The cards' titles, in order. */
const titles = (c: HTMLElement) => cards(c).map((card) => card.querySelector("[data-library-title]")!.textContent);
/** A card, by its title. */
const cardOf = (c: HTMLElement, title: string) => cards(c).find((card) => card.querySelector("[data-library-title]")!.textContent === title)!;
/** A part of a card, as it reads; `undefined` where the card draws none. */
const partOf = (card: HTMLElement, part: string) => card.querySelector(`[data-library-${part}]`)?.textContent;
/** A card's primary: the button its press is. */
const primaryOf = (card: HTMLElement) => card.querySelector<HTMLButtonElement>("[data-library-primary]")!;
/** The breadcrumb the surface draws from what the frame shows. */
const crumb = (c: HTMLElement) => within(c).getByText(/^Library/).textContent;
/** The names of a toolbar's buttons and radios, in order. */
const controls = (toolbar: HTMLElement) => [...toolbar.querySelectorAll<HTMLElement>("button")]
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);
/** The View · Edit switch of what the frame shows: each segment's name and whether it is checked. */
const viewEdit = (c: HTMLElement) => within(within(shown(c)!).getByRole("radiogroup", { name: "View or edit" })).getAllByRole("radio")
    .map((radio) => [radio.getAttribute("aria-label") ?? radio.textContent, radio.getAttribute("aria-checked")]);
/** The tiles the builder's canvas draws in the frame, by key. */
const tiles = (c: HTMLElement) => [...shown(c)!.querySelectorAll("[data-snap-grid-tile]")].map((tile) => tile.getAttribute("data-snap-grid-tile"));
/** The placements the page the frame shows draws, by key. */
const placed = (c: HTMLElement) => [...shown(c)!.querySelectorAll("[data-snap-grid-cell]")].map((cell) => cell.getAttribute("data-snap-grid-cell"));
/** The open popover. */
const popover = () => within(screen.getByRole("dialog"));
/** A layout's placements' keys, its groups left out (#1962). */
const tileKeys = (cells: NonNullable<ReturnType<Pages["get"]>>["draft"]["cells"]) => cells.filter((cell) => cell.content.type !== "group").map((cell) => cell.key);

/** A press on an element, as a pointer does, and what it leads to settled. */
async function press(el: Element) {
    await act(async () => {
        fireEvent.mouseDown(el, { button: 0 });
        fireEvent.click(el);
    });
    await settle();
}

/** Opens a menu from the keyboard, then arrows down to an item and picks it — Zag's pointer handling needs a real pointer. */
async function pickFromMenu(trigger: HTMLElement, name: string) {
    await act(async () => { trigger.focus(); fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
    const menu = screen.getByRole("menu");
    for (let step = 0; step < 20 && menu.querySelector("[data-highlighted]")?.textContent !== name; step++) {
        await act(async () => { fireEvent.keyDown(menu, { key: "ArrowDown" }); });
    }
    await act(async () => { fireEvent.keyDown(menu, { key: "Enter" }); });
    await settle();
}

/** The items of the menu a trigger opens, in order, a rule between them as `—`; then closes it. */
async function menuOf(trigger: HTMLElement) {
    await act(async () => { trigger.focus(); fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
    const menu = screen.getByRole("menu");
    const listed = [...menu.querySelectorAll("[role=menuitem], [role=separator]")].map((item) => (item.getAttribute("role") === "separator" ? "—" : item.textContent));
    await act(async () => { fireEvent.keyDown(menu, { key: "Escape" }); });
    await settle();
    return listed;
}

/** Mounts the authors' library in place, and waits for its first cards. */
async function mountAuthors() {
    const mounted = await h.mount(ex.studioLibraryInPlace, { storageKey: "studio-place" });
    await vi.waitFor(() => expect(cards(mounted.container).length).toBeGreaterThan(0));
    await settle();
    return mounted;
}

/** Mounts the readers' library, and waits for its first cards. */
async function mountReaders() {
    const mounted = await h.mount(ex.studioLibraryReaders, { storageKey: "studio-readers" });
    await vi.waitFor(() => expect(cards(mounted.container).length).toBeGreaterThan(0));
    await settle();
    return mounted;
}

/** Opens a page from its card, and waits for the frame to show it. */
async function open(c: HTMLElement, title: string) {
    await press(primaryOf(cardOf(c, title)));
    await vi.waitFor(() => expect(shown(c)).not.toBeNull());
    await settle();
}

/** Switches what the frame shows to View, or to Edit. */
async function switchTo(c: HTMLElement, name: RegExp) {
    await press(within(within(shown(c)!).getByRole("radiogroup", { name: "View or edit" })).getByRole("radio", { name }));
}

describe("<Studio.Library> in place — an author's cards (#1893)", () => {
    test("a card is a group of buttons: its press Open, named for its card; where its page stands, in the builder's words; Edit and More at its foot's end", async () => {
        const { container } = await mountAuthors();
        const regional = cardOf(container, "Regional rollup");
        expect([regional.getAttribute("role"), regional.getAttribute("aria-label")]).toEqual(["group", "Regional rollup"]);
        expect([partOf(regional, "status"), regional.querySelector("[data-library-status]")!.getAttribute("data-library-status")]).toEqual(["Live", "success"]);
        expect([primaryOf(regional).textContent, primaryOf(regional).getAttribute("aria-label")]).toEqual(["Open", "Open Regional rollup"]);
        expect([...regional.querySelectorAll("[data-library-icons] button")].map((button) => button.getAttribute("aria-label")))
            .toEqual(["Edit Regional rollup", "More for Regional rollup"]);
        expect(await menuOf(within(regional).getByRole("button", { name: "More for Regional rollup" }))).toEqual(["Duplicate…", "Save as template…", "—", "Delete…"]);
    });

    test("a published page's card is its live version's — what Open shows — and says Live · edited where a draft is ahead of it", async () => {
        const { container } = await mountAuthors();
        const overview = cardOf(container, "Overview");
        // Live as v3: the KPI rail, the trend and the board. Its draft adds the bars beside the trend.
        expect([partOf(overview, "status"), partOf(overview, "sublabel"), partOf(overview, "byline")])
            .toEqual(["Live · edited", "KPI rail · Revenue trend · Assignment board", "Ops console · 3 components"]);
        expect(overview.querySelectorAll("[data-library-media] [data-snap-grid-cell]")).toHaveLength(3);
        expect(overview.querySelector("[data-library-status]")!.getAttribute("data-library-status")).toBe("warning");
    });

    test("a page never published has nothing to read: its press is Edit, so it has no pen; its status is Draft, a ring", async () => {
        const { container } = await mountAuthors();
        const detail = cardOf(container, "Account detail");
        expect([partOf(detail, "status"), primaryOf(detail).getAttribute("aria-label")]).toEqual(["Draft", "Edit Account detail"]);
        expect([...detail.querySelectorAll("[data-library-icons] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["More for Account detail"]);
        await press(primaryOf(detail));
        await vi.waitFor(() => expect(tiles(container)).toEqual(["a-kpi", "a-orders", "a-bars", "a-trend"]));
        expect([crumb(container), viewEdit(container)]).toEqual(["Library / Account detail / Edit", [["View", "false"], ["Edit", "true"]]]);
        // Viewed, it says it is not published.
        await switchTo(container, /^View$/);
        await vi.waitFor(() => expect(shown(container)!.textContent).toContain("Account detail is not published yet"));
    });

    test("a template's card: Start a page, which opens New page from it; the pen opens the template in the builder, where there is nothing to view; its More has no Save as template", async () => {
        const { container } = await mountAuthors();
        await press(within(slotIn(stage(container), "toolbar")).getByRole("radio", { name: "Templates" }));
        await vi.waitFor(() => expect(titles(container)).toEqual(["Ops board", "Report brief", "Summary"]));
        const summary = cardOf(container, "Summary");
        expect([partOf(summary, "status"), primaryOf(summary).getAttribute("aria-label")]).toEqual([undefined, "Start a page Summary"]);
        expect(await menuOf(within(summary).getByRole("button", { name: "More for Summary" }))).toEqual(["Duplicate…", "—", "Delete…"]);
        await press(primaryOf(summary));
        expect(popover().getByText("Starts from Summary.")).toBeTruthy();
        await act(async () => { fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); });
        await settle();
        await press(within(summary).getByRole("button", { name: "Edit Summary" }));
        await vi.waitFor(() => expect(tiles(container)).toEqual(["t-kpi", "t-trend", "t-bars"]));
        expect(within(shown(container)!).queryByRole("radiogroup", { name: "View or edit" })).toBeNull();
        expect(within(shown(container)!).getByRole("button", { name: "Back to library" })).toBeTruthy();
    });
});

describe("<Studio.Library> in place — one frame (#1893)", () => {
    test("a card's press shows its page in the library's frame — Back to library, its status, View · Edit and More — the library waiting under it, and the host told", async () => {
        const { container } = await mountAuthors();
        expect([shown(container), crumb(container)]).toEqual([null, "Library"]);
        await open(container, "Overview");
        expect(crumb(container)).toBe("Library / Overview");
        // The library waits: mounted, its cards as they were, out of sight and inert.
        expect([stage(container).hasAttribute("data-waiting"), stage(container).hasAttribute("inert"), titles(container).includes("Overview")]).toEqual([true, true, true]);
        const toolbar = slotIn(shown(container)!, "toolbar");
        // Published and edited since (#1958): View shows the version last published, and says so.
        expect(controls(toolbar)).toEqual(["Back to library", "Published", "Edit", "More"]);
        expect([toolbar.querySelector("[data-studio-status]")!.textContent, viewEdit(container)])
            .toEqual(["Published · draft has changes", [["Published", "true"], ["Edit", "false"]]]);
        expect(within(toolbar).getByRole("radio", { name: "Published" }).getAttribute("title"))
            .toBe("Shows the version last published. The draft's changes show once it is published.");
        // The page as its readers see it: its live version's three placements.
        await vi.waitFor(() => expect(placed(container)).toEqual(["o-kpi", "o-trend", "o-board"]));
        expect(await menuOf(within(toolbar).getByRole("button", { name: "More" }))).toEqual(["Duplicate…", "Save as template…", "—", "Delete…"]);
    });

    test("Back to library shows the cards as they were left, the focus on the card opened", async () => {
        const { container } = await mountAuthors();
        await open(container, "Regional rollup");
        await press(within(shown(container)!).getByRole("button", { name: "Back to library" }));
        expect([shown(container), stage(container).hasAttribute("data-waiting"), crumb(container)]).toEqual([null, false, "Library"]);
        await vi.waitFor(() => expect(document.activeElement).toBe(primaryOf(cardOf(container, "Regional rollup"))));
    });

    test("View · Edit switches the same page to the builder, in place: its draft on the canvas, the lead the View's, no Pages tab in its palette; Back from Edit is the library", async () => {
        const { container } = await mountAuthors();
        await open(container, "Overview");
        await switchTo(container, /^Edit$/);
        await vi.waitFor(() => expect(tiles(container)).toEqual(["o-kpi", "o-trend", "o-bars", "o-board"]));
        expect([crumb(container), viewEdit(container)]).toEqual(["Library / Overview / Edit", [["Published", "false"], ["Edit", "true"]]]);
        const toolbar = slotIn(shown(container)!, "toolbar");
        expect(controls(toolbar).slice(0, 3)).toEqual(["Back to library", "Published", "Edit"]);
        // Edit's status stays the builder's own words (#1958).
        expect(toolbar.querySelector("[data-studio-status]")!.textContent).toBe("Live · edited");
        expect(within(slotIn(shown(container)!, "start")).queryByRole("tab", { name: /Pages/ })).toBeNull();
        await press(within(toolbar).getByRole("button", { name: "Back to library" }));
        expect([shown(container), crumb(container)]).toEqual([null, "Library"]);
    });

    test("a page whose draft is its live version reads Live and View · Edit, and View has no tooltip (#1958)", async () => {
        const { container } = await mountAuthors();
        await open(container, "Regional rollup");
        const toolbar = slotIn(shown(container)!, "toolbar");
        expect([toolbar.querySelector("[data-studio-status]")!.textContent, viewEdit(container)]).toEqual(["Live", [["View", "true"], ["Edit", "false"]]]);
        expect(within(toolbar).getByRole("radio", { name: "View" }).hasAttribute("title")).toBe(false);
    });

    test("once published from Edit, the page reads View · Edit, and View its new live version under Live (#1958)", async () => {
        const { container } = await mountAuthors();
        await open(container, "Overview");
        await switchTo(container, /^Edit$/);
        await vi.waitFor(() => expect(tiles(container)).toEqual(["o-kpi", "o-trend", "o-bars", "o-board"]));
        await press(within(shown(container)!).getByRole("button", { name: "Publish…" }));
        await press(popover().getByRole("button", { name: "Publish v4" }));
        await vi.waitFor(async () => {
            const live = (await readRecord()).get(OVERVIEW)!.live;
            expect(live.type === "some" && live.value.version).toBe(4n);
        });
        await vi.waitFor(() => expect(viewEdit(container)).toEqual([["View", "false"], ["Edit", "true"]]));
        await switchTo(container, /^View$/);
        await vi.waitFor(() => expect(placed(container)).toEqual(["o-kpi", "o-trend", "o-bars", "o-board"]));
        expect(slotIn(shown(container)!, "toolbar").querySelector("[data-studio-status]")!.textContent).toBe("Live");
    });

    test("a card's pen opens its page in the builder at once", async () => {
        const { container } = await mountAuthors();
        await press(within(cardOf(container, "Regional rollup")).getByRole("button", { name: "Edit Regional rollup" }));
        await vi.waitFor(() => expect(tiles(container)).toEqual(["r-trend", "r-bars", "r-visits"]));
        expect(crumb(container)).toBe("Library / Regional rollup / Edit");
    });
});

describe("<Studio.Library> in place — by key (#1892)", () => {
    test("the builder's drafts are kept as the frame switches, and Edit counts them; Save writes the page's draft through the entry read by key — the record never read whole", async () => {
        const { container } = await mountAuthors();
        await open(container, "Regional rollup");
        await switchTo(container, /^Edit$/);
        await vi.waitFor(() => expect(tiles(container)).toEqual(["r-trend", "r-bars", "r-visits"]));
        const visits = shown(container)!.querySelector<HTMLElement>('[data-snap-grid-tile="r-visits"]')!;
        await act(async () => { fireEvent.click(visits); });
        await act(async () => { fireEvent.keyDown(visits, { key: "Delete" }); });
        await settle();
        // The visits go, and so does the row they shared with the bars, which now stand on the page: three entries changed.
        expect([tiles(container), viewEdit(container)]).toEqual([["r-trend", "r-bars"], [["View", "false"], ["Edit, 3 unsaved changes", "true"]]]);
        // Viewed, the page is its live version still, and Edit counts what waits.
        await switchTo(container, /^View$/);
        await vi.waitFor(() => expect(placed(container)).toEqual(["r-trend", "r-bars", "r-visits"]));
        expect(viewEdit(container)).toEqual([["View", "true"], ["Edit, 3 unsaved changes", "false"]]);
        expect(shown(container)!.querySelector("[data-seg-count]")!.textContent).toBe("3");
        await switchTo(container, /^Edit/);
        await vi.waitFor(() => expect(tiles(container)).toEqual(["r-trend", "r-bars"]));
        const before = await commits();
        await press(within(shown(container)!).getByRole("button", { name: "Save" }));
        await vi.waitFor(async () => expect(tileKeys((await readRecord()).get(REGIONAL)!.draft.cells)).toEqual(["r-trend", "r-bars"]));
        expect(await commits()).toEqual(["patch", ...before]);
        // Its live version is as it was, and every other entry too.
        const record = await readRecord();
        expect([record.get(REGIONAL)!.live.type, record.size]).toEqual(["some", ex.studioPages.default!.size]);
        // The saved draft now differs from the live version: View reads Published (#1958).
        await vi.waitFor(() => expect(viewEdit(container)).toEqual([["Published", "false"], ["Edit", "true"]]));
        expect(wholeReads()).toEqual([]);
    });

    test("Publish publishes from the builder in place via its popover, and Preview stays inside the library's frame with Back to library and View · Edit — nothing read whole", async () => {
        const { container } = await mountAuthors();
        await press(primaryOf(cardOf(container, "Account detail")));
        await vi.waitFor(() => expect(tiles(container)).toEqual(["a-kpi", "a-orders", "a-bars", "a-trend"]));
        // Preview keeps the library's lead (Back to library, status, View · Edit) inside the same light BuilderFrame.
        await press(within(shown(container)!).getByRole("button", { name: "Preview" }));
        const preview = shown(container)!.querySelector<HTMLElement>("[data-studio-publish]")!;
        expect(within(preview).getByRole("button", { name: "Back to library" })).toBeTruthy();
        expect(within(preview).getByRole("radiogroup", { name: "View or edit" })).toBeTruthy();
        await press(within(preview).getByRole("button", { name: "Exit preview" }));
        // Publish… opens a single anchored popover directly from the builder toolbar (not a second on the unfolded ⋯ chip).
        await press(within(shown(container)!).getByRole("button", { name: "Publish…" }));
        expect(screen.getAllByRole("dialog")).toHaveLength(1);
        await press(popover().getByRole("button", { name: "Publish v1" }));
        await vi.waitFor(async () => expect((await readRecord()).get(DETAIL)!.published).toBe(true));
        const entry = (await readRecord()).get(DETAIL)!;
        expect([entry.live.type === "some" && entry.live.value.version, entry.live.type === "some" && tileKeys(entry.live.value.page.cells).length]).toEqual([1n, 4]);
        expect(wholeReads()).toEqual([]);
    });

    test("On click in the in-place builder lists the project's pages under Open a page through the scoped index, leaving out templates and other projects' pages", async () => {
        // Put a visual tile on Regional rollup so Configure shows On click.
        const sales = Studio.visual.of("sales", Studio.visual.column({ x: Studio.visual.group("region"), values: [Studio.visual.sum("revenue")] }));
        const now = await readRecord();
        const regional = now.get(REGIONAL)!;
        const withVisual = {
            ...regional,
            draft: {
                ...regional.draft,
                cells: [
                    { key: "r-vis", parent: none, width: variant("share", 100), height: variant("fixed", 240n), title: none, content: sales },
                    ...regional.draft.cells,
                ],
            },
        };
        await h.patch(ex.studioPlacePages, new SortedMap([...now].filter(([key]) => keys(key, REGIONAL) !== 0).concat([[REGIONAL, withVisual]]), keys));

        const { container } = await mountAuthors();
        await press(within(cardOf(container, "Regional rollup")).getByRole("button", { name: "Edit Regional rollup" }));
        await vi.waitFor(() => expect(tiles(container)).toContain("r-vis"));
        const tile = shown(container)!.querySelector<HTMLElement>('[data-snap-grid-tile="r-vis"]')!;
        await act(async () => { fireEvent.click(tile); });
        await settle();

        // Open the On click chooser: Open a page must list the project's pages alone.
        const inspector = slotIn(shown(container)!, "end");
        const clickTrigger = inspector.querySelector<HTMLElement>("[data-configure-click]")!;
        await press(clickTrigger);
        await vi.waitFor(() => {
            const dlg = screen.getByRole("dialog");
            expect(within(dlg).queryByText("Open a page")).not.toBeNull();
            expect(within(dlg).queryByRole("option", { name: /Overview/ })).not.toBeNull();
        });
        const dlg = screen.getByRole("dialog");
        expect(within(dlg).queryByRole("option", { name: /Account detail/ })).not.toBeNull();
        expect(within(dlg).queryByRole("option", { name: /Summary/ })).toBeNull();
        expect(within(dlg).queryByRole("option", { name: /Rota/ })).toBeNull();
        await press(within(dlg).getByRole("option", { name: /Overview/ }));
        await vi.waitFor(() => expect(clickTrigger.getAttribute("data-configure-page")).toBe("Overview"));
        expect(wholeReads()).toEqual([]);
    });
});

describe("<Studio.Library> in place — a page's actions (#1895)", () => {
    test("Duplicate… names a copy, offered as the page's name and copy, its project and tags the page's: one commit, a draft of the page as last saved, opened in the builder", async () => {
        const { container } = await mountAuthors();
        const overview = cardOf(container, "Overview");
        await pickFromMenu(within(overview).getByRole("button", { name: "More for Overview" }), "Duplicate…");
        const name = popover().getByRole("textbox", { name: "Page name" }) as HTMLInputElement;
        expect([name.value, popover().getByText("Copies it as last saved. The copy starts as a draft.") !== null]).toEqual(["Overview copy", true]);
        const before = await commits();
        await press(popover().getByRole("button", { name: "Duplicate" }));
        const copy: Key = { project: "Ops console", page: "Overview copy" };
        await vi.waitFor(async () => expect((await readRecord()).has(copy)).toBe(true));
        const record = await readRecord();
        const made = record.get(copy)!;
        expect([made.kind.type, made.live.type, made.published, [...made.tags], tileKeys(made.draft.cells)])
            .toEqual(["page", "none", false, ["operations", "weekly"], ["o-kpi", "o-trend", "o-bars", "o-board"]]);
        expect(await commits()).toEqual(["patch", ...before]);
        await vi.waitFor(() => expect(crumb(container)).toBe("Library / Overview copy / Edit"));
        await vi.waitFor(() => expect(tiles(container)).toEqual(["o-kpi", "o-trend", "o-bars", "o-board"]));
    });

    test("Save as template…, from a card: the page as last saved, a template under a name", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, "Regional rollup")).getByRole("button", { name: "More for Regional rollup" }), "Save as template…");
        await act(async () => { fireEvent.change(popover().getByRole("textbox"), { target: { value: "Rollup" } }); });
        await press(popover().getByRole("button", { name: "Save template" }));
        const template: Key = { project: "Ops console", page: "Rollup" };
        await vi.waitFor(async () => expect((await readRecord()).get(template)?.kind.type).toBe("template"));
        expect(tileKeys((await readRecord()).get(template)!.draft.cells)).toEqual(["r-trend", "r-bars", "r-visits"]);
        // The page stays as it is, and the frame on the library.
        expect([(await readRecord()).has(REGIONAL), shown(container)]).toEqual([true, null]);
    });

    test("Delete… asks first, in a popover — what cannot be undone, the page named, and what goes with it — then removes the page and says so in a band under the toolbar", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, "Overview")).getByRole("button", { name: "More for Overview" }), "Delete…");
        const asked = screen.getByRole("dialog");
        expect([asked.querySelector("[data-confirm-title]")!.textContent, [...asked.querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent)]).toEqual([
            "Delete Overview?",
            ["Readers lose it now, with its live version, v3.", "Its draft goes too.", "A visual that opens it will show No page."],
        ]);
        expect(asked.textContent).toContain("Can't be undone");
        // Nothing is a dialog over the page: it is the popover anchored to More.
        expect(document.querySelector("[data-scope=dialog]")).toBeNull();
        // Cancel deletes nothing.
        await press(within(asked).getByRole("button", { name: "Cancel" }));
        expect((await readRecord()).has(OVERVIEW)).toBe(true);
        await pickFromMenu(within(cardOf(container, "Overview")).getByRole("button", { name: "More for Overview" }), "Delete…");
        const before = await commits();
        await press(popover().getByRole("button", { name: "Delete page" }));
        await vi.waitFor(async () => expect((await readRecord()).has(OVERVIEW)).toBe(false));
        expect(await commits()).toEqual(["patch", ...before]);
        await vi.waitFor(() => expect(titles(container)).not.toContain("Overview"));
        const band = slotIn(stage(container), "banners");
        expect(band.textContent).toContain("Overview deleted.");
        // Every other entry is as it was.
        expect((await readRecord()).size).toBe(ex.studioPages.default!.size - 1);
        // The band goes as something is opened.
        await open(container, "Regional rollup");
        await press(within(shown(container)!).getByRole("button", { name: "Back to library" }));
        expect(stage(container).querySelector('[data-frame-slot="banners"]')).toBeNull();
    });

    test("a page never published, and a template, each say what goes: no reader loses the one; pages started from the other keep what they took", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, "Account detail")).getByRole("button", { name: "More for Account detail" }), "Delete…");
        expect([...screen.getByRole("dialog").querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent)).toEqual(["It was never published: no reader loses it."]);
        await press(popover().getByRole("button", { name: "Cancel" }));
        await press(within(slotIn(stage(container), "toolbar")).getByRole("radio", { name: "Templates" }));
        await vi.waitFor(() => expect(titles(container)).toContain("Summary"));
        await pickFromMenu(within(cardOf(container, "Summary")).getByRole("button", { name: "More for Summary" }), "Delete…");
        expect([...screen.getByRole("dialog").querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent)).toEqual(["Pages started from it keep what they took."]);
        await press(popover().getByRole("button", { name: "Delete template" }));
        await vi.waitFor(async () => expect((await readRecord()).has({ project: "Ops console", page: "Summary" })).toBe(false));
        await vi.waitFor(() => expect(slotIn(stage(container), "banners").textContent).toContain("Summary deleted."));
    });

    test("a delete that meets a newer save deletes nothing: the popover says the page changed, and stays", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, "Regional rollup")).getByRole("button", { name: "More for Regional rollup" }), "Delete…");
        const verb = popover().getByRole("button", { name: "Delete page" });
        // Another session saves the page's draft as the delete goes.
        await h.race(ex.studioPlacePages, () => { fireEvent.click(verb); }, (now) => {
            const entry = now.get(REGIONAL)!;
            const saved = { ...entry, draft: { ...entry.draft, cells: entry.draft.cells.slice(0, 1) } };
            return new SortedMap([...now].filter(([key]) => keys(key, REGIONAL) !== 0).concat([[REGIONAL, saved]]), keys);
        });
        await vi.waitFor(() => expect(popover().getByRole("alert").textContent)
            .toBe("Regional rollup changed since it was read, so it was not deleted. Review it and delete it again."));
        expect((await readRecord()).get(REGIONAL)!.draft.cells).toHaveLength(1);
    });

    test("from the frame, Delete shows the library again and says what went; the page's unsaved changes go with it", async () => {
        const { container } = await mountAuthors();
        await press(within(cardOf(container, "Regional rollup")).getByRole("button", { name: "Edit Regional rollup" }));
        await vi.waitFor(() => expect(tiles(container)).toEqual(["r-trend", "r-bars", "r-visits"]));
        const visits = shown(container)!.querySelector<HTMLElement>('[data-snap-grid-tile="r-visits"]')!;
        await act(async () => { fireEvent.click(visits); });
        await act(async () => { fireEvent.keyDown(visits, { key: "Delete" }); });
        await settle();
        await pickFromMenu(within(slotIn(shown(container)!, "toolbar")).getByRole("button", { name: "More" }), "Delete…");
        expect([...screen.getByRole("dialog").querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent)).toEqual([
            "Readers lose it now, with its live version, v1.", "Its 3 unsaved changes go too.", "A visual that opens it will show No page.",
        ]);
        await press(popover().getByRole("button", { name: "Delete page" }));
        await vi.waitFor(async () => expect((await readRecord()).has(REGIONAL)).toBe(false));
        await vi.waitFor(() => expect([shown(container), crumb(container)]).toEqual([null, "Library"]));
        expect(slotIn(stage(container), "banners").textContent).toContain("Regional rollup deleted.");
    });
});

/** The alerts record's alerts, the first two set on a page of the in-place record: what its delete removes. */
function alertsOn(page: Key): Alerts {
    const held = [...alertsExamples.studioAlerts.default!];
    return new SortedMap(held.map(([name, alert], at): [string, typeof alert] => [name, at < 2 ? { ...alert, page } : alert]), names);
}

/** An authors' library in place given the alerts record: a page's delete removes its alerts with it. */
const withAlerts = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(ex.studioPlacePages, ["patch"]));
        const rows = $.let(Data.bindPaged(ex.studioPlacePages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
        const slice = $.let(Slice.bindRecords("place-test.rail", {
            rows: { source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title"], fields: { title: { label: "Name" } } },
        }));
        const alerts = $.let(Record.bind(alertsExamples.studioAlerts));
        return Studio.Library({ pages: record, components: [ex.kpiRail, ex.revenueTrend, ex.breakdownBars, ex.visitsSparkline], project: "Ops console", slice: { slice }, inPlace: { alerts, edit: true } });
    }))),
};

describe("<Studio.Library> in place — a deleted page's alerts (#1895)", () => {
    test("given the alerts record, the question counts the page's alerts, and the delete removes them in a commit of their own, every other alert kept", async () => {
        await h.patch(alertsExamples.studioAlerts, alertsOn(REGIONAL));
        const { container } = await h.mount(withAlerts, { storageKey: "studio-place-alerts" });
        await vi.waitFor(() => expect(cards(container).length).toBeGreaterThan(0));
        await settle();
        const alertsBefore = (await h.history(alertsExamples.studioAlerts)).commits.length;
        await pickFromMenu(within(cardOf(container, "Regional rollup")).getByRole("button", { name: "More for Regional rollup" }), "Delete…");
        await vi.waitFor(() => expect([...screen.getByRole("dialog").querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent)).toEqual([
            "Readers lose it now, with its live version, v1.", "Its 2 alerts go too.", "A visual that opens it will show No page.",
        ]));
        await press(popover().getByRole("button", { name: "Delete page" }));
        await vi.waitFor(async () => expect((await readRecord()).has(REGIONAL)).toBe(false));
        await vi.waitFor(async () => expect((await h.read(alertsExamples.studioAlerts)).size).toBe(alertsExamples.studioAlerts.default!.size - 2));
        const left = await h.read(alertsExamples.studioAlerts);
        expect([...left.values()].every((alert) => keys(alert.page, REGIONAL) !== 0)).toBe(true);
        expect((await h.history(alertsExamples.studioAlerts)).commits.length).toBe(alertsBefore + 1);
        await vi.waitFor(() => expect(slotIn(stage(container), "banners").textContent).toContain("Regional rollup deleted."));
    });
});

describe("<Studio.Library> in place — a new page (#1893)", () => {
    test("New page, once made, opens in the builder in place", async () => {
        const { container } = await mountAuthors();
        await press(within(slotIn(stage(container), "toolbar")).getByRole("button", { name: "New page" }));
        await act(async () => { fireEvent.change(popover().getByRole("textbox", { name: "Page name" }), { target: { value: "Q3 review" } }); });
        await press(popover().getByRole("button", { name: "Create page" }));
        const made: Key = { project: "Ops console", page: "Q3 review" };
        await vi.waitFor(async () => expect((await readRecord()).get(made)?.published).toBe(false));
        await vi.waitFor(() => expect(crumb(container)).toBe("Library / Q3 review / Edit"));
        await vi.waitFor(() => expect(within(shown(container)!).getByRole("button", { name: "Back to library" })).toBeTruthy());
        expect((await readRecord()).get(made)!.live.type).toBe("none");
    });
});

describe("<Studio.Library> for readers (#1894)", () => {
    test("nothing writes: the published pages alone, with no Templates, no New page, and no status, Edit or More on a card", async () => {
        const { container } = await mountReaders();
        expect(titles(container)).toEqual(["Rota", "Overview", "Regional rollup", "Weekly export"]);
        const toolbar = slotIn(stage(container), "toolbar");
        expect([within(toolbar).queryByRole("radiogroup", { name: "Pages or templates" }), within(toolbar).queryByRole("button", { name: /New page/ })]).toEqual([null, null]);
        expect([...toolbar.querySelectorAll("[data-record-slice-field]")].map((field) => field.textContent)).toEqual(["Name", "Project", "Tag"]);
        const overview = cardOf(container, "Overview");
        expect([partOf(overview, "status"), primaryOf(overview).getAttribute("aria-label"), overview.querySelectorAll("[data-library-icons] button").length])
            .toEqual([undefined, "Open Overview", 0]);
        expect(container.textContent).not.toMatch(/\b(Live|Draft)\b/);
    });

    test("a card's press opens its page under Back to library alone; the library holds what its frame shows, kept for a reload — and nothing is written or read whole", async () => {
        const first = await mountReaders();
        await open(first.container, "Overview");
        await vi.waitFor(() => expect(placed(first.container)).toEqual(["o-kpi", "o-trend", "o-board"]));
        expect(controls(slotIn(shown(first.container)!, "toolbar"))).toEqual(["Back to library"]);
        expect([wholeReads(), h.requests("mutate")]).toEqual([[], []]);
        // A reload shows the page again.
        reloadPage();
        const again = await h.mount(ex.studioLibraryReaders, { storageKey: "studio-readers" });
        await vi.waitFor(() => expect(shown(again.container)).not.toBeNull());
        await vi.waitFor(() => expect(placed(again.container)).toEqual(["o-kpi", "o-trend", "o-board"]));
        await press(within(shown(again.container)!).getByRole("button", { name: "Back to library" }));
        expect(shown(again.container)).toBeNull();
    });
});
