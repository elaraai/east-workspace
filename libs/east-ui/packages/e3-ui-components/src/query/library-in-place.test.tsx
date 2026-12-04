/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Query.Library>` in place (east-workspace#1890), over the query examples'
 * in-place saved queries record on e3 — the examples themselves, as the
 * showcase mounts them:
 *
 * - **The cards** (#1897): a group of buttons — the press Open's; an author's
 *   Edit and More.
 * - **One frame** (#1897): a press runs the saved query once and shows its
 *   result in the library's frame, under Back to library, the result's own
 *   controls in the row and no Run, the library waiting under it; View · Edit
 *   switches the same query to the builder, its unsaved changes kept and
 *   counted; the host is told what shows, and draws its breadcrumb from it.
 * - **By key** (#1896): the result and the builder read the one saved query
 *   they show, and the builder saves through it — the record is never read
 *   whole.
 * - **A query's actions** (#1898): Duplicate…, in the builder's save popover,
 *   and Delete…, which asks first in a popover, says what was done in a band,
 *   deletes nothing where it meets a newer save, and takes the query's runs
 *   from Recent.
 * - **For readers** (#1899): nothing saves — no Edit or More on a saved
 *   query — and New query starts one that runs and never saves.
 */

import { describe, test, expect, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { SortedMap, StringType, compareFor, equalFor, type ValueTypeOf } from "@elaraai/east";
import { JqType } from "@elaraai/east";
import { Query } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/query/query";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
// The query library is an extension: its renderer registers as it loads.
import "./library.js";

type Saved = ValueTypeOf<typeof Query.Types.Saved>;

const names = compareFor(StringType);
const programEqual = equalFor(JqType);
const TOP = "Top shipped orders, 2026";
const BOM = "Pump parts cost";
const UNITS = "Units by SKU";

// The cards are read a window at a time into a measured view: the harness measures one.
const h = e3Harness({ "query/query": ex }, { measure: true });

/** The record as e3 holds it now. */
const readRecord = (): Promise<Saved> => h.read(ex.placeQueries);
/** The mutations the record committed, newest first. */
const commits = async (): Promise<string[]> => (await h.history(ex.placeQueries)).commits.map((c) => c.mutation);
/** The reads of the saved queries record whole: none, on a surface that pages it. */
const wholeReads = () => h.requests("read").filter((request) => request.record === ex.placeQueries.name);

/** The library, under what its frame shows. */
const stage = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-stage]")!;
/** What the frame shows in the library's place; `null` while it shows the library. */
const shown = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-shown]");
/** A slot of a builder frame inside an element. */
const slotIn = (el: HTMLElement, name: string) => el.querySelector<HTMLElement>(`[data-builder-frame] [data-frame-slot="${name}"]`)!;
/** The cards, in order. */
const cards = (c: HTMLElement) => [...stage(c).querySelectorAll<HTMLElement>("[data-library-gallery] [data-library-card]")];
/** The cards' queries' names, in order. */
const listed = (c: HTMLElement) => cards(c).map((card) => card.getAttribute("data-library-card"));
/** A query's card. */
const cardOf = (c: HTMLElement, name: string) => cards(c).find((card) => card.getAttribute("data-library-card") === name)!;
/** A card's primary: the button its press is. */
const primaryOf = (card: HTMLElement) => card.querySelector<HTMLButtonElement>("[data-library-primary]")!;
/** The breadcrumb the surface draws from what the frame shows. */
const crumb = (c: HTMLElement) => within(c).getByText(/^Saved queries/).textContent;
/** The names of a toolbar's buttons, in order. */
const controls = (toolbar: HTMLElement) => [...toolbar.querySelectorAll<HTMLElement>("button")].map((button) => button.getAttribute("aria-label") ?? button.textContent);
/** The View · Edit switch of what the frame shows: each segment's name and whether it is checked. */
const viewEdit = (c: HTMLElement) => within(within(shown(c)!).getByRole("radiogroup", { name: "View or edit" })).getAllByRole("radio")
    .map((radio) => [radio.getAttribute("aria-label") ?? radio.textContent, radio.getAttribute("aria-checked")]);
/** The result the frame shows: how it shows, and its count line. */
const result = (c: HTMLElement) => {
    const results = shown(c)!.querySelector<HTMLElement>("[data-query-results]");
    return [results?.getAttribute("data-query-results-view") ?? null, results?.querySelector("[data-query-result-count]")?.textContent ?? null];
};
/** The builder the frame shows; `null` while it shows none. */
const builder = (c: HTMLElement) => shown(c)?.querySelector<HTMLElement>("[data-query-builder]") ?? null;
/** The open popover. */
const popover = () => within(screen.getByRole("dialog"));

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
    const items = [...menu.querySelectorAll("[role=menuitem], [role=separator]")].map((item) => (item.getAttribute("role") === "separator" ? "—" : item.textContent));
    await act(async () => { fireEvent.keyDown(menu, { key: "Escape" }); });
    await settle();
    return items;
}

/** Mounts the authors' library in place, and waits for its first cards. */
async function mountAuthors() {
    const mounted = await h.mount(ex.queryLibraryInPlace, { storageKey: "query-place" });
    await vi.waitFor(() => expect(cards(mounted.container).length).toBeGreaterThan(0));
    await settle();
    return mounted;
}

/** Mounts the readers' library, and waits for its first cards. */
async function mountReaders() {
    const mounted = await h.mount(ex.queryLibraryReaders, { storageKey: "query-readers" });
    await vi.waitFor(() => expect(cards(mounted.container).length).toBeGreaterThan(0));
    await settle();
    return mounted;
}

/** Opens a query from its card, and waits for its run to give its result. */
async function open(c: HTMLElement, name: string) {
    await press(primaryOf(cardOf(c, name)));
    await vi.waitFor(() => expect(shown(c)).not.toBeNull());
    await vi.waitFor(() => expect(result(c)[0]).not.toBeNull(), { timeout: 10_000 });
    await settle();
}

/** Switches what the frame shows to View, or to Edit. */
async function switchTo(c: HTMLElement, name: RegExp) {
    await press(within(within(shown(c)!).getByRole("radiogroup", { name: "View or edit" })).getByRole("radio", { name }));
}

/** Starts a new query on a data source, from New query's menu. */
async function newQueryOn(c: HTMLElement, source: string) {
    await pickFromMenu(within(slotIn(stage(c), "toolbar")).getByRole("button", { name: "New query" }), source);
    await vi.waitFor(() => expect(builder(c)).not.toBeNull());
    await settle();
}

/** Quick add: a step at the end of the open query. */
async function quickAdd(c: HTMLElement, label: string) {
    await press(within(shown(c)!.querySelector<HTMLElement>("[data-query-foot]")!).getByRole("button", { name: label }));
}

describe("<Query.Library> in place — an author's cards (#1897)", () => {
    test("a card is a group of buttons: its press Open, named for its card; Edit and More at its foot's end", async () => {
        const { container } = await mountAuthors();
        const top = cardOf(container, TOP);
        expect([top.getAttribute("role"), top.getAttribute("aria-label")]).toEqual(["group", TOP]);
        expect([primaryOf(top).textContent, primaryOf(top).getAttribute("aria-label")]).toEqual(["Open", `Open ${TOP}`]);
        expect([...top.querySelectorAll("[data-library-icons] button")].map((button) => button.getAttribute("aria-label"))).toEqual([`Edit ${TOP}`, `More for ${TOP}`]);
        expect(await menuOf(within(top).getByRole("button", { name: `More for ${TOP}` }))).toEqual(["Duplicate…", "—", "Delete…"]);
        expect(container.textContent).not.toContain("Open in builder");
    });
});

describe("<Query.Library> in place — one frame (#1897)", () => {
    test("a card's press runs its query once and shows the result in the library's frame — Back to library, View · Edit, the result's own controls and More, and no Run — the library waiting under it, and the host told", async () => {
        const { container } = await mountAuthors();
        expect([shown(container), crumb(container)]).toEqual([null, "Saved queries"]);
        await open(container, TOP);
        expect(crumb(container)).toBe(`Saved queries / ${TOP}`);
        expect([stage(container).hasAttribute("data-waiting"), stage(container).hasAttribute("inert"), listed(container).includes(TOP)]).toEqual([true, true, true]);
        const toolbar = slotIn(shown(container)!, "toolbar");
        expect(controls(toolbar)).toEqual(["Back to library", "View", "Edit", "Table", "Tree", "Download", "More"]);
        expect(viewEdit(container)).toEqual([["View", "true"], ["Edit", "false"]]);
        // Its ten rows, as a Table; the result draws no band of its own, its controls being the frame's.
        expect(result(container)).toEqual(["table", "10 orders"]);
        expect(shown(container)!.querySelector("[data-query-results-bar]")).toBeNull();
        expect(within(shown(container)!).queryByRole("button", { name: /^Run/ })).toBeNull();
        expect(await menuOf(within(toolbar).getByRole("button", { name: "More" }))).toEqual(["Duplicate…", "—", "Delete…"]);
        expect(wholeReads()).toEqual([]);
    });

    test("Back to library shows the cards as they were left, the focus on the card opened", async () => {
        const { container } = await mountAuthors();
        await open(container, BOM);
        // One value shows as a Tree.
        expect(result(container)[0]).toBe("tree");
        await press(within(shown(container)!).getByRole("button", { name: "Back to library" }));
        expect([shown(container), stage(container).hasAttribute("data-waiting"), crumb(container)]).toEqual([null, false, "Saved queries"]);
        await vi.waitFor(() => expect(document.activeElement).toBe(primaryOf(cardOf(container, BOM))));
    });

    test("View · Edit switches the same query to the builder, in place: its lead the View's, Save… and Run at its end, More after them; Back from Edit is the library", async () => {
        const { container } = await mountAuthors();
        await open(container, TOP);
        await switchTo(container, /^Edit$/);
        await vi.waitFor(() => expect(builder(container)).not.toBeNull());
        expect([crumb(container), builder(container)!.getAttribute("data-query-open"), viewEdit(container)])
            .toEqual([`Saved queries / ${TOP} / Edit`, `query.saved:"${TOP}"`, [["View", "false"], ["Edit", "true"]]]);
        const toolbar = slotIn(shown(container)!, "toolbar");
        expect(controls(toolbar).slice(0, 3)).toEqual(["Back to library", "View", "Edit"]);
        expect([within(toolbar).getByRole("button", { name: "Save…" }) !== null, within(toolbar).getByRole("button", { name: /^Run/ }) !== null]).toEqual([true, true]);
        expect(await menuOf(within(toolbar).getByRole("button", { name: "More" }))).toEqual(["Duplicate…", "—", "Delete…"]);
        // Save… opens one popover (not a second anchored to the unfolded ⋯ chip).
        await press(within(toolbar).getByRole("button", { name: "Save…" }));
        expect(screen.getAllByRole("dialog")).toHaveLength(1);
        await act(async () => { fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); });
        await settle();
        await press(within(toolbar).getByRole("button", { name: "Back to library" }));
        expect([shown(container), crumb(container)]).toEqual([null, "Saved queries"]);
    });

    test("a card's pen opens its query in the builder at once", async () => {
        const { container } = await mountAuthors();
        await press(within(cardOf(container, BOM)).getByRole("button", { name: `Edit ${BOM}` }));
        await vi.waitFor(() => expect(builder(container)?.getAttribute("data-query-open")).toBe(`query.saved:"${BOM}"`));
        expect(crumb(container)).toBe(`Saved queries / ${BOM} / Edit`);
    });

    test("New query opens the builder in the frame on its data source: a query never saved has neither View · Edit nor More", async () => {
        const { container } = await mountAuthors();
        await newQueryOn(container, "orders");
        expect(crumb(container)).toBe("Saved queries / New query on orders");
        const toolbar = slotIn(shown(container)!, "toolbar");
        expect([within(toolbar).queryByRole("radiogroup", { name: "View or edit" }), within(toolbar).queryByRole("button", { name: "More" })]).toEqual([null, null]);
        expect(controls(toolbar)[0]).toBe("Back to library");
        expect(within(toolbar).getByRole("button", { name: "Save…" })).toBeTruthy();
    });

    test("saving a new query without editing its default name commits it, opens it saved, and refuses a second under the same name", async () => {
        const { container } = await mountAuthors();
        await newQueryOn(container, "orders");
        const committed = await commits();
        await press(within(slotIn(shown(container)!, "toolbar")).getByRole("button", { name: "Save…" }));
        await press(popover().getByRole("button", { name: "Save" }));
        const defaultName = "Untitled orders query";
        await vi.waitFor(async () => expect((await readRecord()).has(defaultName)).toBe(true));
        expect(await commits()).toEqual(["patch", ...committed]);
        await vi.waitFor(() => expect(builder(container)?.getAttribute("data-query-open")).toBe(`query.saved:"${defaultName}"`));
        expect(viewEdit(container)).toEqual([["View", "false"], ["Edit", "true"]]);
        // A second untouched new query on orders under the same default name is refused in the popover.
        await press(within(slotIn(shown(container)!, "toolbar")).getByRole("button", { name: "Back to library" }));
        await vi.waitFor(() => expect(listed(container)).toContain(defaultName));
        await newQueryOn(container, "orders");
        await press(within(slotIn(shown(container)!, "toolbar")).getByRole("button", { name: "Save…" }));
        await press(popover().getByRole("button", { name: "Save" }));
        await vi.waitFor(() => expect(popover().getByRole("alert").textContent).toBe(`Another query took the name ${defaultName} first — choose another.`));
    });
});

describe("<Query.Library> in place — by key (#1896)", () => {
    test("the builder's drafts are kept as the frame switches, and Edit counts them; Save writes the query through the entry read by key — the record never read whole", async () => {
        const { container } = await mountAuthors();
        await press(within(cardOf(container, UNITS)).getByRole("button", { name: `Edit ${UNITS}` }));
        await vi.waitFor(() => expect(builder(container)).not.toBeNull());
        const before = (await readRecord()).get(UNITS)!;
        await quickAdd(container, "Keep the first");
        await vi.waitFor(() => expect(viewEdit(container)).toEqual([["View", "false"], ["Edit, 1 unsaved change", "true"]]));
        // Viewed, the result is the query's as saved, and Edit counts what waits.
        await switchTo(container, /^View$/);
        await vi.waitFor(() => expect(result(container)[0]).not.toBeNull(), { timeout: 10_000 });
        expect(viewEdit(container)).toEqual([["View", "true"], ["Edit, 1 unsaved change", "false"]]);
        await switchTo(container, /^Edit/);
        await vi.waitFor(() => expect(builder(container)).not.toBeNull());
        expect(viewEdit(container)).toEqual([["View", "false"], ["Edit, 1 unsaved change", "true"]]);
        const committed = await commits();
        await press(within(slotIn(shown(container)!, "toolbar")).getByRole("button", { name: "Save" }));
        await vi.waitFor(async () => expect(programEqual((await readRecord()).get(UNITS)!.program, before.program)).toBe(false));
        expect(await commits()).toEqual(["patch", ...committed]);
        // Every other query is as it was.
        expect((await readRecord()).size).toBe(ex.queries.default!.size);
        await vi.waitFor(() => expect(viewEdit(container)).toEqual([["View", "false"], ["Edit", "true"]]));
        expect(wholeReads()).toEqual([]);
    });
});

describe("<Query.Library> in place — a query's actions (#1898)", () => {
    test("Duplicate… names a copy in the builder's save popover, offered as the query's name and copy, its tags the query's: one commit, and the copy opens in the builder", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, TOP)).getByRole("button", { name: `More for ${TOP}` }), "Duplicate…");
        const name = popover().getByRole("textbox", { name: "Query name" }) as HTMLInputElement;
        expect([name.value, screen.getByRole("dialog").textContent!.startsWith(`Duplicate · ${TOP}`)]).toEqual([`${TOP} copy`, true]);
        const committed = await commits();
        await press(popover().getByRole("button", { name: "Duplicate" }));
        const copy = `${TOP} copy`;
        await vi.waitFor(async () => expect((await readRecord()).has(copy)).toBe(true));
        const record = await readRecord();
        expect([programEqual(record.get(copy)!.program, record.get(TOP)!.program), [...record.get(copy)!.tags], record.size])
            .toEqual([true, ["sales", "weekly"], ex.queries.default!.size + 1]);
        expect(await commits()).toEqual(["patch", ...committed]);
        await vi.waitFor(() => expect(crumb(container)).toBe(`Saved queries / ${copy} / Edit`));
        await vi.waitFor(() => expect(builder(container)?.getAttribute("data-query-open")).toBe(`query.saved:"${copy}"`));
    });

    test("a copy under a name another query holds is refused in the popover, which stays", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, TOP)).getByRole("button", { name: `More for ${TOP}` }), "Duplicate…");
        await act(async () => { fireEvent.change(popover().getByRole("textbox", { name: "Query name" }), { target: { value: BOM } }); });
        const committed = await commits();
        await press(popover().getByRole("button", { name: "Duplicate" }));
        await vi.waitFor(() => expect(popover().getByRole("alert").textContent).toBe(`${BOM} is taken`));
        expect(await commits()).toEqual(committed);
    });

    test("Delete… asks first, in a popover — what cannot be undone, the query named, and what goes with it — then removes the query and says so in a band under the toolbar", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, TOP)).getByRole("button", { name: `More for ${TOP}` }), "Delete…");
        const asked = screen.getByRole("dialog");
        expect([asked.querySelector("[data-confirm-title]")!.textContent, [...asked.querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent)])
            .toEqual([`Delete ${TOP}?`, ["It goes from the library for everyone, and its runs from Recent."]]);
        expect(asked.textContent).toContain("Can't be undone");
        // Nothing is a dialog over the page: it is the popover anchored to More.
        expect(document.querySelector("[data-scope=dialog]")).toBeNull();
        await press(within(asked).getByRole("button", { name: "Cancel" }));
        expect((await readRecord()).has(TOP)).toBe(true);
        await pickFromMenu(within(cardOf(container, TOP)).getByRole("button", { name: `More for ${TOP}` }), "Delete…");
        const committed = await commits();
        await press(popover().getByRole("button", { name: "Delete query" }));
        await vi.waitFor(async () => expect((await readRecord()).has(TOP)).toBe(false));
        expect(await commits()).toEqual(["patch", ...committed]);
        await vi.waitFor(() => expect(listed(container)).not.toContain(TOP));
        expect(slotIn(stage(container), "banners").textContent).toContain(`${TOP} deleted.`);
        expect((await readRecord()).size).toBe(ex.queries.default!.size - 1);
    });

    test("a delete that meets a newer save deletes nothing: the popover says the query changed, and stays", async () => {
        const { container } = await mountAuthors();
        await pickFromMenu(within(cardOf(container, BOM)).getByRole("button", { name: `More for ${BOM}` }), "Delete…");
        const verb = popover().getByRole("button", { name: "Delete query" });
        // Another session saves the query as the delete goes.
        await h.race(ex.placeQueries, () => { fireEvent.click(verb); }, (now) => {
            const saved = { ...now.get(BOM)!, saved_at: new Date("2026-11-01T09:00:00Z") };
            return new SortedMap([...now].filter(([name]) => names(name, BOM) !== 0).concat([[BOM, saved]]), names);
        });
        await vi.waitFor(() => expect(popover().getByRole("alert").textContent).toBe(`${BOM} changed since it was read, so it was not deleted. Review it and delete it again.`));
        expect((await readRecord()).has(BOM)).toBe(true);
    });

    test("from the frame, Delete says the unsaved changes that go with the query, shows the library again and says what went; its runs leave Recent with it", async () => {
        const { container } = await mountAuthors();
        // Its run joins Recent, as a saved query's.
        await open(container, UNITS);
        await switchTo(container, /^Edit$/);
        await vi.waitFor(() => expect(builder(container)).not.toBeNull());
        await press(within(slotIn(shown(container)!, "start")).getByRole("tab", { name: "Library" }));
        await vi.waitFor(() => expect(within(slotIn(shown(container)!, "start")).getByText(UNITS)).toBeTruthy());
        await press(within(slotIn(shown(container)!, "start")).getByRole("tab", { name: "Query" }));
        await quickAdd(container, "Keep the first");
        await pickFromMenu(within(slotIn(shown(container)!, "toolbar")).getByRole("button", { name: "More" }), "Delete…");
        expect([...screen.getByRole("dialog").querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent))
            .toEqual(["It goes from the library for everyone, and its runs from Recent.", "Its 1 unsaved change goes too."]);
        await press(popover().getByRole("button", { name: "Delete query" }));
        await vi.waitFor(async () => expect((await readRecord()).has(UNITS)).toBe(false));
        await vi.waitFor(() => expect([shown(container), crumb(container)]).toEqual([null, "Saved queries"]));
        expect(slotIn(stage(container), "banners").textContent).toContain(`${UNITS} deleted.`);
        // A new query's builder lists no run of it in Recent.
        await newQueryOn(container, "orders");
        await press(within(slotIn(shown(container)!, "start")).getByRole("tab", { name: "Library" }));
        expect(within(slotIn(shown(container)!, "start")).queryByText(UNITS)).toBeNull();
    });
});

describe("<Query.Library> for readers (#1899)", () => {
    test("nothing saves: a card has no Edit and no More, and its press opens its result under Back to library and the result's controls alone", async () => {
        const { container } = await mountReaders();
        const top = cardOf(container, TOP);
        expect([primaryOf(top).getAttribute("aria-label"), top.querySelectorAll("[data-library-icons] button").length]).toEqual([`Open ${TOP}`, 0]);
        await open(container, TOP);
        expect(controls(slotIn(shown(container)!, "toolbar"))).toEqual(["Back to library", "Table", "Tree", "Download"]);
        expect(result(container)).toEqual(["table", "10 orders"]);
        expect([wholeReads(), h.requests("mutate")]).toEqual([[], []]);
    });

    test("New query starts a query that runs and never saves: no Save…, no Save in its history, no View · Edit and no More", async () => {
        const { container } = await mountReaders();
        await newQueryOn(container, "orders");
        const toolbar = slotIn(shown(container)!, "toolbar");
        // Its history holds its issues' slot, Undo, Redo and Discard: no Save.
        expect(controls(toolbar)).toEqual(["Back to library", "0 issues", "Undo", "Redo", "Discard", "Copy jq", "Run⌘⏎"]);
        await quickAdd(container, "Keep the first");
        // Its history's Save, by its shortcut too, does nothing: no popover asks its name.
        await act(async () => { fireEvent.keyDown(builder(container)!, { key: "s", metaKey: true }); });
        await settle();
        expect([screen.queryByRole("dialog"), h.requests("mutate")]).toEqual([null, []]);
        await press(within(toolbar).getByRole("button", { name: /^Run/ }));
        await vi.waitFor(() => expect(shown(container)!.querySelector("[data-query-results] [data-query-result-count]")?.textContent).toBe("10 orders"), { timeout: 10_000 });
        expect(h.requests("mutate")).toEqual([]);
    });
});
