/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Studio's page builder through a Save whose reads come back late — the three
 * checks every builder runs (`shared/save-held.test-utils.ts`, east-workspace#1608),
 * over the studio examples on e3, in both its forms: in a page library's own
 * frame (`<Studio.Library>` in place, the page read by key through the
 * library's `rows` source, east-workspace#1892), and over the pages record
 * read whole (`<Studio.Builder>`).
 *
 * - A tile moved and resized, a tile added from the palette, and a tile
 *   removed each stay as drafted — where every tile stands, and its size —
 *   from the press of Save until the page is read again, never drawn as the
 *   page stood before them while its reads are on their way.
 * - A Save never stops the editing: another tile changed while the page is
 *   read again — the canvas's tiles standing in from before the Save — is
 *   taken and drawn at once, and the next Save writes it.
 * - The same with the page evaluated again at every step: no tile moves for
 *   it, and none comes back.
 */

import { describe, expect, test, vi } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { FloatType, IntegerType, OptionType, StringType, equalFor, lessFor, none, printFor, variant, type ValueTypeOf } from "@elaraai/east";
import { SnapGrid } from "@elaraai/east-ui/internal";
import { Studio } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { editedThroughReload, redrawnThroughReload, savedThroughReload } from "../shared/save-held.test-utils.js";
import { act, e3Harness, evaluatesAgain, settle } from "../e3-web-mount.test-utils.js";
// The page library and the builder are extensions: their renderers register as they load.
import "./library.js";
import "./builder.js";

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Pages = ValueTypeOf<typeof Studio.Types.Pages>;
type Size = ValueTypeOf<typeof SnapGrid.Types.Size>;

const textEqual = equalFor(StringType);
const parentEqual = equalFor(OptionType(StringType));
const sizeEqual = equalFor(SnapGrid.Types.Size);
const floatLess = lessFor(FloatType);
const printWhole = printFor(IntegerType);

// The library's cards are read a window at a time into a measured view: the harness measures one.
const h = e3Harness({ "studio/studio": ex }, { measure: true });
evaluatesAgain();

/** A builder under test, as a page shows it: where it is drawn, the record it saves, and the page it is open on. */
interface Form {
    /** Its name, in a test's. */
    readonly name: string;
    /** The pages record it saves. */
    readonly record: typeof ex.studioPages | typeof ex.studioPlacePages;
    /** The page it is open on. */
    readonly page: Key;
    /** A tile on the page itself, in no row, the page's full width. */
    readonly wide: string;
    /** Two tiles sharing a row. */
    readonly pair: readonly [string, string];
    /** Mounts it, open on its page, and returns what holds the builder. */
    readonly mount: () => Promise<HTMLElement>;
}

/** What the library's frame shows in its place: here, the builder. */
const shown = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-shown]");
/** The library's cards. */
const cards = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-library-stage] [data-library-gallery] [data-library-card]")];

/** The builder in a page library's frame (#1893): the authors' library in place, the Regional rollup opened in it by its card's pen. */
const inPlace: Form = {
    name: "in a page library's frame",
    record: ex.studioPlacePages,
    page: { project: "Ops console", page: "Regional rollup" },
    wide: "r-trend",
    pair: ["r-bars", "r-visits"],
    async mount() {
        const { container } = await h.mount(ex.studioLibraryInPlace, { storageKey: "studio-save-held" });
        await vi.waitFor(() => expect(cards(container).length).toBeGreaterThan(0));
        await settle();
        const card = cards(container).find((one) => one.querySelector("[data-library-title]")?.textContent === "Regional rollup")!;
        await press(within(card).getByRole("button", { name: "Edit Regional rollup" }));
        await vi.waitFor(() => expect(shown(container)?.querySelectorAll("[data-snap-grid-tile]")).toHaveLength(3));
        await settle();
        return shown(container)!;
    },
};

/** `<Studio.Builder>` over the pages record read whole, open on the Account detail. */
const joined: Form = {
    name: "over the record read whole",
    record: ex.studioPages,
    page: { project: "Ops console", page: "Account detail" },
    wide: "a-kpi",
    pair: ["a-orders", "a-bars"],
    async mount() {
        const { container } = await h.mount(ex.studioBuilder, { storageKey: "studio-save-held" });
        await vi.waitFor(() => expect(container.querySelectorAll("[data-snap-grid-tile]")).toHaveLength(4));
        await settle();
        return container;
    },
};

/** A press on an element, as a pointer does, and what it leads to settled. */
async function press(el: Element) {
    await act(async () => {
        fireEvent.mouseDown(el, { button: 0 });
        fireEvent.click(el);
    });
    await settle();
}

/** A tile of the canvas. */
const tile = (root: HTMLElement, key: string) => root.querySelector<HTMLElement>(`[data-snap-grid-tile="${key}"]`)!;

/**
 * What the canvas draws of the page, as a person sees it: its tiles in reading order, each by its key, its box — where
 * it stands and its size, in the page's px — and its width and height as its name says them, and nothing a draft's
 * look adds.
 */
const look = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-snap-grid-rows] [data-snap-grid-tile]")]
    .map((one) => [
        one.getAttribute("data-snap-grid-tile"),
        ...["--snap-grid-x", "--snap-grid-y", "--snap-grid-w", "--snap-grid-h"].map((name) => one.style.getPropertyValue(name)),
        /, (.+) wide, (.+) high$/.exec(one.getAttribute("aria-label") ?? "")?.slice(1).join(" × "),
    ] as const);

/** A tile's look, by its key. */
const lookOf = (root: HTMLElement, key: string) => look(root).find(([held]) => held === key);

/** A tile's width as its name says it: `48%`, `320 px`, `content`, `fill`. */
const widthSaid = (root: HTMLElement, key: string) => /, (.+) wide, /.exec(tile(root, key)?.getAttribute("aria-label") ?? "")?.[1];

/** A width as the canvas names it. */
function widthWords(size: Size): string {
    switch (size.type) {
        case "share": return `${printWhole(BigInt(Math.round(size.value)))}%`;
        case "fixed": return `${printWhole(size.value)} px`;
        case "content": return "content";
        case "fill": return "fill";
    }
}

/** Selects a tile, and presses a key on it: `[` and `]` a grid cell off its width and one more, Delete to remove it. */
async function keyOn(root: HTMLElement, key: string, pressed: string) {
    await act(async () => { fireEvent.click(tile(root, key)); });
    await act(async () => { fireEvent.keyDown(tile(root, key), { key: pressed }); });
    await settle();
}

/**
 * Moves a tile beside another, on its right, as a pointer drags it there: let go over the right of the other's box,
 * clear of the page's edge — the two side by side in a row of their own.
 */
async function moveBeside(root: HTMLElement, key: string, beside: string) {
    const box = tile(root, beside);
    const px = (name: string) => Number.parseFloat(box.style.getPropertyValue(name));
    // The page's own px are the client's: jsdom lays the page at 0, unscaled. Past the page's edge band, nearest the box's right.
    const x = px("--snap-grid-x") + px("--snap-grid-w") - 29;
    const y = px("--snap-grid-y") + px("--snap-grid-h") / 2;
    const page = root.querySelector<HTMLElement>("[data-snap-grid-rows]")!;
    const hadOwn = Object.prototype.hasOwnProperty.call(document, "elementFromPoint");
    const previous = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    try {
        await act(async () => {
            fireEvent.pointerDown(tile(root, key), { clientX: 0, clientY: 0 });
            Object.defineProperty(document, "elementFromPoint", { configurable: true, writable: true, value: () => page });
            fireEvent.pointerMove(document, { clientX: x, clientY: y });
        });
        await act(async () => { fireEvent.pointerUp(document, { clientX: x, clientY: y }); });
    } finally {
        if (hadOwn && previous !== undefined) Object.defineProperty(document, "elementFromPoint", previous);
        else delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    }
    await settle();
}

/**
 * Drops a palette card at the page's foot, as a pointer drags it there (L11): 10 px over the page's bottom edge, inside
 * the band along it — a page that holds a tile draws no end zone.
 */
async function dropCard(root: HTMLElement, name: string) {
    const palette = root.querySelector<HTMLElement>('[data-frame-slot="start"]')!;
    const card = within(palette).getByText(name).closest("[data-clickable]") as HTMLElement;
    const page = root.querySelector<HTMLElement>("[data-snap-grid-rows]")!;
    const px = (property: string) => Number.parseFloat(page.style.getPropertyValue(property));
    // The page's own px are the client's: jsdom lays the page at 0, unscaled.
    const x = px("--snap-grid-w") / 2;
    const y = px("--snap-grid-h") - 10;
    const hadOwn = Object.prototype.hasOwnProperty.call(document, "elementFromPoint");
    const previous = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    try {
        await act(async () => {
            fireEvent.pointerDown(card, { clientX: 0, clientY: 0 });
            Object.defineProperty(document, "elementFromPoint", { configurable: true, writable: true, value: () => page });
            fireEvent.pointerMove(document, { clientX: x, clientY: y });
        });
        await act(async () => { fireEvent.pointerUp(document, { clientX: x, clientY: y }); });
    } finally {
        if (hadOwn && previous !== undefined) Object.defineProperty(document, "elementFromPoint", previous);
        else delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    }
    await settle();
}

/** The page's placements as e3 holds them — its tiles, never the groups they sit in: each by its key, its group and its width. */
async function stored(form: Form) {
    const pages: Pages = await h.read(form.record);
    return pages.get(form.page)?.draft.cells.filter((cell) => cell.content.type !== "group").map((cell) => [cell.key, cell.parent, cell.width] as const) ?? [];
}

/** The page's reads: every request of the record's dataset — the entry read by key, a project's pages, the record whole. */
const readsOf = (form: Form) => (request: { readonly dataset: string | undefined }) => request.dataset === `records.${form.record.name}`;

describe.each([inPlace, joined])("Studio's page builder $name: a Save whose reads come back late (#1608)", (form) => {
    test("a tile moved and resized stays where the draft left it, at its size, while the page is read again after the Save, and once it is", async () => {
        const root = await form.mount();
        const [resized, moved] = form.pair;
        await keyOn(root, resized, "[");
        await moveBeside(root, moved, form.wide);
        // The moved tile stands beside the wide one, at its top.
        expect(lookOf(root, moved)?.[2]).toBe(lookOf(root, form.wide)?.[2]);
        await savedThroughReload({ e3: h.e3, container: root, reads: readsOf(form), look: () => look(root) });
        const cells = await stored(form);
        const of = (key: string) => cells.find(([held]) => textEqual(held, key));
        // Saved in one row: the wide tile's and the moved tile's group one, and a group.
        expect(parentEqual(of(moved)![1], of(form.wide)![1])).toBe(true);
        expect(parentEqual(of(moved)![1], none)).toBe(false);
        // The resize saved: the half it held is a grid cell less.
        expect(sizeEqual(of(resized)![2], variant("share", 50.0))).toBe(false);
    });

    test("a tile added from the palette stays on the canvas, at its size, while the page is read again after the Save, and once it is", async () => {
        const root = await form.mount();
        const before = look(root).length;
        await dropCard(root, "Orders by week");
        expect(look(root)).toHaveLength(before + 1);
        await savedThroughReload({ e3: h.e3, container: root, reads: readsOf(form), look: () => look(root) });
        expect(await stored(form)).toHaveLength(before + 1);
    });

    test("a tile removed stays off the canvas while the page is read again after the Save, and once it is", async () => {
        const root = await form.mount();
        const [, removed] = form.pair;
        await keyOn(root, removed, "Delete");
        expect(tile(root, removed)).toBeNull();
        await savedThroughReload({ e3: h.e3, container: root, reads: readsOf(form), look: () => look(root) });
        expect((await stored(form)).map(([key]) => key)).not.toContain(removed);
    });

    test.each([
        ["a Save never stops the editing: a tile removed while the page is read again after a Save of a tile resized is taken at once — from the canvas's tiles as they stand — stays off as the reads land, and the next Save writes it", editedThroughReload],
        ["the page evaluated again while it is read again after a Save of a tile resized moves no tile and puts none back: a tile removed meanwhile is taken at once, stays off as the page is evaluated again and the reads land, and the next Save writes it", redrawnThroughReload],
    ])("%s", async (_name, through) => {
        const root = await form.mount();
        const [resized] = form.pair;
        await keyOn(root, resized, "[");
        await through({
            e3: h.e3, container: root, reads: readsOf(form), look: () => look(root),
            // The wide tile, which the Save did not hold: its original is the canvas's own tile of it.
            again: [
                () => { fireEvent.click(tile(root, form.wide)); },
                () => { fireEvent.keyDown(tile(root, form.wide), { key: "Delete" }); },
            ],
        });
        const cells = await stored(form);
        expect(cells.map(([key]) => key)).not.toContain(form.wide);
        // The width saved is the width the canvas draws.
        expect(widthWords(cells.find(([key]) => textEqual(key, resized))![2])).toBe(widthSaid(root, resized));
    });

    test.each([
        ["a Save never stops the editing: a tile resized while the page is read again after a Save of a tile added from the palette is taken at once, stays as the reads land, and the next Save writes it", editedThroughReload],
        ["the page evaluated again while it is read again after a Save of a tile added from the palette takes the tile off nowhere: a tile resized meanwhile is taken at once, stays as the page is evaluated again and the reads land, and the next Save writes it", redrawnThroughReload],
    ])("%s", async (_name, through) => {
        const root = await form.mount();
        const before = look(root).length;
        await dropCard(root, "Orders by week");
        await through({
            e3: h.e3, container: root, reads: readsOf(form), look: () => look(root),
            again: [
                () => { fireEvent.click(tile(root, form.wide)); },
                () => { fireEvent.keyDown(tile(root, form.wide), { key: "[" }); },
            ],
        });
        const cells = await stored(form);
        expect(cells).toHaveLength(before + 1);
        // The wide tile a grid cell narrower than the page: the width saved, the width the canvas draws.
        const wide = cells.find(([key]) => textEqual(key, form.wide))![2];
        expect(wide.type === "share" && floatLess(wide.value, 100.0)).toBe(true);
        expect(widthWords(wide)).toBe(widthSaid(root, form.wide));
    });
});
