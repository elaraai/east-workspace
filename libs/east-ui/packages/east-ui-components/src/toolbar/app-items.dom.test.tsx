/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The app's own items in a builder's toolbar (east-workspace#1844): where
 * they stand among the builder's own, how they fold with them, and More,
 * which takes them once the whole ladder leaves the row too wide. jsdom lays
 * nothing out, so the widths are stubbed as the shared toolbar's own tests
 * stub them: the row's box is `row.px`, a form's width its `data-w`, More's
 * button 28px, and the gap between items 10px. The row's ResizeObserver is
 * captured, so a test moves the row's width the way the browser reports it.
 */

import { describe, test, expect, afterEach, beforeAll, afterAll, vi } from "vitest";
import { render, cleanup, act, fireEvent, waitFor, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { faPaperPlane } from "@fortawesome/free-solid-svg-icons";
import { system } from "../theme/index.js";
import { faIcons } from "../testing/icons.js";
import { DEFAULT_RANK, FLOOR_RANK, Toolbar, type ToolbarItem } from "./index.js";
import { APP_MORE_RANK, appToolbarItems, placeAppItems, type AppItemChoice, type AppItemPress, type AppToolbarItem } from "./app-items.js";

afterEach(cleanup);

/** The stubbed layout: the row's box, the gap between items, and More's button. */
const row = { px: 0 };
const GAP = 10;
const MORE_PX = 28;

/** The observers the toolbars created, to deliver a width change through. */
const observers: { cb: ResizeObserverCallback; targets: Set<Element> }[] = [];
class ResizeObserverStub {
    private readonly entry: { cb: ResizeObserverCallback; targets: Set<Element> };
    constructor(cb: ResizeObserverCallback) { this.entry = { cb, targets: new Set() }; observers.push(this.entry); }
    observe(el: Element) { this.entry.targets.add(el); }
    unobserve(el: Element) { this.entry.targets.delete(el); }
    disconnect() { this.entry.targets.clear(); }
}

/** A width in the stubbed layout: the row's, More's, an item's (its form's `data-w`), else 0. */
function widthOf(el: Element): number {
    if (el.hasAttribute("data-toolbar")) return row.px;
    if (!el.hasAttribute("data-toolbar-item")) return 0;
    if (el.querySelector("[data-toolbar-more]") !== null) return MORE_PX;
    return Number((el.firstElementChild as HTMLElement | null)?.dataset["w"] ?? 0);
}

const originalRect = Element.prototype.getBoundingClientRect;
const originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
beforeAll(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
    Element.prototype.getBoundingClientRect = function (this: Element) {
        const width = widthOf(this);
        return { x: 0, y: 0, left: 0, top: 0, width, height: 28, right: width, bottom: 28, toJSON() { return {}; } } as DOMRect;
    };
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
        const style = computed(el, pseudo);
        if (!el.hasAttribute("data-toolbar")) return style;
        return new Proxy(style, { get: (target, prop) => (prop === "columnGap" ? `${GAP}px` : Reflect.get(target, prop)) });
    });
});
afterAll(() => {
    Element.prototype.getBoundingClientRect = originalRect;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
    vi.restoreAllMocks();
});

/** A form of the given width, named for the assertions. */
const form = (name: string, w: number) => <span data-w={w} data-form-name={name}>{name}</span>;

/** A builder's own row: its title, the rail (ranks 1, 7), its status at the row's end (rank 3), the Elara eye and the history. */
const own = (): ToolbarItem[] => [
    { key: "title", forms: [form("title", 60)] },
    { key: "rail", forms: [form("rail-live", 300), form("rail-chip", 120), form("rail-icon", 40)], rank: [1, 7] },
    { key: "status", side: "end", forms: [form("status", 50), null], rank: 3 },
    { key: "optimise", side: "end", forms: [form("eye", 32)] },
    { key: "history", side: "end", forms: [form("history", 220), form("history-buttons", 136)], rank: 100 },
];

/** What a test changes of the app's two items. */
interface AppOver {
    shift?: Partial<AppItemChoice>;
    publish?: Partial<AppItemPress>;
    publishRank?: number;
}

/** The app's two: a choice of shift at the row's start, a button at its end — every pick and press recorded. */
function app(over: AppOver = {}): { items: AppToolbarItem[]; calls: string[] } {
    const calls: string[] = [];
    const shift: AppItemChoice = {
        kind: "choice", label: "Shift", value: "late", disabled: false, onPick: (value) => { calls.push(`pick ${value}`); },
        options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
        ...over.shift,
    };
    const publish: AppItemPress = {
        kind: "press", label: "Publish plan", icon: faPaperPlane, tooltip: "To the floor", disabled: false, onPress: () => { calls.push("press"); },
        ...over.publish,
    };
    return {
        calls,
        items: [
            { key: "shift", side: "start", forms: [form("shift-strip", 160), form("shift-chip", 80)], menu: shift },
            { key: "publish", side: "end", forms: [form("publish-words", 110), form("publish-icon", 28)], rank: over.publishRank, menu: publish },
        ],
    };
}

/** The keys of a row's items, falsy entries as they are. */
const keys = (items: ReadonlyArray<ToolbarItem | false | null | undefined>) => items.map((it) => (typeof it === "object" && it !== null ? it.key : it));

function mount(list: ReadonlyArray<ToolbarItem | false | null | undefined>, px: number) {
    row.px = px;
    return render(<ChakraProvider value={system}><Toolbar items={list} /></ChakraProvider>);
}

/** The builder's row with the app's two in it, at a width. */
const mountWithApp = (px: number, over: AppOver = {}) => {
    const given = app(over);
    return { ...mount(placeAppItems(own(), appToolbarItems(given.items), "title"), px), calls: given.calls };
};

/** The forms on screen, in row order: each form by its name, More as `more`. */
const shown = (container: HTMLElement) => [...container.querySelectorAll("[data-toolbar-item]")].map((el) =>
    (el.querySelector("[data-toolbar-more]") !== null ? "more" : el.firstElementChild?.getAttribute("data-form-name")));

const attr = (container: HTMLElement, name: string) => container.querySelector("[data-toolbar]")!.getAttribute(name);

/** Move the row's width and deliver it the way the browser does. */
function resize(px: number) {
    row.px = px;
    act(() => {
        for (const o of observers) {
            const rowEl = [...o.targets].find((t) => t.hasAttribute("data-toolbar"));
            if (rowEl !== undefined) o.cb([{ target: rowEl } as ResizeObserverEntry], {} as ResizeObserver);
        }
    });
}

/** The row at its widest: 60 + 160 + 300 + 50 + 110 + 32 + 220, and six gaps. */
const WIDEST = 992;
/** The whole ladder applied: 60 + 80 + 40 + 28 + 32 + 136, and five gaps — the status hidden. */
const LADDER_END = 426;

const moreOf = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-toolbar-more]")!;

/** Opens More from its button, once its lines show. */
async function openMore(trigger: HTMLElement) {
    await act(async () => { fireEvent.click(trigger); });
    await waitFor(() => expect(document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]').length).toBeGreaterThan(0));
}

/** More's open menu, a line each as it reads: a choice's name, each of its options (the chosen one filled), the rule between the row's two ends, a button's words; `(off)` after a line that is off. */
function lines(): string[] {
    const menu = document.querySelector('[role="menu"]');
    if (menu === null) return [];
    return [...menu.querySelectorAll('[data-part="item-group-label"], [role="menuitemradio"], [role="separator"], [role="menuitem"]')].map((el) => {
        if (el.getAttribute("role") === "separator") return "—";
        if (el.getAttribute("data-part") === "item-group-label") return `${el.textContent}:`;
        const off = el.hasAttribute("data-disabled") ? " (off)" : "";
        if (el.getAttribute("role") === "menuitemradio") return `${el.getAttribute("aria-checked") === "true" ? "●" : "○"} ${el.textContent}${off}`;
        return `${el.textContent}${off}`;
    });
}

/** A line of More's open menu, by its words. */
const line = (name: string) => {
    const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].find((el) => el.textContent === name);
    if (found === undefined) throw new Error(`More lists no ${name}`);
    return found;
};

/** Chooses a line as a pointer does — pressed on it, then its click. */
async function choose(name: string) {
    const item = line(name);
    await act(async () => { fireEvent.pointerDown(item); });
    await act(async () => { fireEvent.click(item); });
}

/** Chooses a line that is on, and waits for More to close and its menu to go: the next open waits for this close (#1221). */
async function pick(trigger: HTMLElement, name: string) {
    await choose(name);
    await waitFor(() => {
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        expect(document.querySelector('[role="menu"]')).toBeNull();
    });
}

describe("where the app's items stand in a builder's row", () => {
    test("a builder given none keeps its own row: the same list", () => {
        const builder = own();
        expect(placeAppItems(builder, appToolbarItems([]), "title")).toBe(builder);
    });

    test("a start item follows the title and leads the builder's own; an end item follows the builder's own, before the eye and the history; each end in the order given, More the last of the app's", () => {
        const second: AppToolbarItem = { key: "print", side: "end", forms: [form("print", 60)], menu: { kind: "press", label: "Print", disabled: false, onPress: () => {} } };
        const first: AppToolbarItem = { key: "site", side: "start", forms: [form("site", 90)] };
        const { items } = app();
        expect(keys(placeAppItems(own(), appToolbarItems([first, ...items, second]), "title"))).toEqual([
            "title", "app.item.site", "app.item.shift", "rail", "status", "app.item.publish", "app.item.print", "app.more", "optimise", "history",
        ]);
    });

    test("a row with no title is led by them, a row with neither eye nor history ended by them, and what the builder lists as nothing stays where it is", () => {
        const [, rail, status, , history] = own();
        const { items } = app();
        expect(keys(placeAppItems([rail, status], appToolbarItems(items)))).toEqual(["app.item.shift", "rail", "status", "app.item.publish", "app.more"]);
        expect(keys(placeAppItems([false, rail, undefined, history], appToolbarItems(items)))).toEqual([
            "app.item.shift", false, "rail", undefined, "app.item.publish", "app.more", "history",
        ]);
        // A title the row does not hold leads nothing: the app's start items lead the row.
        expect(keys(placeAppItems([rail], appToolbarItems(items), "title"))).toEqual(["app.item.shift", "rail", "app.item.publish", "app.more"]);
    });
});

describe("how the app's items fold", () => {
    test("an item with no rank folds at the default — after every step of the rail and of the builder's own, before the history's — and its last step, into More, is a rung of the floor with More's own", () => {
        const { container } = mountWithApp(WIDEST);
        expect(shown(container)).toEqual(["title", "shift-strip", "rail-live", "status", "publish-words", "eye", "history"]);
        expect(DEFAULT_RANK).toBe(100);
        expect(attr(container, "data-toolbar-ladder")).toBe("rail>1 status>1 rail>2 app.item.shift>1 app.item.publish>1 history>1");
        expect(attr(container, "data-toolbar-floor")).toBe("app.item.shift>2 app.item.publish>2 app.more>1");
        // The rung is past the rail's own and the eye's: the builder gives way first.
        expect(APP_MORE_RANK).toBe(FLOOR_RANK + 2);
    });

    test("an item's own rank places its steps among the builder's", () => {
        const { container } = mountWithApp(WIDEST, { publishRank: 5 });
        expect(attr(container, "data-toolbar-ladder")).toBe("rail>1 status>1 app.item.publish>1 rail>2 app.item.shift>1 history>1");
    });

    test("a narrowing row folds the builder's own first, then the app's in their order, then the history; and only then do the app's leave for More, before the eye and the history — back as the row has room", () => {
        const { container } = mountWithApp(WIDEST);
        // 60 + 160 + 40 + 110 + 32 + 220 and five gaps = 672: the rail at its icon and the status gone, the app's whole.
        resize(672);
        expect(shown(container)).toEqual(["title", "shift-strip", "rail-icon", "publish-words", "eye", "history"]);
        // A pixel less: the choice folds to its chip (592 fits).
        resize(671);
        expect(shown(container)).toEqual(["title", "shift-chip", "rail-icon", "publish-words", "eye", "history"]);
        // Past it: the button to its icon (510 fits), then the history to its buttons (426).
        resize(591);
        expect(shown(container)).toEqual(["title", "shift-chip", "rail-icon", "publish-icon", "eye", "history"]);
        resize(509);
        expect(shown(container)).toEqual(["title", "shift-chip", "rail-icon", "publish-icon", "eye", "history-buttons"]);
        resize(LADDER_END);
        expect(shown(container)).toEqual(["title", "shift-chip", "rail-icon", "publish-icon", "eye", "history-buttons"]);
        expect(container.querySelector("[data-toolbar-more]")).toBeNull();
        // The whole ladder applied and a pixel short: both leave together and More takes them (60 + 40 + 28 + 32 + 136 and four gaps = 336).
        resize(LADDER_END - 1);
        expect(shown(container)).toEqual(["title", "rail-icon", "more", "eye", "history-buttons"]);
        expect(attr(container, "data-toolbar-state")).toBe("title=0/1;app.item.shift=2/3;rail=2/3;status=1/2;app.item.publish=2/3;app.more=1/2;optimise=0/1;history=1/2");
        // Room for the ladder again: they return, and More goes.
        resize(LADDER_END);
        expect(shown(container)).toEqual(["title", "shift-chip", "rail-icon", "publish-icon", "eye", "history-buttons"]);
        resize(WIDEST);
        expect(shown(container)).toEqual(["title", "shift-strip", "rail-live", "status", "publish-words", "eye", "history"]);
    });

    test("a component of the app's is no line of a menu: it keeps its narrowest form in the row, and a row of such items alone has no More", () => {
        const site: AppToolbarItem = { key: "site", side: "start", forms: [form("site-wide", 200), form("site-narrow", 90)] };
        const placed = appToolbarItems([site]);
        expect(keys(placed.end)).toEqual([]);
        expect(placed.start.map((it) => [it.key, it.forms.length, it.rank, it.bundle])).toEqual([["app.item.site", 2, DEFAULT_RANK, undefined]]);
        // Beside items More takes, it stays in the row as they leave: 60 + 90 + 40 + 28 + 32 + 136 and five gaps = 436.
        const { items } = app();
        const { container } = mount(placeAppItems(own(), appToolbarItems([site, ...items]), "title"), 436);
        expect(shown(container)).toEqual(["title", "site-narrow", "rail-icon", "more", "eye", "history-buttons"]);
    });
});

describe("More", () => {
    test("is the ghost icon button, an ellipsis named More; its menu lists the start's items, a rule, then the end's — a choice its name over its options, the chosen one checked, a button a line with its icon and its tooltip", async () => {
        const { container } = mountWithApp(LADDER_END - 1);
        const trigger = moreOf(container);
        expect([trigger.getAttribute("aria-label"), trigger.getAttribute("title"), trigger.textContent, faIcons(trigger, "ellipsis").length]).toEqual(["More", "More", "", 1]);
        await openMore(trigger);
        expect(lines()).toEqual(["Shift:", "○ Early", "● Late", "○ Night", "—", "Publish plan"]);
        const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
        // The options are a group read out by the choice's name.
        expect(within(menu).getByRole("group", { name: "Shift" }).querySelectorAll('[role="menuitemradio"]').length).toBe(3);
        expect([faIcons(line("Early"), "check").length, faIcons(line("Late"), "check").length, faIcons(line("Night"), "check").length]).toEqual([0, 1, 0]);
        expect([faIcons(line("Publish plan"), "paper-plane").length, line("Publish plan").getAttribute("title")]).toEqual([1, "To the floor"]);
    });

    test("choosing a line does what the control does: an option picks it, the chosen one picks nothing, a button's line presses it", async () => {
        const { container, calls } = mountWithApp(LADDER_END - 1);
        const trigger = moreOf(container);
        await openMore(trigger);
        await pick(trigger, "Night");
        expect(calls).toEqual(["pick night"]);
        await openMore(trigger);
        await pick(trigger, "Late");
        expect(calls).toEqual(["pick night"]);
        await openMore(trigger);
        await pick(trigger, "Publish plan");
        expect(calls).toEqual(["pick night", "press"]);
    });

    test("a line that is off says so and does nothing, as its control does", async () => {
        const { container, calls } = mountWithApp(LADDER_END - 1, { shift: { disabled: true }, publish: { disabled: true } });
        const trigger = moreOf(container);
        await openMore(trigger);
        expect(lines()).toEqual(["Shift:", "○ Early (off)", "● Late (off)", "○ Night (off)", "—", "Publish plan (off)"]);
        await choose("Night");
        await choose("Publish plan");
        expect(calls).toEqual([]);
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
    });

    test("an option valued as a button is keyed is the option's line: choosing it picks it, and presses nothing", async () => {
        const { container, calls } = mountWithApp(LADDER_END - 1, {
            shift: { value: "early", options: [{ value: "early", label: "Early" }, { value: "publish", label: "Publishing" }] },
        });
        const trigger = moreOf(container);
        await openMore(trigger);
        expect(lines()).toEqual(["Shift:", "● Early", "○ Publishing", "—", "Publish plan"]);
        await pick(trigger, "Publishing");
        expect(calls).toEqual(["pick publish"]);
    });

    test("one end's items alone list with no rule", async () => {
        const { items } = app();
        const { container } = mount(placeAppItems(own(), appToolbarItems([items[1]!]), "title"), 200);
        await openMore(moreOf(container));
        expect(lines()).toEqual(["Publish plan"]);
    });

    test("open, More keeps the items it holds: with room again they stay in it until it closes", async () => {
        const { container } = mountWithApp(LADDER_END - 1);
        const trigger = moreOf(container);
        await openMore(trigger);
        resize(WIDEST);
        expect(shown(container)).toContain("more");
        expect(shown(container)).not.toContain("shift-strip");
        await act(async () => { fireEvent.keyDown(document.querySelector('[role="menu"]')!, { key: "Escape" }); });
        await waitFor(() => expect(shown(container)).toEqual(["title", "shift-strip", "rail-live", "status", "publish-words", "eye", "history"]));
    });
});

describe("in a phone's row", () => {
    /** An item's phone form, and where it stands, as the frame reads them. */
    const phoneOf = (it: ToolbarItem) => [it.key, it.phone?.form === null ? "nothing" : it.phone?.form === undefined ? "its ladder" : "a form", it.phone?.order];

    test("each item's form is nothing and More stands before the controls the builder places there, the rail's Filters (1) the first of them", () => {
        const placed = appToolbarItems(app().items);
        expect([...placed.start, ...placed.end].map(phoneOf)).toEqual([
            ["app.item.shift", "nothing", undefined], ["app.item.publish", "nothing", undefined], ["app.more", "a form", 0.5],
        ]);
    });

    test("the app's only item, giving a phone form of its own, stands there in More's place", () => {
        const { items } = app();
        const alone: AppToolbarItem = { ...items[1]!, phone: form("publish-phone", 44) };
        expect(appToolbarItems([alone]).end.map(phoneOf)).toEqual([["app.item.publish", "a form", 0.5], ["app.more", "nothing", 0.5]]);
        // Beside another item it is one of More's lines, as every item is.
        const placed = appToolbarItems([items[0]!, alone]);
        expect([...placed.start, ...placed.end].map(phoneOf)).toEqual([
            ["app.item.shift", "nothing", undefined], ["app.item.publish", "nothing", undefined], ["app.more", "a form", 0.5],
        ]);
    });
});
