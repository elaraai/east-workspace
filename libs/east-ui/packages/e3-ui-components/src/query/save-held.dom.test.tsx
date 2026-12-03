/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The query builder through a Save whose reads come back late — the three
 * checks every builder runs (`shared/save-held.test-utils.ts`, east-workspace#1608),
 * over the query examples on e3, in both its forms: in a query library's own
 * frame (`<Query.Library>` in place, the query read by key through the
 * library's `rows` source, east-workspace#1896), and over the saved queries
 * record read whole (`<Query.Builder>`).
 *
 * - A query's text changed, a new query named and saved (its Save going
 *   through the name popover the builder asks for), and a step removed from a
 *   saved query each stay as drafted from the press of Save until the record
 *   is read again, never drawn as the query stood before them while its reads
 *   are on their way.
 * - A Save never stops the editing: another edit made while the record is read
 *   again is taken and drawn at once, stays drawn as the reads land one at a
 *   time, and the next Save writes it.
 * - The same with the page evaluated again at every step: nothing leaves the
 *   builder for it, and nothing reverts.
 */

import { describe, expect, test, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { printJq, type ValueTypeOf } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { Query } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/query/query";
import { editedThroughReload, redrawnThroughReload, savedThroughReload } from "../shared/save-held.test-utils.js";
import { act, e3Harness, evaluatesAgain, settle, slot } from "../e3-web-mount.test-utils.js";
// The query library and the builder are extensions: their renderers register as they load.
import "./library.js";
import "./builder.js";

type Saved = ValueTypeOf<typeof Query.Types.Saved>;

// The library's cards are read a window at a time into a measured view: the harness measures one.
const h = e3Harness({ "query/query": ex }, { measure: true });
evaluatesAgain();

const TOP = "Top shipped orders, 2026";
const SHORT = "Short orders";
const RENAMED = "Top 5 shipped orders";

type QueryRecord = typeof ex.queries | typeof ex.queriesEmpty | typeof ex.placeQueries;

/** A builder under test, as a page shows it: how a saved query and a new one open in it, and the record each saves. */
interface Form {
    /** Its name, in a test's. */
    readonly name: string;
    /** The saved queries record a saved query edits. */
    readonly record: QueryRecord;
    /** The saved queries record a new query saves into. */
    readonly newRecord: QueryRecord;
    /** Mounts it open on `TOP`, settled, and returns what holds the builder. */
    readonly mountSaved: () => Promise<HTMLElement>;
    /** Mounts it open on a new query on `orders`, settled, and returns what holds the builder. */
    readonly mountNew: () => Promise<HTMLElement>;
}

/** The library waiting under what its frame shows. */
const stage = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-stage]")!;
/** What the library's frame shows in its place: here, the builder. */
const shown = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-shown]");
/** The library's cards. */
const cards = (c: HTMLElement) => [...stage(c).querySelectorAll<HTMLElement>("[data-library-gallery] [data-library-card]")];
/** A card of the library, by its query's name. */
const cardOf = (c: HTMLElement, name: string) => cards(c).find((card) => card.getAttribute("data-library-card") === name)!;

/** A press on an element, as a pointer does, and what it leads to settled. */
async function press(el: Element) {
    await act(async () => {
        fireEvent.mouseDown(el, { button: 0 });
        fireEvent.click(el);
    });
    await settle();
}

/** Opens a menu from the keyboard, arrows down to an item and picks it. */
async function pickFromMenu(trigger: HTMLElement, name: string) {
    await act(async () => { trigger.focus(); fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
    const menu = screen.getByRole("menu");
    for (let step = 0; step < 20 && menu.querySelector("[data-highlighted]")?.textContent !== name; step++) {
        await act(async () => { fireEvent.keyDown(menu, { key: "ArrowDown" }); });
    }
    await act(async () => { fireEvent.keyDown(menu, { key: "Enter" }); });
    await settle();
}

/** The builder in a query library's frame (#1897): the authors' library in place. */
const inPlace: Form = {
    name: "in a query library's frame",
    record: ex.placeQueries,
    newRecord: ex.placeQueries,
    async mountSaved() {
        const { container } = await h.mount(ex.queryLibraryInPlace, { storageKey: "query-save-held" });
        await vi.waitFor(() => expect(cards(container).length).toBeGreaterThan(0));
        await settle();
        await press(within(cardOf(container, TOP)).getByRole("button", { name: `Edit ${TOP}` }));
        await vi.waitFor(() => expect(shown(container)?.querySelectorAll("[data-step-kind]").length).toBe(5));
        await settle();
        return shown(container)!;
    },
    async mountNew() {
        const { container } = await h.mount(ex.queryLibraryInPlace, { storageKey: "query-save-held-new" });
        await vi.waitFor(() => expect(cards(container).length).toBeGreaterThan(0));
        await settle();
        const libraryToolbar = stage(container).querySelector<HTMLElement>('[data-builder-frame] [data-frame-slot="toolbar"]')!;
        await pickFromMenu(within(libraryToolbar).getByRole("button", { name: "New query" }), "orders");
        await vi.waitFor(() => expect(shown(container)?.querySelector("[data-query-builder]")).not.toBeNull());
        await settle();
        return shown(container)!;
    },
};

/** `<Query.Builder>` over the saved queries record read whole. */
const joined: Form = {
    name: "over the record read whole",
    record: ex.queries,
    newRecord: ex.queriesEmpty,
    async mountSaved() {
        const { container } = await h.mount(ex.queryBuilder, { storageKey: "query-save-held" });
        await vi.waitFor(() => expect(container.querySelectorAll("[data-step-kind]").length).toBe(5));
        await settle();
        return container;
    },
    async mountNew() {
        const { container } = await h.mount(ex.queryBuilderEmpty, { storageKey: "query-save-held-new" });
        await vi.waitFor(() => expect(container.querySelector("[data-query-builder]")).not.toBeNull());
        await settle();
        return container;
    },
};

/** The jq editor's textarea inside the builder. */
const jqArea = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="jq query"]')!;
/** The builder's step cards, in order. */
const stepCards = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-query-steps] [data-step-kind]")];

/**
 * What the Query tab draws of the open query, as a person sees it — the jq
 * editor's text in jq mode, or the step cards' kinds and words in visual mode
 * — and `null` if the builder is not drawn.
 */
function look(root: HTMLElement) {
    const tab = root.querySelector<HTMLElement>('[data-query-tab="query"]');
    if (tab === null) return null;
    const mode = tab.getAttribute("data-mode");
    if (mode === "jq") return ["jq", root.querySelector<HTMLTextAreaElement>('textarea[aria-label="jq query"]')?.value ?? null];
    if (mode === "visual") return ["visual", stepCards(root).map((card) => [card.getAttribute("data-step-kind"), card.textContent])];
    return null;
}

/** Switches the Query tab to the jq view. */
async function showJq(root: HTMLElement) {
    await press(within(within(root).getByRole("group", { name: "View" })).getByRole("button", { name: "jq" }));
    await vi.waitFor(() => expect(jqArea(root)).not.toBeNull());
}

/** Changes the jq text and leaves the editor so it records one gesture. */
async function editJq(root: HTMLElement, text: string) {
    await act(async () => { fireEvent.change(jqArea(root), { target: { value: text, selectionStart: text.length, selectionEnd: text.length } }); });
    await act(async () => { fireEvent.blur(jqArea(root)); });
    await settle();
}

/** Adds a step via the Query tab's Quick add buttons. */
async function quickAdd(root: HTMLElement, label: string) {
    await press(within(root.querySelector<HTMLElement>("[data-query-foot]")!).getByRole("button", { name: label }));
}

/** Removes the last step card in the Query tab. */
function clickRemoveLastStep(root: HTMLElement) {
    const cardsNow = stepCards(root);
    const last = cardsNow[cardsNow.length - 1]!;
    fireEvent.click(within(last).getByRole("button", { name: "Remove step" }));
}

/**
 * Presses Save through the history bar; when Save opens the naming popover
 * (a new query's first Save), enters `name` and presses the popover's Save.
 * On a second Save (after the query is saved), no popover opens and the press
 * commits directly.
 */
function saveNamed(root: HTMLElement, name: string) {
    return [
        () => {
            fireEvent.click(within(slot(root, "toolbar")).getByRole("button", { name: editingMessages.apply() }));
        },
        () => {
            const dialog = screen.queryByRole("dialog");
            if (dialog !== null) {
                fireEvent.change(within(dialog).getByRole("textbox", { name: "Query name" }), { target: { value: name } });
            }
        },
        () => {
            const dialog = screen.queryByRole("dialog");
            if (dialog !== null) {
                fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
            }
        },
    ] as const;
}

/**
 * Presses `Save…` to rename a saved query through the save popover (removing
 * the old key and saving under `name`).
 */
function saveRenamed(root: HTMLElement, name: string) {
    return [
        () => {
            fireEvent.click(within(slot(root, "toolbar")).getByRole("button", { name: "Save…" }));
        },
        () => {
            const dialog = screen.getAllByRole("dialog")[0]!;
            fireEvent.change(within(dialog).getByRole("textbox", { name: "Query name" }), { target: { value: name } });
        },
        () => {
            const dialog = screen.getAllByRole("dialog")[0]!;
            fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
        },
    ] as const;
}

/** The saved query's program as e3 holds it, printed as pipeline jq; `undefined` if absent. */
async function storedProgram(record: QueryRecord, name: string): Promise<string | undefined> {
    const held: Saved = await h.read(record);
    const query = held.get(name);
    return query === undefined ? undefined : printJq(query.program, { layout: "pipeline" }).text;
}

/** The builder's reads of the saved queries record: every dataset request (read whole, rows by key, pages, indexes). */
const readsOf = (record: { readonly name: string }) => (request: { readonly dataset: string | undefined }) =>
    request.dataset === `records.${record.name}`;

describe.each([inPlace, joined])("Query builder $name: a Save whose reads come back late (#1608)", (form) => {
    test("a query's text changed stays as edited while the record is read again after the Save, and once it is", async () => {
        const root = await form.mountSaved();
        await showJq(root);
        const edited = jqArea(root).value.replace(".[:10]", ".[:5]");
        expect(edited).not.toBe(jqArea(root).value);
        await editJq(root, edited);
        await savedThroughReload({ e3: h.e3, container: root, reads: readsOf(form.record), look: () => look(root) });
        expect(await storedProgram(form.record, TOP)).toContain(".[:5]");
    });

    test.each([
        ["a Save never stops the editing: a query's text changed again while the record is read again after a Save is taken at once, stays as the reads land, and the next Save writes it", editedThroughReload],
        ["the page evaluated again while the record is read again after a Save of changed text reverts nothing: a second text edit meanwhile is taken at once, stays as the page is evaluated again and the reads land, and the next Save writes it", redrawnThroughReload],
    ])("%s", async (_name, through) => {
        const root = await form.mountSaved();
        await showJq(root);
        const first = jqArea(root).value.replace(".[:10]", ".[:5]");
        const second = first.replace(".[:5]", ".[:3]");
        await editJq(root, first);
        await through({
            e3: h.e3, container: root, reads: readsOf(form.record), look: () => look(root),
            again: [
                () => { fireEvent.change(jqArea(root), { target: { value: second, selectionStart: second.length, selectionEnd: second.length } }); },
                () => { fireEvent.blur(jqArea(root)); },
            ],
        });
        expect(await storedProgram(form.record, TOP)).toContain(".[:3]");
    });

    test("a new query named and saved — Save going through the name the builder asks for — stays as drafted while the record is read again, and once it is", async () => {
        const root = await form.mountNew();
        await quickAdd(root, "Keep the first");
        expect(stepCards(root)).toHaveLength(1);
        await savedThroughReload({
            e3: h.e3, container: root, reads: readsOf(form.newRecord), look: () => look(root),
            save: saveNamed(root, SHORT),
        });
        expect(await storedProgram(form.newRecord, SHORT)).toBe(".orders\n| .[:10]");
        expect(root.querySelector("[data-query-builder]")!.getAttribute("data-query-open")).toBe(`query.saved:"${SHORT}"`);
    });

    test.each([
        ["a Save of a new query never stops the editing: a step added while the record is read again after naming and saving is taken at once, stays as the reads land, and the next Save writes it", editedThroughReload],
        ["the page evaluated again while the record is read again after naming and saving a new query takes nothing off the builder: a step added meanwhile is taken at once, stays as the page is evaluated again and the reads land, and the next Save writes it", redrawnThroughReload],
    ])("%s", async (_name, through) => {
        const root = await form.mountNew();
        await quickAdd(root, "Keep the first");
        await through({
            e3: h.e3, container: root, reads: readsOf(form.newRecord), look: () => look(root),
            save: saveNamed(root, SHORT),
            again: () => { fireEvent.click(within(root.querySelector<HTMLElement>("[data-query-foot]")!).getByRole("button", { name: "Keep the first" })); },
        });
        expect(await storedProgram(form.newRecord, SHORT)).toBe(".orders\n| .[:10]\n| .[:10]");
    });

    test("a step removed from a saved query stays off while the record is read again after the Save, and once it is", async () => {
        const root = await form.mountSaved();
        expect(stepCards(root)).toHaveLength(5);
        await act(async () => { clickRemoveLastStep(root); });
        await settle();
        expect(stepCards(root)).toHaveLength(4);
        await savedThroughReload({ e3: h.e3, container: root, reads: readsOf(form.record), look: () => look(root) });
        const saved = await storedProgram(form.record, TOP);
        expect(saved).not.toContain(".[:10]");
        expect(saved).toContain("sort_by(-.total)");
    });

    test.each([
        ["a Save never stops the editing: a second step removed while the record is read again after a Save is taken at once, stays off as the reads land, and the next Save writes it", editedThroughReload],
        ["the page evaluated again while the record is read again after a Save of a removed step puts nothing back: a second step removed meanwhile is taken at once, stays off as the page is evaluated again and the reads land, and the next Save writes it", redrawnThroughReload],
    ])("%s", async (_name, through) => {
        const root = await form.mountSaved();
        await act(async () => { clickRemoveLastStep(root); });
        await settle();
        expect(stepCards(root)).toHaveLength(4);
        await through({
            e3: h.e3, container: root, reads: readsOf(form.record), look: () => look(root),
            again: () => { clickRemoveLastStep(root); },
        });
        const saved = await storedProgram(form.record, TOP);
        expect(saved).not.toContain(".[:10]");
        expect(saved).not.toContain("sort_by(-.total)");
    });

    test("a saved query renamed via Save… removes its old name and stays drawn under its new one while the record is read again", async () => {
        const root = await form.mountSaved();
        await act(async () => { clickRemoveLastStep(root); });
        await settle();
        expect(stepCards(root)).toHaveLength(4);
        await savedThroughReload({
            e3: h.e3, container: root, reads: readsOf(form.record), look: () => look(root),
            save: saveRenamed(root, RENAMED),
        });
        expect(await storedProgram(form.record, TOP)).toBeUndefined();
        expect(await storedProgram(form.record, RENAMED)).toContain("sort_by(-.total)");
        expect(root.querySelector("[data-query-builder]")!.getAttribute("data-query-open")).toBe(`query.saved:"${RENAMED}"`);
    });
});
