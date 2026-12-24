/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The eye beside its menu: the eye starts the run that may change everything, or opens the menu where there is none; the
 * menu lists that one first, apart from the rest, and the rest in the app's order; the entry the keyboard or the pointer is on
 * is told to the builder, and that it is on none as the menu closes; while a run is out the eye is Stop and the menu is off;
 * and the two are one item of a builder's toolbar.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../theme/index.js";
import { OptimiseMenuButton, type OptimiseChoice, type OptimiseMenuButtonProps } from "./menu-button.js";
import { optimiseToolbarItem } from "./toolbar-item.js";

/** The menu's positioner observes sizes; jsdom has no ResizeObserver. */
class ResizeObserverStub {
    observe(): void { /* never fires: jsdom has no layout */ }
    unobserve(): void { /* nothing to stop */ }
    disconnect(): void { /* nothing to stop */ }
}
// jsdom has no `CSS.escape`, and the menu finds the entry it is on with it: every browser has one.
(globalThis as { CSS?: { escape?: (s: string) => string } }).CSS ??= {};
(globalThis as { CSS: { escape?: (s: string) => string } }).CSS.escape ??= (s: string) => s.replace(/[^\w-]/g, "\\$&");
beforeEach(() => { vi.stubGlobal("ResizeObserver", ResizeObserverStub); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const CHOICES: readonly OptimiseChoice[] = [
    { key: "bays", label: "Bays", detail: "Bay and time", icons: ["truck"], whole: false },
    { key: "day", label: "Whole day", detail: "Everything at once", icons: [], whole: true },
    { key: "shelves", label: "Bays → Shelves", detail: "Shelf for each delivery", icons: ["truck", "boxes-stacked"], whole: false },
];

function mount(props: Partial<OptimiseMenuButtonProps> = {}) {
    const onPick = vi.fn<(key: string) => void>(), onAim = vi.fn<(key: string | undefined) => void>(), onStop = vi.fn();
    const view = render(<ChakraProvider value={system}><OptimiseMenuButton period="W11" running={false} choices={CHOICES} onPick={onPick} onAim={onAim} onStop={onStop} {...props} /></ChakraProvider>);
    const eye = view.container.querySelector<HTMLButtonElement>("[data-optimise-button]")!, more = view.container.querySelector<HTMLButtonElement>("[data-optimise-more]")!;
    const menu = () => document.querySelector<HTMLElement>("[data-optimise-menu][data-state=open], [data-optimise-menu] [role=menu][data-state=open], [role=menu][data-state=open]");
    const open = async () => { await act(async () => { fireEvent.click(more); }); await waitFor(() => expect(menu()).not.toBeNull()); return menu()!; };
    return { ...view, onPick, onAim, onStop, eye, more, menu, open };
}
const listed = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>("[data-optimise-choice]")];

describe("the eye beside its menu", () => {
    test("the eye starts the run that may change everything, and the menu stays shut", () => {
        const { eye, more, onPick, menu } = mount();
        expect([eye.getAttribute("aria-label"), more.getAttribute("aria-label"), more.getAttribute("aria-haspopup")]).toEqual(["Optimise W11", "Choose what to optimise", "menu"]);
        fireEvent.click(eye);
        expect([onPick.mock.calls, menu()]).toEqual([[["day"]], null]);
    });

    test("with no run over everything the eye opens the menu, and starts none", async () => {
        const { eye, onPick, menu } = mount({ choices: CHOICES.filter(({ whole }) => !whole) });
        await act(async () => { fireEvent.click(eye); });
        await waitFor(() => expect(menu()).not.toBeNull());
        expect([onPick.mock.calls, listed(menu()!).map(({ dataset }) => dataset.optimiseChoice)]).toEqual([[], ["bays", "shelves"]]);
    });

    test("it lists the one over everything first, a rule after it, then the rest in the app's order, each its words, the eye beside the one over everything, an arrow between a pair's icons", async () => {
        const { open } = mount(), menu = await open(), items = listed(menu);
        expect(items.map((item) => item.textContent)).toEqual(["Whole dayEverything at once", "BaysBay and time", "Bays → ShelvesShelf for each delivery"]);
        expect(items[0]!.nextElementSibling!.getAttribute("role")).toBe("separator");
        expect(menu.querySelectorAll("[role=separator]")).toHaveLength(1);
        expect(items.map((item) => [item.querySelector("[data-eye]") !== null, item.querySelectorAll("[data-choice-arrow]").length])).toEqual([[true, 0], [false, 0], [false, 1]]);
    });

    test("the entry the keyboard is on is told, and none as the menu closes; Enter starts it", async () => {
        const { open, onAim, onPick, menu } = mount(), at = await open();
        const press = (key: string) => act(async () => { fireEvent.keyDown(at, { key }); });
        // Opened from its button the menu may stand on its first entry already.
        await press("Home");
        await press("ArrowDown");
        await waitFor(() => expect(onAim).toHaveBeenLastCalledWith("bays"));
        await press("ArrowDown");
        await waitFor(() => expect(onAim).toHaveBeenLastCalledWith("shelves"));
        await press("Enter");
        await waitFor(() => expect(onPick.mock.calls).toEqual([["shelves"]]));
        await waitFor(() => expect(menu()).toBeNull());
        expect(onAim).toHaveBeenLastCalledWith(undefined);
    });

    test("while a run is out the eye is Stop and the menu is off; disabled, both are", () => {
        const { eye, more, onPick, onStop } = mount({ running: true });
        expect([eye.getAttribute("aria-label"), more.disabled]).toEqual(["Stop optimising", true]);
        fireEvent.click(eye);
        expect([onStop.mock.calls.length, onPick.mock.calls.length]).toEqual([1, 0]);
        cleanup();
        const off = mount({ disabled: true });
        expect([off.eye.disabled, off.more.disabled]).toEqual([true, true]);
    });

    test("the two are one item of the toolbar, in the row and in a phone's second row; an eye with no menu is the eye alone", () => {
        const props = { period: "W11", running: false, onRun: vi.fn(), onStop: vi.fn(), size: "toolbar" as const }, menu = { choices: CHOICES, onPick: vi.fn() };
        const buttons = (node: React.ReactNode) => { const view = render(<ChakraProvider value={system}>{node}</ChakraProvider>), n = view.container.querySelectorAll("button").length; cleanup(); return n; };
        const withMenu = optimiseToolbarItem(props, menu), alone = optimiseToolbarItem(props);
        expect([withMenu.forms.length, buttons(withMenu.forms[0]), buttons(withMenu.secondRow)]).toEqual([1, 2, 2]);
        expect([buttons(alone.forms[0]), buttons(alone.secondRow)]).toEqual([1, 1]);
        // Its width is measured again as the menu comes or goes.
        expect(withMenu.version).not.toBe(alone.version);
    });
});
