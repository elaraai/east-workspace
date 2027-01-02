/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * Colour by on a board of its own (`use-color-by.tsx`): the control, its menu
 * in the popover and on a phone, the legend, what is read and when, and the
 * shared check every builder runs, run here over the least a builder writes.
 */

import { memo } from "react";
import { ChakraProvider, Box } from "@chakra-ui/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { none, some, variant } from "@elaraai/east";
import { BuilderFrame, StateRuntime, UIStore, system } from "@elaraai/east-ui-components";
import { resetKept, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { BarLegend } from "../bars/bar-legend.js";
import type { BarLegendData } from "../bars/stages.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, strengthOf, turnOn } from "./color-by.test-utils.js";
import { answers, category, colorSlice, named, range, type ColorSlice, type SourceGiven } from "./color-slice.test-utils.js";
import { ColorWords } from "./describe.js";
import type { ItemColors, ItemLook } from "./look.js";
import { useColorBy, type ColorByOptions, type ColorLegendOptions } from "./use-color-by.js";

interface Row { readonly key: string; readonly kind: string; readonly colors: ItemColors; readonly state?: "unsaved" | undefined }

/** How many times each item was drawn, and the board about them. */
const draws = new Map<string, number>();
let boards = 0;

const Item = memo(function Item({ row, look }: { readonly row: Row; readonly look: ItemLook | undefined }) {
    draws.set(row.key, (draws.get(row.key) ?? 0) + 1);
    const worn = useSlotStyles("itemColor");
    return (
        <Box data-row={row.key} data-state={row.state} title={look?.said} css={look === undefined ? undefined : worn.card} {...look?.props}>
            {look?.swatch !== undefined && <Box as="span" css={worn.swatch} {...look.swatch} />}
            {row.key}
            <ColorWords said={look?.said} />
        </Box>
    );
});

interface BoardProps extends Partial<ColorByOptions>, ColorLegendOptions { readonly rows: readonly Row[] }

/** The least a builder writes: the hook, its item in the toolbar, its legend in the footer, and a look an item. */
function Board({ rows, kinds = [], initialColor = none, readOnly = false, chrome, storageKey = "board", bars, phone, zoomIn }: BoardProps) {
    boards += 1;
    const color = useColorBy({ kinds, initialColor, readOnly, chrome, storageKey });
    const shown = color.barLegend(bars);
    return (
        <BuilderFrame storageKey={storageKey} label="Board" toolbar={[color.item]}
            footer={color.legend({ phone, bars: shown, zoomIn }) ?? (shown === undefined ? null : <BarLegend legend={shown} label="Bars" />)}>
            {rows.map((row) => <Item key={row.key} row={row} look={color.look(row.kind, row.colors, { filled: row.state === "unsaved" })} />)}
        </BuilderFrame>
    );
}
const board = (props: BoardProps) => <ChakraProvider value={system}><Board {...props} /></ChakraProvider>;
const draw = (props: BoardProps) => render(board(props)).container;
const itemOf = (on: HTMLElement, key: string) => on.querySelector<HTMLElement>(`[data-row="${key}"]`)!;
const hueOf = (on: HTMLElement, key: string) => itemOf(on, key).style.getPropertyValue("--item-hue");
const entriesOf = (on: HTMLElement) => colorEntries(on).map((entry) => entry.textContent);
const saidOf = (on: HTMLElement) => colorLegend(on)?.querySelector("[data-color-said]")?.textContent;

/** Moves what the slice answers, and waits for it to be drawn. */
const move = (slice: ColorSlice, next: Parameters<ColorSlice["move"]>[0]) => act(async () => { slice.move(next); });

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
/** What an open popover follows its trigger by, once a test lays the page out. */
class IntersectionObserverStub extends ResizeObserverStub {}

beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    StateRuntime.initializeStore(new UIStore());
    draws.clear();
    boards = 0;
});
afterEach(() => { cleanup(); resetKept(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A board of jobs by customer, whose index the slice reads, by stage, which the app names, and by hours. */
const CUSTOMER = category("customer", { label: "Customer", field: "customer", unset: true });
const STAGE = category("stage", { label: "Stage", values: named("Cut", "Press") });
const HOURS = range("hours", { label: "Hours", field: "hours" });
const JOBS: ColorByOptions["kinds"] = [{ key: "job", colorings: [CUSTOMER, STAGE, HOURS] }];
const ROWS: readonly Row[] = [
    { key: "j1", kind: "job", colors: answers("Awl", "Cut", 1) },
    { key: "j2", kind: "job", colors: answers("Bolt", "Press", 9), state: "unsaved" },
    { key: "j3", kind: "job", colors: answers(null, "Cut", 5) },
];
const JOB: SourceGiven = { values: { customer: ["Awl", "Bolt"] }, ends: { hours: { min: 0, max: 10 } } };

test("the shared check holds a board that only says which element is its item", () => checkColorBy({
    draw: (listed) => draw({ rows: listed ? ROWS : ROWS.map((row) => ({ ...row, colors: [] })), kinds: listed ? JOBS : [{ key: "job", colorings: [] }], chrome: colorSlice({ job: JOB }).chrome }),
    colorings: [
        { key: "customer", legend: ["Awl", "Bolt", "Unset"], items: [
            { name: "a job", at: (on) => itemOf(on, "j1"), entry: "Awl" }, { name: "an unsaved job", at: (on) => itemOf(on, "j2"), entry: "Bolt", filled: true },
            { name: "a job with no customer", at: (on) => itemOf(on, "j3"), entry: "Unset" },
        ] },
        { key: "hours", legend: ["< 2", "2–4", "4–6", "6–8", "≥ 8"], items: [
            { name: "a job", at: (on) => itemOf(on, "j1"), entry: "< 2" }, { name: "an unsaved job", at: (on) => itemOf(on, "j2"), entry: "≥ 8", filled: true },
        ] },
    ],
}));

describe("the control", () => {
    test("is led by the key of what is on, and named by it in words", () => {
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("stage"), chrome: colorSlice({ job: JOB }).chrome });
        const control = colorControl(on)!;
        expect([control.textContent, control.getAttribute("aria-label"), control.title]).toEqual(["Stage", "Colour by: Stage", "Colour by Stage"]);
        expect(control.firstElementChild!.hasAttribute("data-color-key")).toBe(true);
        expect([...control.querySelectorAll("svg")].map((icon) => icon.getAttribute("data-icon"))).toEqual(["caret-down"]);
        expect(control.querySelectorAll("[data-color-key] > *")).toHaveLength(2);
    });
    test("with nothing on, says what it is, its key three grey swatches", () => {
        const control = colorControl(draw({ rows: ROWS, kinds: JOBS, chrome: colorSlice({ job: JOB }).chrome }))!;
        expect([control.textContent, control.getAttribute("aria-label")]).toEqual(["Colour by", "Colour by: none"]);
        const key = control.querySelector("[data-color-key]")!;
        expect([key.hasAttribute("data-off"), key.children.length]).toEqual([true, 3]);
    });
    test("for a range, its key is its five steps", () => {
        const key = colorControl(draw({ rows: ROWS, kinds: JOBS, initialColor: some("hours"), chrome: colorSlice({ job: JOB }).chrome }))!.querySelector("[data-color-key]")!;
        expect([key.hasAttribute("data-steps"), key.children.length]).toEqual([true, 5]);
    });
});

/** Lays every board's frame out at a phone's width. */
function asPhone(): void {
    const rect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return this.hasAttribute("data-builder-frame") ? { x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 700, width: 390, height: 700, toJSON() {} } as DOMRect : rect.call(this);
    });
}

/** Opens the menu on a board. */
async function openMenu(on: HTMLElement): Promise<HTMLElement> {
    fireEvent.click(colorControl(on)!);
    return waitFor(() => screen.getByRole("dialog", { name: "Colour by" }));
}
const radios = (menu: HTMLElement) => within(menu).getAllByRole("radio").map((one) => [one.textContent, one.getAttribute("aria-checked")]);
const reset = (menu: HTMLElement) => within(menu).getByRole("button", { name: "Reset colours" }) as HTMLButtonElement;
const values = (menu: HTMLElement) => [...menu.querySelectorAll("[data-color-value]")].map((one) => one.textContent);

describe("the menu", () => {
    test("offers None, then the app's colourings in order, each with its key; a pick applies at once", async () => {
        const slice = colorSlice({ job: JOB });
        const on = draw({ rows: ROWS, kinds: JOBS, chrome: slice.chrome });
        const menu = await openMenu(on);
        expect(radios(menu)).toEqual([["None", "true"], ["Customer", "false"], ["Stage", "false"], ["Hours", "false"]]);
        expect(within(menu).getAllByRole("radio").map((one) => one.querySelectorAll("[data-color-key] > *").length)).toEqual([0, 3, 2, 5]);
        expect(slice.asked).toEqual([]);
        fireEvent.click(within(menu).getByRole("radio", { name: "Customer" }));
        expect([radios(menu)[1], values(menu), hueOf(on, "j1")]).toEqual([["Customer", "true"], ["Awl", "Bolt"], expect.stringContaining("purple")]);
        expect(new Set(slice.asked)).toEqual(new Set(["job.firstValues(customer, 7)"]));
    });
    test.each([["stage", "Stage"], [undefined, "None"]])("opens with the keyboard on the choice that is on: %s", async (initial, name) => {
        const menu = await openMenu(draw({ rows: ROWS, kinds: JOBS, initialColor: initial === undefined ? none : some(initial), chrome: colorSlice({ job: JOB }).chrome }));
        await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("radio", { name })));
    });
    test("and brings that choice into a list that scrolls, the page staying where it is", async () => {
        // A popover's body over a list of 140px, its last choice under the body's foot; 100px high as the choice has the
        // focus, then the 80 its window leaves it; and a page scrolled down.
        const scrolled = () => [...document.querySelectorAll('[role="dialog"] *')].find(isBody)?.scrollTop ?? 0;
        const high = () => (scrolled() > 0 ? 80 : 100);
        const isBody = (el: Element) => el.closest('[role="dialog"]') !== null && el.parentElement?.getAttribute("role") === "dialog" && el.querySelector('[role="radiogroup"]') !== null;
        vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return isBody(this) ? high() : 0; });
        vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) { return isBody(this) ? 140 : 0; });
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            const [top, height] = isBody(this) ? [0, high()] : this.getAttribute("data-color-choice") === "hours" ? [110 - scrolled(), 30] : [0, 30];
            return { x: 0, y: top, top, left: 0, right: 1200, bottom: top + height, width: 1200, height, toJSON() {} } as DOMRect;
        });
        const asked: Element[] = [];
        // jsdom has none of its own: a browser's scrolls the page too, which opens the popover at the page's top.
        Element.prototype.scrollIntoView = function (this: Element) { asked.push(this); };
        document.documentElement.scrollTop = 500;
        try {
            const menu = await openMenu(draw({ rows: ROWS, kinds: JOBS, initialColor: some("hours"), chrome: colorSlice({ job: JOB }).chrome }));
            await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("radio", { name: "Hours" })));
            const body = [...menu.querySelectorAll("*")].find(isBody)!;
            await waitFor(() => expect(body.scrollTop).toBe(60));
            expect([document.documentElement.scrollTop, asked]).toEqual([500, []]);
        } finally { Reflect.deleteProperty(Element.prototype, "scrollIntoView"); document.documentElement.scrollTop = 0; }
    });
    test("its list is one tab stop, and the arrows move the choice", async () => {
        const menu = await openMenu(draw({ rows: ROWS, kinds: JOBS, initialColor: some("stage"), chrome: colorSlice({ job: JOB }).chrome }));
        const stage = within(menu).getByRole("radio", { name: "Stage" });
        expect(within(menu).getAllByRole("radio").map((one) => one.tabIndex)).toEqual([-1, -1, 0, -1]);
        stage.focus();
        fireEvent.keyDown(stage, { key: "ArrowDown" });
        expect(radios(menu)[3]).toEqual(["Hours", "true"]);
    });
    test("a value's swatch opens the six colours and Others under it, and the one picked shows at once", async () => {
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("stage"), chrome: colorSlice({ job: JOB }).chrome });
        const menu = await openMenu(on);
        expect(reset(menu).disabled).toBe(true);
        fireEvent.click(within(menu).getByRole("button", { name: "Colour of Cut" }));
        const picks = within(menu).getByRole("group", { name: "Colour of Cut" });
        expect(within(picks).getAllByRole("button").map((one) => [one.getAttribute("aria-label"), one.getAttribute("aria-pressed")])).toEqual([
            ["Purple", "true"], ["Orange", "false"], ["Teal", "false"], ["Yellow", "false"], ["Pink", "false"], ["Blue", "false"], ["Others", "false"],
        ]);
        fireEvent.click(within(picks).getByRole("button", { name: "Pink" }));
        expect([hueOf(on, "j1"), hueOf(on, "j2")]).toEqual([expect.stringContaining("pink"), expect.stringContaining("purple")]);
        expect([within(menu).queryByRole("group", { name: "Colour of Cut" }), reset(menu).disabled]).toEqual([null, false]);
        fireEvent.click(reset(menu));
        expect([hueOf(on, "j1"), reset(menu).disabled]).toEqual([expect.stringContaining("purple"), true]);
    });
    // Where the keyboard is, in words: the page's body is nowhere.
    const focused = () => (document.activeElement === document.body ? "nowhere" : document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
    test.each(["Escape", "Done"])("closed by %s, the focus is the control's, though its words no longer fit and it is drawn shorter", async (how) => {
        // A row with room for the control while it says "Colour by", and not for "Stage of work".
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            const wide = this.hasAttribute("data-toolbar-item") ? 10 * (this.textContent ?? "").length : this.hasAttribute("data-toolbar") ? 100 : 800;
            return { x: 0, y: 0, top: 0, left: 0, right: wide, bottom: 28, width: wide, height: 28, toJSON() {} } as DOMRect;
        });
        const kinds = [{ key: "job", colorings: [CUSTOMER, category("stage", { label: "Stage of work", values: named("Cut", "Press") })] }];
        const on = draw({ rows: ROWS, kinds, chrome: colorSlice({ job: JOB }).chrome });
        colorControl(on)!.focus();
        const menu = await openMenu(on);
        const none = within(menu).getByRole("radio", { name: "None" });
        none.focus();
        fireEvent.keyDown(none, { key: "ArrowDown" });
        fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
        if (how === "Escape") fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        else { const done = within(menu).getByRole("button", { name: "Done" }); done.focus(); fireEvent.click(done); }
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Colour by" })).toBeNull());
        await waitFor(() => expect(colorControl(on)!.getAttribute("data-form")).toBe("key"));
        await waitFor(() => expect(focused()).toBe("Colour by: Stage of work"));
        expect(document.activeElement).toBe(colorControl(on));
    });
    test.each([false, true])("a colour picked for a value, the focus is that value's button again; on a phone: %s", async (phone) => {
        if (phone) asPhone();
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("stage"), chrome: colorSlice({ job: JOB }).chrome, phone });
        const menu = await openMenu(on);
        const opener = within(menu).getByRole("button", { name: phone ? "Press" : "Colour of Press" });
        opener.focus();
        fireEvent.click(opener);
        const pink = within(menu).getByRole("button", { name: "Pink" });
        pink.focus();
        fireEvent.click(pink);
        expect([focused(), document.activeElement === opener, opener.getAttribute("aria-expanded"), hueOf(on, "j2")]).toEqual([phone ? "Press" : "Colour of Press", true, "false", expect.stringContaining("pink")]);
    });
    test("Reset pressed, the focus is the choice that is then on: the app's own", async () => {
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("stage"), chrome: colorSlice({ job: JOB }).chrome });
        const menu = await openMenu(on);
        fireEvent.click(within(menu).getByRole("radio", { name: "Hours" }));
        reset(menu).focus();
        fireEvent.click(reset(menu));
        expect([reset(menu).disabled, document.activeElement]).toEqual([true, within(menu).getByRole("radio", { name: "Stage" })]);
    });
    test("a range's ends are typed in place, and one that is not taken says why and goes back", async () => {
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("hours"), chrome: colorSlice({ job: JOB }).chrome });
        const menu = await openMenu(on);
        const from = within(menu).getByLabelText("From") as HTMLInputElement, to = within(menu).getByLabelText("To") as HTMLInputElement;
        expect([from.value, to.value]).toEqual(["0", "10"]);
        const type = (field: HTMLInputElement, typed: string) => fireEvent.change(field, { target: { value: typed } });
        type(to, "5"); fireEvent.keyDown(to, { key: "Enter" });
        expect([entriesOf(on), to.value]).toEqual([["< 1", "1–2", "2–3", "3–4", "≥ 4"], "5"]);
        for (const [typed, why] of [["8", "From is less than To"], ["five", "Not a number"], ["", "Not a number"]] as const) {
            type(from, typed); fireEvent.keyDown(from, { key: "Enter" });
            expect([within(menu).getByRole("alert").textContent, from.getAttribute("aria-invalid"), from.value]).toEqual([why, "true", typed]);
            fireEvent.blur(from);
            expect([within(menu).queryByRole("alert"), from.getAttribute("aria-invalid"), from.value]).toEqual([null, null, "0"]);
        }
        type(from, "1,000"); fireEvent.keyDown(from, { key: "Escape" });
        expect([from.value, screen.queryByRole("dialog", { name: "Colour by" })]).toEqual(["0", menu]);
        type(from, "2.5"); fireEvent.blur(from);
        expect([from.value, entriesOf(on)[0]]).toEqual(["2.5", "< 3"]);
        fireEvent.click(reset(menu));
        expect([from.value, to.value]).toEqual(["0", "10"]);
    });
    test("a range whose numbers are all on one side of its middle runs as far either way: the legend, the control's key, the menu and an end typed", async () => {
        const spare = range("spare", { label: "Spare", field: "spare", middle: 0 });
        const rows = [1, 5, 9].map((n): Row => ({ key: `n${n}`, kind: "job", colors: answers(n) }));
        const on = draw({ rows, kinds: [{ key: "job", colorings: [spare] }], initialColor: some("spare"), chrome: colorSlice({ job: { ends: { spare: { min: 1, max: 9 } } } }).chrome });
        const fill = (key: string) => itemOf(on, key).style.getPropertyValue("--item-fill");
        expect([entriesOf(on), new Set(["n1", "n5", "n9"].map(fill)).size]).toEqual([["< -5.4", "-5.4 to -1.8", "-1.8 to 1.8", "1.8 to 5.4", "≥ 5.4"], 3]);
        const key = [...colorControl(on)!.querySelectorAll<HTMLElement>("[data-color-key] > *")].map((one) => one.style.getPropertyValue("--key-color"));
        const menu = await openMenu(on), from = within(menu).getByLabelText("From") as HTMLInputElement, to = within(menu).getByLabelText("To") as HTMLInputElement;
        expect([key.length, new Set(key).size, [...menu.querySelectorAll<HTMLElement>('[data-color-section] [aria-hidden="true"] > span')].map((one) => one.style.getPropertyValue("--key-color"))]).toEqual([5, 5, key]);
        expect([from.value, to.value]).toEqual(["1", "9"]);
        // Each end typed is held to the middle by itself: To may be changed though From, the record's own, is past it.
        const type = (field: HTMLInputElement, typed: string) => { fireEvent.change(field, { target: { value: typed } }); fireEvent.keyDown(field, { key: "Enter" }); };
        type(to, "5");
        expect([within(menu).queryByRole("alert"), entriesOf(on)[4]]).toEqual([null, "≥ 3"]);
        type(from, "2");
        expect(within(menu).getByRole("alert").textContent).toBe("The steps run around 0: From is at most that, and To at least");
    });
    test("an end past the middle the steps run around is not taken", async () => {
        const spare = range("spare", { min: -4, max: 4, middle: 0 });
        const menu = await openMenu(draw({ rows: [], kinds: [{ key: "job", colorings: [spare] }], initialColor: some("spare") }));
        const from = within(menu).getByLabelText("From") as HTMLInputElement;
        fireEvent.change(from, { target: { value: "1" } }); fireEvent.keyDown(from, { key: "Enter" });
        expect(within(menu).getByRole("alert").textContent).toBe("The steps run around 0: From is at most that, and To at least");
    });
});

describe("colours that are the app's alone", () => {
    const locked = (props: Partial<BoardProps> = {}) => draw({ rows: ROWS, kinds: JOBS, initialColor: some("stage"), readOnly: true, chrome: colorSlice({ job: JOB }).chrome, ...props });
    test("the menu lists what to colour by, a pick applying at once, and has nothing under it: no value, no end, no Reset and no foot", async () => {
        const on = locked(), menu = await openMenu(on);
        for (const [name, key] of [["Customer", "customer"], ["Hours", "hours"], ["Stage", "stage"]] as const) {
            fireEvent.click(within(menu).getByRole("radio", { name }));
            expect([colorControl(on)!.getAttribute("aria-label"), colorLegend(on)!.textContent!.startsWith(name), menu.querySelector("[data-color-section]"), menu.querySelector("input")], key).toEqual([`Colour by: ${name}`, true, null, null]);
        }
        expect(within(menu).queryAllByRole("button").map((one) => one.getAttribute("aria-label") ?? one.textContent)).toEqual(["Close"]);
        await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("radio", { name: "Stage" })));
    });
    test("on a phone its view says each value and each step as the strip would, none of them a button, and ends with Done alone", async () => {
        asPhone();
        const menu = await openMenu(locked({ phone: true }));
        expect([values(menu), menu.querySelector("[data-color-section] button"), within(menu).queryByRole("button", { name: "Reset colours" })]).toEqual([["Cut", "Press"], null, null]);
        fireEvent.click(within(menu).getByRole("radio", { name: /Hours/ }));
        expect([[...menu.querySelectorAll("[data-color-step]")].map((one) => one.textContent), menu.querySelector("input")]).toEqual([["< 2", "2–4", "4–6", "6–8", "≥ 8"], null]);
        expect(within(menu).getByRole("button", { name: "Done" })).toBeTruthy();
    });
    test("a colour and an end a person changed before are not used, and are theirs again once the app lets them: what they colour by is kept throughout", async () => {
        const chrome = colorSlice({ job: JOB }).chrome;
        const props: BoardProps = { rows: ROWS, kinds: JOBS, initialColor: some("stage"), chrome };
        const { container: on, rerender } = render(board(props));
        const menu = await openMenu(on);
        fireEvent.click(within(menu).getByRole("button", { name: "Colour of Cut" }));
        fireEvent.click(within(menu).getByRole("button", { name: "Pink" }));
        fireEvent.click(within(menu).getByRole("radio", { name: "Hours" }));
        const to = within(menu).getByLabelText("To");
        fireEvent.change(to, { target: { value: "5" } }); fireEvent.keyDown(to, { key: "Enter" });
        expect(entriesOf(on)[4]).toBe("≥ 4");
        rerender(board({ ...props, readOnly: true }));
        expect([colorControl(on)!.getAttribute("aria-label"), entriesOf(on)[4]]).toEqual(["Colour by: Hours", "≥ 8"]);
        fireEvent.click(within(menu).getByRole("radio", { name: "Stage" }));
        expect(hueOf(on, "j1")).toContain("purple");
        rerender(board(props));
        expect([colorControl(on)!.getAttribute("aria-label"), hueOf(on, "j1")]).toEqual(["Colour by: Stage", expect.stringContaining("pink")]);
    });
});

describe("the legend", () => {
    const customers = (slice: ColorSlice, props: Partial<BoardProps> = {}) => draw({ rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome, ...props });
    test("stands with its caption alone until the values are known, the items drawn plain", async () => {
        const slice = colorSlice({ job: JOB }, { state: "pending" });
        const on = customers(slice);
        expect([colorLegend(on)!.textContent, colorLegend(on)!.getAttribute("aria-label"), itemOf(on, "j1").getAttribute("data-item-color"), itemOf(on, "j1").title]).toEqual(["Customer", "Coloured by Customer", "unset", ""]);
        await move(slice, { state: "landed" });
        expect([entriesOf(on), itemOf(on, "j1").title, itemOf(on, "j3").title]).toEqual([["Awl", "Bolt", "Unset"], "Customer · Awl", "Customer · Unset"]);
    });
    test("keeps the last answer while the next is read, and through a read that fails", async () => {
        const slice = colorSlice({ job: JOB });
        const on = customers(slice);
        await move(slice, { state: "pending" });
        expect([entriesOf(on), hueOf(on, "j1")]).toEqual([["Awl", "Bolt", "Unset"], expect.stringContaining("purple")]);
        await move(slice, { state: "failed" });
        expect([entriesOf(on), saidOf(on)]).toEqual([["Awl", "Bolt", "Unset"], "Could not read the colours"]);
        await move(slice, { state: "landed", sources: { job: { values: { customer: ["Adze", "Awl"] } } } });
        expect([entriesOf(on), saidOf(on), hueOf(on, "j1")]).toEqual([["Adze", "Awl", "Others", "Unset"], undefined, expect.stringContaining("orange")]);
    });
    // Either read, a field's values or its ends, over the source the kind's rows come through.
    describe.each([
        { by: "customer", call: "job.firstValues(customer, 7)", entries: ["Awl", "Bolt", "Unset"], said: "Customer · Awl" },
        { by: "hours", call: "job.ends(hours)", entries: ["< 2", "2–4", "4–6", "6–8", "≥ 8"], said: "Hours · 1" },
    ])("by $by, which the slice is asked for", ({ by, call, entries, said }) => {
        const label = said.split(" ")[0]!;
        const asked = (slice: ColorSlice) => customers(slice, { initialColor: some(by) });
        test("still being read: the caption alone, no item coloured, and neither failed nor empty", () => {
            const slice = colorSlice({ job: JOB }, { state: "pending" });
            const on = asked(slice);
            expect([colorLegend(on)!.textContent, itemOf(on, "j1").getAttribute("data-item-color"), slice.asked.every((one) => one === call), slice.asked.length > 0]).toEqual([label, "unset", true, true]);
        });
        test("failed, then retried: says so with Retry, whatever it failed by, and is coloured once the next read lands", async () => {
            const slice = colorSlice({ job: JOB }, { state: "failed" });
            const on = asked(slice);
            expect([colorLegend(on)!.textContent, itemOf(on, "j1").hasAttribute("data-item-color")]).toEqual([`${label}Could not read the coloursRetry`, false]);
            fireEvent.click(within(colorLegend(on)!).getByRole("button", { name: "Retry" }));
            expect(slice.retried).toEqual(["job"]);
            await waitFor(() => expect([entriesOf(on), saidOf(on), itemOf(on, "j1").title]).toEqual([entries, undefined, said]));
        });
        test("nothing held: No values, and no item coloured", () => {
            const on = customers(colorSlice({ job: { values: {}, ends: {} } }), { initialColor: some(by), rows: ROWS.slice(2).map((row) => ({ ...row, colors: answers(null, "Cut", null) })) });
            expect([colorLegend(on)!.textContent, itemOf(on, "j3").getAttribute("data-item-color")]).toEqual([`${label}No values`, "unset"]);
        });
    });
    test("seven values: the first six have a colour each, and the legend names Others though no item drawn is one", () => {
        const first = ["Awl", "Bolt", "Chuck", "Easel", "File", "Gauge"];
        const legendOver = (values: readonly string[]) => { cleanup(); return entriesOf(customers(colorSlice({ job: { values: { customer: values } } }))); };
        expect(legendOver(first)).toEqual([...first, "Unset"]);
        expect(legendOver([...first, "Hammer"])).toEqual([...first, "Others", "Unset"]);
        // Only whether there is a seventh is asked: an eighth is never read.
        expect(legendOver([...first, "Hammer", "Ivy"])).toEqual([...first, "Others", "Unset"]);
    });
    test("says No values where no row holds one, and names Others where an item drawn is one", async () => {
        const nothing = { job: { values: {}, ends: {} } };
        const rows = ROWS.slice(2);
        expect(saidOf(customers(colorSlice(nothing), { rows }))).toBe("No values");
        cleanup();
        expect(saidOf(customers(colorSlice(nothing), { rows, initialColor: some("hours") }))).toBe("No values");
        cleanup();
        const on = customers(colorSlice(nothing));
        await waitFor(() => expect([entriesOf(on), saidOf(on)]).toEqual([["Others", "Unset"], undefined]));
    });
    test("names Others while an item drawn is one, and no longer: its edit undone, its row filtered out, one of two gone — no item drawn again for it", async () => {
        const slice = colorSlice({ job: JOB });
        const row = (key: string, customer: string): Row => ({ key, kind: "job", colors: answers(customer, "Cut", 1) });
        const props = (...more: readonly Row[]) => ({ rows: [...ROWS, ...more], kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome });
        const { container: on, rerender } = render(board(props(row("j4", "Awl"))));
        const redrawn = (...more: readonly Row[]) => act(async () => { rerender(board(props(...more))); });
        const WITH = ["Awl", "Bolt", "Others", "Unset"], WITHOUT = ["Awl", "Bolt", "Unset"];
        expect(entriesOf(on)).toEqual(WITHOUT);
        const seen: (string | null)[][] = [];
        for (const more of [[row("j4", "Zelkova")], [row("j4", "Awl")], [row("j4", "Awl"), row("j5", "Yew")], [row("j4", "Zelkova"), row("j5", "Yew")], [row("j4", "Zelkova")], []]) {
            await redrawn(...more);
            seen.push(entriesOf(on));
        }
        expect(seen).toEqual([WITH, WITHOUT, WITH, WITH, WITH, WITHOUT]);
        expect(["j1", "j2", "j3"].map((key) => draws.get(key))).toEqual([1, 1, 1]);
    });
    test("looks over the page for one no more than it must: not as the board is drawn again with one standing, nor with none", async () => {
        const slice = colorSlice({ job: JOB });
        const other: Row = { key: "j4", kind: "job", colors: answers("Zelkova", "Cut", 1) };
        const props = (rows: readonly Row[]) => ({ rows, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome });
        const { container: on, rerender } = render(board(props([...ROWS, other])));
        await waitFor(() => expect(entriesOf(on)).toContain("Others"));
        const frame = on.querySelector<HTMLElement>("[data-builder-frame]")!, looked = vi.spyOn(frame, "querySelector");
        const rows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ key: `n${i}`, kind: "job", colors: answers("Awl", "Cut", 1) }));
        await act(async () => { rerender(board(props([...ROWS, other, ...rows(4)]))); });
        expect([looked.mock.calls.length, entriesOf(on).includes("Others")]).toEqual([0, true]);
        await act(async () => { rerender(board(props([...ROWS, ...rows(4)]))); });
        expect([looked.mock.calls.length, entriesOf(on).includes("Others")]).toEqual([1, false]);
        await act(async () => { rerender(board(props([...ROWS, ...rows(8)]))); });
        expect(looked.mock.calls.length).toBe(1);
    });
    test("does not name Others for a seventh value that has a colour of its own; an eighth drawn is one", async () => {
        const first = ["Awl", "Bolt", "Chuck", "Easel", "File", "Gauge"];
        const kinds = [{ key: "job", colorings: [category("customer", { label: "Customer", field: "customer", unset: true, colors: { Hammer: "danger" } })] }];
        const over = (rows: readonly Row[]) => customers(colorSlice({ job: { values: { customer: [...first, "Hammer", "Ivy"] } } }), { kinds, rows });
        expect(entriesOf(over(ROWS))).toEqual([...first, "Hammer", "Unset"]);
        cleanup();
        const on = over([...ROWS, { key: "j4", kind: "job", colors: answers("Ivy") }]);
        await waitFor(() => expect(entriesOf(on)).toEqual([...first, "Hammer", "Others", "Unset"]));
    });
    test("read whole by the app: a colour picked stands as a seventh value arrives before it, and goes once the record holds the value no more", async () => {
        const first = ["Awl", "Bolt", "Chuck", "Easel", "File", "Gauge"];
        const rows: readonly Row[] = [...ROWS, { key: "gauge", kind: "job", colors: answers("Gauge") }];
        const { chrome } = colorSlice({ job: {} });
        // The app's wire: the first six its rows hold, and whether they hold more.
        const props = (values: readonly string[], more: boolean) =>
            ({ rows, kinds: [{ key: "job", colorings: [category("customer", { label: "Customer", values: named(...values), more })] }], initialColor: some("customer"), chrome });
        const { container: on, rerender } = render(board(props(first, false)));
        const menu = await openMenu(on);
        fireEvent.click(within(menu).getByRole("button", { name: "Colour of Gauge" }));
        fireEvent.click(within(menu).getByRole("button", { name: "Pink" }));
        expect([hueOf(on, "gauge"), entriesOf(on)]).toEqual([expect.stringContaining("pink"), first]);
        await act(async () => { rerender(board(props(["Adze", ...first.slice(0, 5)], true))); });
        // The colour is Gauge's still, so five are left for the six the app sends: the last of them is one of Others.
        expect([hueOf(on, "gauge"), entriesOf(on)]).toEqual([expect.stringContaining("pink"), ["Adze", "Awl", "Bolt", "Chuck", "Easel", "Gauge", "Others"]]);
        await act(async () => { rerender(board(props(["Adze", ...first.slice(0, 5)], false))); });
        expect([hueOf(on, "gauge").includes("pink"), entriesOf(on).includes("Gauge")]).toEqual([false, false]);
    });
    test("lights an entry on the frame alone: no item is drawn again", () => {
        const on = customers(colorSlice({ job: JOB }));
        const before = new Map(draws);
        fireEvent.pointerEnter(colorEntries(on)[0]!);
        expect([strengthOf(itemOf(on, "j1")), strengthOf(itemOf(on, "j2")), draws]).toEqual(["1", "0.22", before]);
        fireEvent.pointerLeave(colorEntries(on)[0]!);
        expect(on.querySelector("[data-color-lit]")).toBeNull();
    });
    test("lets a held entry go as another colouring is turned on, and as the legend has it no more", async () => {
        const slice = colorSlice({ job: JOB });
        const on = customers(slice);
        fireEvent.click(colorEntries(on)[1]!);
        expect(on.querySelector("[data-color-lit]")).not.toBeNull();
        await move(slice, { sources: { job: { values: { customer: ["Awl"] } } } });
        expect([on.querySelector("[data-color-lit]"), on.querySelector("[data-color-entry][data-dim]")]).toEqual([null, null]);
        fireEvent.click(colorEntries(on)[0]!);
        await turnOn(on, "stage");
        expect(on.querySelector("[data-color-lit]")).toBeNull();
    });
    test("lets a held entry go as the strip goes, on a phone, and as no item is drawn one by one: it is not held once they are back", async () => {
        const slice = colorSlice({ job: JOB });
        const props: BoardProps = { rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome };
        const { container: on, rerender } = render(board(props));
        const density = { title: "Racks a cell — zoom in for customer", entries: [{ key: "1", words: "1–14", token: "heat.1" }] };
        for (const [gone, without] of [["a phone", { phone: true }], ["the density", { zoomIn: density }], ["zoom in", { zoomIn: true }]] as const) {
            fireEvent.click(colorEntries(on)[1]!);
            expect([strengthOf(itemOf(on, "j1")), colorEntries(on)[1]!.getAttribute("aria-pressed")], gone).toEqual(["0.22", "true"]);
            await act(async () => { rerender(board({ ...props, ...without })); });
            expect(on.querySelector("[data-color-lit]"), gone).toBeNull();
            await act(async () => { rerender(board(props)); });
            expect([on.querySelector("[data-color-lit]"), colorEntries(on).map((entry) => entry.getAttribute("aria-pressed"))], `${gone}, and back`).toEqual([null, ["false", "false", "false"]]);
        }
    });
    test("says to zoom in where no item is drawn one by one, or what it is given", () => {
        const slice = colorSlice({ job: JOB });
        const far = customers(slice, { zoomIn: true });
        expect([colorLegend(far)!.textContent, entriesOf(far)]).toEqual(["CustomerZoom in for the colours", []]);
        cleanup();
        const density = customers(slice, { zoomIn: { title: "Racks a cell — zoom in for owner", entries: [{ key: "1", words: "1–14", token: "heat.1" }] } });
        expect([colorLegend(density)!.textContent, within(colorLegend(density)!).queryAllByRole("button")]).toEqual(["Racks a cell — zoom in for owner1–14", []]);
    });
    test("shares the stacked bars' strip, first, each part dimming its own; the bars' in one hue while it is on", async () => {
        const bars: BarLegendData = { title: "Aisle", stages: [{ key: "a", label: "A", color: "accent.pink" }, { key: "b", label: "B", color: "accent.teal" }] };
        const on = customers(colorSlice({ job: JOB }), { bars });
        expect(colorLegend(on)!.textContent).toBe("CustomerAwlBoltUnsetAisleAB");
        const stage = (key: string) => on.querySelector<HTMLElement>(`[data-plan-bar-stage="${key}"]`)!;
        const hue = (key: string) => (stage(key).firstElementChild as HTMLElement).style.getPropertyValue("--bar-swatch-bg");
        expect([hue("a"), hue("b")]).toEqual([expect.stringContaining("heat"), expect.stringContaining("heat")]);
        fireEvent.pointerEnter(colorEntries(on)[0]!);
        expect([stage("a").hasAttribute("data-dim"), colorEntries(on)[1]!.hasAttribute("data-dim")]).toEqual([false, true]);
        await turnOn(on, undefined);
        expect([on.querySelector("[data-plan-bar-legend]")!.textContent, hue("a")]).toEqual(["AisleAB", expect.stringContaining("pink")]);
    });
    test("the bars step down to one hue with the items, as the values land: chosen from None not before, nor where the read fails", async () => {
        const bars: BarLegendData = { title: "Aisle", stages: [{ key: "a", label: "A", color: "accent.pink" }, { key: "b", label: "B", color: "accent.teal" }] };
        const slice = colorSlice({ job: JOB });
        const on = draw({ rows: ROWS, kinds: JOBS, chrome: slice.chrome, bars });
        const hue = () => (on.querySelector('[data-plan-bar-stage="a"]')!.firstElementChild as HTMLElement).style.getPropertyValue("--bar-swatch-bg");
        await move(slice, { state: "pending" });
        await turnOn(on, "customer");
        // The strip stands, its caption first, and what is drawn is as with None.
        expect([colorLegend(on)!.textContent, hue(), itemOf(on, "j1").hasAttribute("data-item-color")]).toEqual(["CustomerAisleAB", expect.stringContaining("pink"), false]);
        await move(slice, { state: "failed" });
        expect([hue(), itemOf(on, "j1").hasAttribute("data-item-color")]).toEqual([expect.stringContaining("pink"), false]);
        await move(slice, { state: "landed" });
        expect([hue(), itemOf(on, "j1").getAttribute("data-item-color")]).toEqual([expect.stringContaining("heat"), "value"]);
        cleanup();
        // Opened with it on, both wait plain.
        const opened = draw({ rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: colorSlice({ job: JOB }, { state: "pending" }).chrome, bars });
        expect([(opened.querySelector('[data-plan-bar-stage="a"]')!.firstElementChild as HTMLElement).style.getPropertyValue("--bar-swatch-bg"), itemOf(opened, "j1").getAttribute("data-item-color")])
            .toEqual([expect.stringContaining("heat"), "unset"]);
    });
});

describe("what it reads and keeps", () => {
    test("a page evaluated again reads and draws nothing again", () => {
        const slice = colorSlice({ job: JOB });
        const props = () => ({ rows: ROWS, kinds: [{ key: "job", colorings: [CUSTOMER, STAGE, HOURS].map((one) => ({ ...one })) }], initialColor: some("customer"), chrome: slice.chrome });
        const { rerender, container } = render(board(props()));
        const before = new Map(draws), asked = slice.asked.length;
        rerender(board(props()));
        expect([draws, slice.asked.length, entriesOf(container)]).toEqual([before, asked, ["Awl", "Bolt", "Unset"]]);
    });
    test("a colouring chosen draws no item until its values land, and each once then", async () => {
        const slice = colorSlice({ job: JOB }, { state: "pending" });
        const on = draw({ rows: ROWS, kinds: JOBS, chrome: slice.chrome });
        draws.clear();
        await turnOn(on, "customer");
        expect([colorLegend(on)!.textContent, [...draws]]).toEqual(["Customer", []]);
        await move(slice, { state: "landed" });
        expect([itemOf(on, "j1").title, [...draws]]).toEqual(["Customer · Awl", [["j1", 1], ["j2", 1], ["j3", 1]]]);
    });
    test("another chosen changes the items and the legend at once, as its values land: until then both are the last one's, and no item is drawn", async () => {
        const slice = colorSlice({ job: JOB });
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome });
        const was = [entriesOf(on), hueOf(on, "j1"), itemOf(on, "j1").title];
        await move(slice, { state: "pending" });
        draws.clear();
        await turnOn(on, "hours");
        // The control alone says the one chosen.
        expect([colorControl(on)!.getAttribute("aria-label"), entriesOf(on), hueOf(on, "j1"), itemOf(on, "j1").title, [...draws]]).toEqual(["Colour by: Hours", ...was, []]);
        // A third, whose values the app names, needs no read; and back to the second, still read, which waits in the third's.
        await turnOn(on, "stage");
        expect([entriesOf(on), itemOf(on, "j1").title]).toEqual([["Cut", "Press"], "Stage · Cut"]);
        draws.clear();
        await turnOn(on, "hours");
        expect([entriesOf(on), itemOf(on, "j1").title, [...draws]]).toEqual([["Cut", "Press"], "Stage · Cut", []]);
        await move(slice, { state: "landed" });
        expect([entriesOf(on), itemOf(on, "j1").title, [...draws]]).toEqual([["< 2", "2–4", "4–6", "6–8", "≥ 8"], "Hours · 1", [["j1", 1], ["j2", 1], ["j3", 1]]]);
    });
    test("another whose read fails is said to have, its items as with none on: no longer the last one's", async () => {
        const slice = colorSlice({ job: JOB });
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome });
        await move(slice, { state: "pending" });
        await turnOn(on, "hours");
        await move(slice, { state: "failed" });
        expect([colorLegend(on)!.textContent, itemOf(on, "j1").hasAttribute("data-item-color")]).toEqual(["HoursCould not read the coloursRetry", false]);
        fireEvent.click(within(colorLegend(on)!).getByRole("button", { name: "Retry" }));
        await waitFor(() => expect(itemOf(on, "j1").title).toBe("Hours · 1"));
    });
    test("one chosen after another's read failed is the strip's at once, its caption alone: no item has the failed one's colours", async () => {
        const slice = colorSlice({ job: JOB }, { state: "failed" });
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("hours"), chrome: slice.chrome });
        expect(colorLegend(on)!.textContent).toBe("HoursCould not read the coloursRetry");
        await move(slice, { state: "pending" });
        await turnOn(on, "customer");
        expect([colorControl(on)!.getAttribute("aria-label"), colorLegend(on)!.textContent, colorLegend(on)!.getAttribute("aria-label")]).toEqual(["Colour by: Customer", "Customer", "Coloured by Customer"]);
        expect(itemOf(on, "j1").hasAttribute("data-item-color")).toBe(false);
        await move(slice, { state: "landed" });
        expect([entriesOf(on), itemOf(on, "j1").title]).toEqual([["Awl", "Bolt", "Unset"], "Customer · Awl"]);
    });
    test("its look is None's own until then, the same object, as where its read fails", async () => {
        const looks: unknown[] = [], said: boolean[] = [];
        const Probe = ({ chrome, initialColor }: Pick<ColorByOptions, "chrome" | "initialColor">) => {
            const color = useColorBy({ kinds: JOBS, initialColor, readOnly: false, chrome, storageKey: "probe" });
            looks.push(color.look); said.push(color.colored);
            return null;
        };
        const show = (slice: ColorSlice, initialColor: ColorByOptions["initialColor"]) => render(<ChakraProvider value={system}><Probe chrome={slice.chrome} initialColor={initialColor} /></ChakraProvider>);
        show(colorSlice({ job: JOB }), none);
        const [off] = looks;
        show(colorSlice({ job: JOB }, { state: "failed" }), some("customer"));
        expect([looks.every((look) => Object.is(look, off)), said.some((one) => one)]).toEqual([true, false]);
        // Opened with one on, whose values are read: one look for every item, and no colour.
        show(colorSlice({ job: JOB }, { state: "pending" }), some("customer"));
        const waiting = looks.at(-1) as (kind: string, colors: ItemColors) => ItemLook;
        expect([Object.is(waiting("job", ROWS[0]!.colors), waiting("job", ROWS[2]!.colors)), waiting("job", ROWS[0]!.colors).props["data-item-color"], said.at(-1)]).toEqual([true, "unset", true]);
        show(colorSlice({ job: JOB }), some("customer"));
        expect([Object.is(looks.at(-1), off), said.at(-1)]).toEqual([false, true]);
    });
    test("a read's every step that lands no answer draws nothing: not the board, and no item", async () => {
        const slice = colorSlice({ job: JOB }, { state: "pending" });
        const on = draw({ rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome });
        const before = [boards, new Map(draws)];
        for (let step = 0; step < 12; step++) await move(slice, { state: "pending" });
        expect([boards, draws]).toEqual(before);
        await move(slice, { state: "landed" });
        expect([entriesOf(on), boards, [...draws.values()]]).toEqual([["Awl", "Bolt", "Unset"], 2, [2, 2, 2]]);
    });
    describe.each([{ by: "customer", changed: { values: { customer: ["Adze", "Awl"] } } }, { by: "hours", changed: { ends: { hours: { min: 0, max: 20 } } } }])("by $by", ({ by, changed }) => {
        test("another person's change that leaves the answer as it was draws no item and no board again; one that moves it draws them once", async () => {
            const slice = colorSlice({ job: JOB });
            draw({ rows: ROWS, kinds: JOBS, initialColor: some(by), chrome: slice.chrome });
            const before = [boards, new Map(draws)];
            // The record moves: the index is read again, and says the same.
            await move(slice, { state: "pending" });
            await move(slice, { state: "landed", sources: { job: structuredClone(JOB) } });
            expect([boards, draws]).toEqual(before);
            await move(slice, { state: "landed", sources: { job: changed } });
            expect([boards, [...draws.values()]]).toEqual([2, [2, 2, 2]]);
        });
        test("nor does the page evaluated again for it, its slice and its colourings built anew", async () => {
            const fields: SourceGiven["fields"] = [{ fieldId: "customer", values: [{ value: '"Awl"', label: "Awl Ltd" }] }, { fieldId: "hours", kind: "float" }];
            const slice = colorSlice({ job: { ...JOB, fields } });
            const props = () => ({
                rows: ROWS, kinds: [{ key: "job", colorings: [CUSTOMER, STAGE, HOURS].map((one) => structuredClone(one)) }], initialColor: some(by),
                chrome: { ...slice.chrome, slice: { parts: slice.chrome.slice.parts.map((part) => ({ ...part, slice: { ...part.slice, config: structuredClone(part.slice.config) } })) } },
            });
            const { rerender, container } = render(board(props()));
            const before = new Map(draws), said = entriesOf(container);
            await act(async () => { rerender(board(props())); });
            await move(slice, { state: "landed" });
            expect([draws, entriesOf(container)]).toEqual([before, said]);
        });
    });
    test("two kinds of one name are one choice and one legend, each asking its own source", () => {
        const slice = colorSlice({ work: { values: { customer: ["Bolt"] } }, service: { values: { buyer: ["Awl", "Bolt"] } } });
        const on = draw({
            kinds: [{ key: "job", source: "work", colorings: [CUSTOMER] }, { key: "service", colorings: [category("customer", { label: "Buyer", field: "buyer" })] }],
            rows: [{ key: "j", kind: "job", colors: answers("Bolt") }, { key: "s", kind: "service", colors: answers("Bolt") }], initialColor: some("customer"), chrome: slice.chrome,
        });
        expect([entriesOf(on), hueOf(on, "j")]).toEqual([["Bolt", "Awl", "Unset"], hueOf(on, "s")]);
        expect(new Set(slice.asked)).toEqual(new Set(["work.firstValues(customer, 7)", "service.firstValues(buyer, 7)"]));
    });
    test("the choice outlives the board where the filters are kept, each board's its own", async () => {
        const props = { rows: ROWS, kinds: JOBS, chrome: colorSlice({ job: JOB }, { persist: "local" }).chrome };
        await turnOn(draw(props), "stage");
        cleanup();
        expect(colorControl(draw(props))!.getAttribute("aria-label")).toBe("Colour by: Stage");
        cleanup();
        expect(colorControl(draw({ ...props, storageKey: "other" }))!.getAttribute("aria-label")).toBe("Colour by: none");
    });
});

describe("on a phone", () => {
    beforeEach(asPhone);
    const phone = (initial: string, { slice = colorSlice({ job: JOB }), ...props }: Partial<BoardProps> & { readonly slice?: ColorSlice } = {}) =>
        draw({ rows: ROWS, kinds: JOBS, initialColor: some(initial), chrome: slice.chrome, phone: true, ...props });
    /** What the view says of the colouring that is on, in order: its caption, its words, and its entries. */
    const section = (view: HTMLElement) => view.querySelector("[data-color-section]")!;
    const listed = (view: HTMLElement) => [...section(view).querySelectorAll("[data-color-value], [data-color-step], [data-color-entry]")].map((one) => one.textContent);
    test("the control is its key, its menu a view over the builder, and no strip stands", async () => {
        const on = phone("customer");
        expect([on.querySelector("[data-builder-frame][data-phone]") !== null, colorControl(on)!.textContent, colorLegend(on)]).toEqual([true, "", null]);
        const view = await openMenu(on);
        expect([view.hasAttribute("data-frame-view"), view.querySelector("[data-slice-edit-body]")!.textContent]).toEqual([true, "NoneCustomerStageHoursCustomerAwlBoltUnset"]);
        expect(within(view).getByRole("radio", { name: "Customer" }).querySelector('[data-icon="check"]')).not.toBeNull();
        expect(reset(view).disabled).toBe(true);
    });
    test("a value's row opens the colours it may take", async () => {
        const on = phone("stage"), view = await openMenu(on);
        fireEvent.click(within(view).getByRole("button", { name: "Cut" }));
        fireEvent.click(within(view).getByRole("button", { name: "Blue" }));
        expect([hueOf(on, "j1"), reset(view).disabled]).toEqual([expect.stringContaining("blue"), false]);
    });
    test("a range's steps are listed as its legend would say them, its two ends under them", async () => {
        const view = await openMenu(phone("hours"));
        expect([...view.querySelectorAll("[data-color-step]")].map((one) => one.textContent)).toEqual(["< 2", "2–4", "4–6", "6–8", "≥ 8"]);
        expect((within(view).getByLabelText("To") as HTMLInputElement).value).toBe("10");
    });
    test("its view says what the strip would: a failed read, with a Retry a finger and the keyboard reach, and then its values", async () => {
        const slice = colorSlice({ job: JOB }, { state: "failed" });
        const on = phone("customer", { slice }), view = await openMenu(on);
        expect([section(view).textContent, within(view).getByRole("alert").textContent]).toEqual(["CustomerCould not read the coloursRetry", "Could not read the colours"]);
        const again = within(view).getByRole("button", { name: "Retry" });
        again.focus();
        expect([document.activeElement === again, again.tabIndex]).toEqual([true, 0]);
        fireEvent.click(again);
        expect(slice.retried).toEqual(["job"]);
        await waitFor(() => expect([listed(view), within(view).queryByRole("alert")]).toEqual([["Awl", "Bolt", "Unset"], null]));
        // A later failure stands beside the last answer's.
        await move(slice, { state: "failed" });
        expect([listed(view), within(view).getByRole("alert").textContent]).toEqual([["Awl", "Bolt", "Unset"], "Could not read the colours"]);
    });
    test("nothing held: No values, read out; and while they are read, its caption alone", async () => {
        const slice = colorSlice({ job: {} }, { state: "pending" });
        const view = await openMenu(phone("customer", { slice, rows: ROWS.slice(2) }));
        expect([section(view).textContent, within(view).queryByRole("status")]).toEqual(["Customer", null]);
        await move(slice, { state: "landed" });
        expect([section(view).textContent, within(view).getByRole("status").textContent]).toEqual(["CustomerNo values", "No values"]);
    });
    test("where no item is drawn one by one, to zoom in, its values still there to change; and as the board zooms, what it then says", async () => {
        const slice = colorSlice({ job: JOB });
        const props = (zoomIn: BoardProps["zoomIn"]) => ({ rows: ROWS, kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome, phone: true, zoomIn });
        const { container: on, rerender } = render(board(props(true)));
        const view = await openMenu(on);
        expect([within(view).getByRole("status").textContent, listed(view)]).toEqual(["Zoom in for the colours", ["Awl", "Bolt"]]);
        await act(async () => { rerender(board(props(false))); });
        expect([within(view).queryByRole("status"), listed(view)]).toEqual([null, ["Awl", "Bolt", "Unset"]]);
        await act(async () => { rerender(board(props({ title: "Racks a cell — zoom in for owner", entries: [{ key: "1", words: "1–14", token: "heat.1" }] }))); });
        expect([within(view).getByRole("status").textContent, listed(view)]).toEqual(["Racks a cell — zoom in for owner", ["1–14", "Awl", "Bolt"]]);
    });
    test("Others while an item drawn is one, and Unset, in a list named as the strip is", async () => {
        const slice = colorSlice({ job: JOB });
        const props = (customer: string) => ({ rows: [...ROWS, { key: "j4", kind: "job", colors: answers(customer, "Cut", 1) }], kinds: JOBS, initialColor: some("customer"), chrome: slice.chrome, phone: true });
        const { container: on, rerender } = render(board(props("Zelkova")));
        const view = await openMenu(on);
        await waitFor(() => expect(listed(view)).toEqual(["Awl", "Bolt", "Others", "Unset"]));
        const list = within(view).getByRole("list", { name: "Coloured by Customer" });
        expect(within(list).getAllByRole("listitem").map((one) => one.textContent)).toEqual(["Awl", "Bolt", "Others", "Unset"]);
        expect(section(view).querySelector('[data-color-entry="unset"] [data-hollow]')).not.toBeNull();
        await act(async () => { rerender(board(props("Awl"))); });
        expect(listed(view)).toEqual(["Awl", "Bolt", "Unset"]);
    });
});

test("a unit's word is over the ends, and in the legend at its two ends", async () => {
    const hours = range("hours", { label: "Hours", min: 0.5, max: 8, format: variant("unit", { unit: variant("hour", null), display: some(variant("short", null)), minimumFractionDigits: none, maximumFractionDigits: none, signDisplay: none }) as never });
    const on = draw({ rows: [], kinds: [{ key: "job", colorings: [hours] }], initialColor: some("hours") });
    expect(entriesOf(on)[0]).toMatch(/^< 2 hr/);
    expect((await openMenu(on)).querySelector("[data-color-section]")!.textContent).toMatch(/^Hourshr/);
});
