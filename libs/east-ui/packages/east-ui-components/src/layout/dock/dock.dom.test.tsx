/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Behaviour guard for `<Dock>` (issue #325):
 *   - the toggle collapses/expands via the chevron control (aria round-trip),
 *   - `defaultCollapsed` starts on the rail,
 *   - the body is kept mounted (in the DOM) while collapsed by default, so a
 *     child's state survives the collapse,
 *   - Esc does NOT collapse (inline content, not a modal — unlike Expandable),
 *   - a State-driven `collapsed` + `onCollapsedChange` round-trips through the
 *     store (the controlled path used by app-style ui() tasks);
 *   - a host drives `DockPane`'s open tab with `tab` and hears each change
 *     through `onTabChange` (K1, #935), and a tab's count follows its label
 *     (#1186);
 *   - a pane that is not `collapsible` never collapses, and a host-driven
 *     `collapsed` is drawn in the commit it arrives in (#1125);
 *   - a tab row too narrow for its tabs folds them (#1210): the counts first,
 *     then the trailing tabs into a `+n` menu, the open tab always on the row;
 *     an open `+n` menu stays open as the row measures again (#1235);
 *   - the control stands where the rail's does — it begins a start-pinned
 *     sidebar's open row and tops its rail, ends an end-pinned one's row, and
 *     ends a tray's row and its collapsed row, after its rail — and a press on
 *     the open row's own room collapses the pane, as a press anywhere on the
 *     rail expands it; a tab, the control and a pane that never collapses
 *     take none (the browser measures where it stands: `dock.spec.ts`), nor
 *     does a phone's drawer's head, nor the second click of a double-click;
 *     a host may have the open tab's press collapse the pane too (#2093);
 *   - a pane that never collapses has no control's side, and keeps its row's
 *     own inset; the keyboard's focus follows the control as it toggles; and
 *     a sidebar hands its rail's size to its styles, which inset the control
 *     by it, open or on the rail.
 */

import { describe, test, expect, afterEach, beforeEach } from "vitest";
import { useLayoutEffect, useRef } from "react";
import { render, cleanup, act, fireEvent } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { I18nProvider } from "@react-aria/i18n";
import { formatters } from "../../format/index.js";
import { East, BooleanType, NullType, type ValueTypeOf } from "@elaraai/east";
import { Dock, Text, State, Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { system } from "../../theme/index.js";
import { EastChakraComponent } from "../../component.js";
import { DockPane } from "./index.js";
import { FrameDrawer } from "../builder-frame/drawer-context.js";
import { initializeStore } from "../../platform/state-runtime.js";
import { getRegisteredPlatformImplementations } from "../../platform/registry.js";
import { UIStore } from "../../platform/state-store.js";
import { keptName } from "../../platform/kept.js";

afterEach(cleanup);

function compileUI(program: ReturnType<typeof East.function>): ValueTypeOf<typeof UIComponentType> {
    return East.compile(program, getRegisteredPlatformImplementations())() as ValueTypeOf<typeof UIComponentType>;
}

function buildUncontrolled(defaultCollapsed = false): ValueTypeOf<typeof UIComponentType> {
    return compileUI(East.function([], UIComponentType, (_$) =>
        Dock.Root([Text.Root("BODY")], { label: "Library", icon: "book", defaultCollapsed }),
    ));
}

const KEY = "dock.test.collapsed";

/** State-driven `collapsed` + write-back `onCollapsedChange` (controlled path). */
function buildControlled(): ValueTypeOf<typeof UIComponentType> {
    return compileUI(East.function([], UIComponentType, (_$) =>
        Reactive.Root(East.function([], UIComponentType, ($2) => {
            const collapsedBind = $2.let(State.bind([BooleanType], KEY, false));
            const collapsed = $2.let(collapsedBind.read(), BooleanType);
            const onCollapsedChange = $2.const(East.function([BooleanType], NullType, ($3, next) => {
                $3(collapsedBind.write(next));
            }));
            return Dock.Root([Text.Root("BODY")], { collapsed, onCollapsedChange, label: "Library" });
        })),
    ));
}

function mount(value: ValueTypeOf<typeof UIComponentType>) {
    return render(
        <ChakraProvider value={system}>
            <EastChakraComponent value={value} storageKey="dock-test" />
        </ChakraProvider>,
    );
}

describe("Dock — toggle, rail, keep-mounted, Esc", () => {
    test("chevron toggles collapsed state (aria round-trip)", async () => {
        initializeStore(new UIStore());
        const { getByRole } = mount(buildUncontrolled());

        const control = getByRole("button", { name: "Collapse Library" });
        expect(control.getAttribute("aria-expanded")).toBe("true");

        await act(async () => { fireEvent.click(control); });
        expect(getByRole("button", { name: "Expand Library" }).getAttribute("aria-expanded")).toBe("false");

        await act(async () => { fireEvent.click(getByRole("button", { name: "Expand Library" })); });
        expect(getByRole("button", { name: "Collapse Library" }).getAttribute("aria-expanded")).toBe("true");
    });

    test("defaultCollapsed starts on the rail", async () => {
        initializeStore(new UIStore());
        const { getByRole } = mount(buildUncontrolled(true));
        expect(getByRole("button", { name: "Expand Library" }).getAttribute("aria-expanded")).toBe("false");
    });

    test("body is kept mounted (in the DOM) while collapsed", async () => {
        initializeStore(new UIStore());
        const { getByRole, getByText } = mount(buildUncontrolled());
        // Same text node survives the collapse (kept mounted, just hidden).
        const bodyNode = getByText("BODY");
        await act(async () => { fireEvent.click(getByRole("button", { name: "Collapse Library" })); });
        expect(getByText("BODY")).toBe(bodyNode);
    });

    test("Esc does NOT collapse (inline content, not a modal)", async () => {
        initializeStore(new UIStore());
        const { getByRole } = mount(buildUncontrolled());
        expect(getByRole("button", { name: "Collapse Library" }).getAttribute("aria-expanded")).toBe("true");
        await act(async () => { fireEvent.keyDown(document, { key: "Escape" }); });
        expect(getByRole("button", { name: "Collapse Library" }).getAttribute("aria-expanded")).toBe("true");
    });

    test("controlled path: toggle writes State and the store drives collapse", async () => {
        initializeStore(new UIStore());
        const { getByRole } = mount(buildControlled());
        expect(getByRole("button", { name: "Collapse Library" }).getAttribute("aria-expanded")).toBe("true");

        await act(async () => { fireEvent.click(getByRole("button", { name: "Collapse Library" })); });
        expect(getByRole("button", { name: "Expand Library" }).getAttribute("aria-expanded")).toBe("false");
    });
});

describe("Dock — the pane's tab row and its rail", () => {
    test("the row holds the tabs and the collapse control; a tab opens its body, and every body stays mounted", async () => {
        initializeStore(new UIStore());
        const { getAllByRole, getByRole, getByText } = mount(compileUI(East.function([], UIComponentType, (_$) => Dock.Root([], {
            label: "Components", icon: "shapes", badge: "47", surface: "shell",
            tabs: [
                { key: "components", label: "Components", body: [Text.Root("CARDS")] },
                { key: "pages", label: "Pages", body: [Text.Root("PAGES")] },
            ],
        }))));
        const tabs = getAllByRole("tab");
        expect(tabs.map(tab => tab.textContent)).toEqual(["Components", "Pages"]);
        expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
        expect(getByRole("button", { name: "Collapse Components" }).getAttribute("aria-expanded")).toBe("true");

        const pages = getByText("PAGES");
        expect(pages.closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(true);
        await act(async () => { fireEvent.click(tabs[1]!); });
        expect(getAllByRole("tab")[1]!.getAttribute("aria-selected")).toBe("true");
        // The same node, shown; the other tab's body hidden but mounted.
        expect(getByText("PAGES")).toBe(pages);
        expect(pages.closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(false);
        expect(getByText("CARDS").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(true);
    });

    test("the arrow keys, Home and End move between the tabs", async () => {
        initializeStore(new UIStore());
        const { getAllByRole } = mount(compileUI(East.function([], UIComponentType, (_$) => Dock.Root([], {
            label: "Components", icon: "shapes", badge: "47", surface: "shell",
            tabs: [
                { key: "components", label: "Components", body: [Text.Root("CARDS")] },
                { key: "pages", label: "Pages", body: [Text.Root("PAGES")] },
            ],
        }))));
        const selected = () => getAllByRole("tab").findIndex(tab => tab.getAttribute("aria-selected") === "true");
        await act(async () => { fireEvent.keyDown(getAllByRole("tab")[0]!, { key: "ArrowRight" }); });
        expect(selected()).toBe(1);
        await act(async () => { fireEvent.keyDown(getAllByRole("tab")[1]!, { key: "ArrowRight" }); });
        expect(selected()).toBe(0);
        await act(async () => { fireEvent.keyDown(getAllByRole("tab")[0]!, { key: "End" }); });
        expect(selected()).toBe(1);
        await act(async () => { fireEvent.keyDown(getAllByRole("tab")[1]!, { key: "Home" }); });
        expect(selected()).toBe(0);
    });

    test("collapsed, the rail holds the expand control, the icon tile, the count and the label; the rail expands", async () => {
        initializeStore(new UIStore());
        const { getByRole, getByText, queryAllByRole, container } = mount(compileUI(East.function([], UIComponentType, (_$) => Dock.Root([], {
            label: "Components", icon: "shapes", badge: "47", surface: "shell",
            tabs: [
                { key: "components", label: "Components", body: [Text.Root("CARDS")] },
                { key: "pages", label: "Pages", body: [Text.Root("PAGES")] },
            ],
        }))));
        await act(async () => { fireEvent.click(getByRole("button", { name: "Collapse Components" })); });
        expect(getByRole("button", { name: "Expand Components" }).getAttribute("aria-expanded")).toBe("false");
        expect(queryAllByRole("tab")).toHaveLength(0);
        expect(container.querySelector("svg[data-icon=shapes]")).not.toBeNull();
        expect(getByText("47")).toBeTruthy();
        await act(async () => { fireEvent.click(getByText("47")); });
        expect(getByRole("button", { name: "Collapse Components" })).toBeTruthy();
    });

    test("an active rail draws its tile and count in the brand, with the detail after the label; an inactive one reads its detail muted", async () => {
        initializeStore(new UIStore());
        const active = mount(compileUI(East.function([], UIComponentType, (_$) => Dock.Root([Text.Root("REVENUE")], {
            label: "Inspector", icon: "sliders", side: "end", defaultCollapsed: true,
            active: true, badge: "8/12", detail: "Revenue trend",
        }))));
        const rail = active.getByText("8/12").parentElement!;
        expect(rail.hasAttribute("data-active")).toBe(true);
        expect([...rail.children].map((el) => el.textContent)).toEqual(["", "8/12", "Inspector", "Revenue trend"]);
        expect(active.container.querySelector("svg[data-icon=sliders]")).not.toBeNull();
        cleanup();
        const idle = mount(compileUI(East.function([], UIComponentType, (_$) => Dock.Root([Text.Root("NOTHING")], {
            label: "Inspector", icon: "sliders", side: "end", defaultCollapsed: true, detail: "Nothing selected",
        }))));
        const detail = idle.container.querySelector("[data-dock-detail]")!;
        expect(detail.textContent).toBe("Nothing selected");
        expect(detail.parentElement!.hasAttribute("data-active")).toBe(false);
        // Expanded, the detail is the rail's alone.
        await act(async () => { fireEvent.click(idle.getByRole("button", { name: "Expand Inspector" })); });
        expect(idle.container.querySelector("[data-dock-detail]")).toBeNull();
    });

    test("without tabs, the label is the pane's only tab, over the children", () => {
        initializeStore(new UIStore());
        const { getByText, queryAllByRole } = mount(buildUncontrolled());
        expect(queryAllByRole("tab")).toHaveLength(0);
        expect(getByText("Library").hasAttribute("data-selected")).toBe(true);
        expect(getByText("BODY")).toBeTruthy();
    });

    test("a shell pane marks its root, and a card pane keeps its own panel", () => {
        initializeStore(new UIStore());
        const shell = mount(compileUI(East.function([], UIComponentType, (_$) => Dock.Root([], {
            label: "Components", icon: "shapes", badge: "47", surface: "shell",
            tabs: [
                { key: "components", label: "Components", body: [Text.Root("CARDS")] },
                { key: "pages", label: "Pages", body: [Text.Root("PAGES")] },
            ],
        }))));
        expect(shell.container.querySelector("[data-surface=shell]")).not.toBeNull();
        cleanup();
        const card = mount(buildUncontrolled());
        expect(card.container.querySelector("[data-surface=card]")).not.toBeNull();
    });
});

describe("DockPane — the control stands where the rail's does, and the row and the rail each toggle the pane", () => {
    const TABS = [
        { key: "components", label: "Components", body: "CARDS" },
        { key: "pages", label: "Pages", body: "PAGES" },
    ];
    const paneOf = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-surface]")!;
    const mountPane = (props: Partial<Parameters<typeof DockPane>[0]> & { storageKey: string }) => render(
        <ChakraProvider value={system}><DockPane label="Components" surface="shell" {...props} /></ChakraProvider>,
    );

    test("a sidebar pinned to the start: the control begins its open row, and tops its rail", async () => {
        initializeStore(new UIStore());
        const { container, getByRole } = mountPane({ storageKey: "dock-at-start", tabs: TABS });
        const pane = paneOf(container);
        expect(pane.getAttribute("data-dock-control")).toBe("start");
        expect(pane.firstElementChild!.firstElementChild).toBe(getByRole("button", { name: "Collapse Components" }));
        await act(async () => { fireEvent.click(getByRole("button", { name: "Collapse Components" })); });
        expect(pane.firstElementChild!.firstElementChild).toBe(getByRole("button", { name: "Expand Components" }));
    });

    test("a sidebar pinned to the end, and a tray: the control ends the open row; a tray's collapsed row ends with it, after its rail", async () => {
        initializeStore(new UIStore());
        const end = mountPane({ storageKey: "dock-at-end", side: "end", body: "INSPECTOR" });
        expect(paneOf(end.container).getAttribute("data-dock-control")).toBe("end");
        expect(paneOf(end.container).firstElementChild!.lastElementChild).toBe(end.getByRole("button", { name: "Collapse Components" }));
        cleanup();
        const tray = mountPane({ storageKey: "dock-tray", orientation: "vertical", side: "end", badge: "3", body: "METRICS" });
        const pane = paneOf(tray.container);
        expect(pane.getAttribute("data-dock-control")).toBe("end");
        expect(pane.firstElementChild!.lastElementChild).toBe(tray.getByRole("button", { name: "Collapse Components" }));
        await act(async () => { fireEvent.click(tray.getByRole("button", { name: "Collapse Components" })); });
        const bar = tray.getByRole("button", { name: "Expand Components" }).parentElement!;
        expect(bar.previousElementSibling!.getAttribute("title")).toBe("Components");
    });

    test("a press on the open row's own room collapses the pane — its name too; a tab opens itself and leaves the pane open", async () => {
        initializeStore(new UIStore());
        const { container, getByRole } = mountPane({ storageKey: "dock-row-press", tabs: TABS });
        const pane = paneOf(container);
        await act(async () => { fireEvent.click(getByRole("tab", { name: "Pages" })); });
        expect(getByRole("tab", { name: "Pages" }).getAttribute("aria-selected")).toBe("true");
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
        await act(async () => { fireEvent.click(pane.firstElementChild!); });
        expect(pane.hasAttribute("data-collapsed")).toBe(true);
        cleanup();
        const named = mountPane({ storageKey: "dock-name-press", body: "BODY" });
        await act(async () => { fireEvent.click(named.getByText("Components")); });
        expect(paneOf(named.container).hasAttribute("data-collapsed")).toBe(true);
    });

    test("a double-click toggles once: its second click, on the row the first opened or on the rail the first left, does nothing", async () => {
        initializeStore(new UIStore());
        const { container, getByRole } = mountPane({ storageKey: "dock-double-click", tabs: TABS, defaultCollapsed: true });
        const pane = paneOf(container);
        await act(async () => { fireEvent.click(getByRole("button", { name: "Expand Components" }).parentElement!, { detail: 1 }); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
        await act(async () => { fireEvent.click(pane.firstElementChild!, { detail: 2 }); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
        await act(async () => { fireEvent.click(pane.firstElementChild!, { detail: 1 }); });
        expect(pane.hasAttribute("data-collapsed")).toBe(true);
        await act(async () => { fireEvent.click(pane.firstElementChild!, { detail: 2 }); });
        expect(pane.hasAttribute("data-collapsed")).toBe(true);
    });

    test("in a phone's drawer the head takes no press: a tap beside a tab leaves the drawer open, and its control still closes it", async () => {
        initializeStore(new UIStore());
        const told: boolean[] = [];
        const { container, getByRole } = render(
            <ChakraProvider value={system}>
                <FrameDrawer.Provider value={true}>
                    <DockPane storageKey="dock-drawer-head" label="Library" surface="shell" orientation="vertical" side="end" tabs={TABS}
                        onCollapsedChange={(next) => { told.push(next); }} />
                </FrameDrawer.Provider>
            </ChakraProvider>,
        );
        const pane = paneOf(container);
        expect(pane.firstElementChild!.hasAttribute("data-toggles")).toBe(false);
        await act(async () => { fireEvent.click(pane.firstElementChild!); });
        await act(async () => { fireEvent.click(pane.querySelector("[role=tablist]")!); });
        expect([pane.hasAttribute("data-collapsed"), told]).toEqual([false, []]);
        await act(async () => { fireEvent.click(getByRole("button", { name: "Collapse Library" })); });
        expect(pane.hasAttribute("data-collapsed")).toBe(true);
    });

    test("the keyboard's focus follows the control as it toggles the pane: on the control before, on the control after", async () => {
        initializeStore(new UIStore());
        const { getByRole } = mountPane({ storageKey: "dock-focus", tabs: TABS });
        const collapse = getByRole("button", { name: "Collapse Components" });
        collapse.focus();
        await act(async () => { fireEvent.click(collapse); });
        expect(document.activeElement).toBe(getByRole("button", { name: "Expand Components" }));
        await act(async () => { fireEvent.click(getByRole("button", { name: "Expand Components" })); });
        expect(document.activeElement).toBe(getByRole("button", { name: "Collapse Components" }));
    });

    test("a press on the row takes no focus to the control: only the control's own toggle hands it on", async () => {
        initializeStore(new UIStore());
        const { container } = mountPane({ storageKey: "dock-focus-row", tabs: TABS });
        const pane = paneOf(container);
        await act(async () => { fireEvent.click(pane.firstElementChild!); });
        expect(pane.hasAttribute("data-collapsed")).toBe(true);
        expect(document.activeElement).toBe(document.body);
    });

    test("#2093 — `tabCollapses`: a press on the open tab collapses the pane, as the row's; another tab's still opens it, and a double-click's second is nothing", async () => {
        initializeStore(new UIStore());
        const told: boolean[] = [];
        const { container, getByRole } = mountPane({ storageKey: "dock-tab-collapses", tabs: TABS, tabCollapses: true, onCollapsedChange: (next) => told.push(next) });
        const pane = paneOf(container), tabs = () => [...pane.querySelectorAll<HTMLElement>("[role=tab]")];
        await act(async () => { fireEvent.click(tabs()[1]!, { detail: 1 }); });
        expect([pane.hasAttribute("data-collapsed"), tabs()[1]!.getAttribute("aria-selected")]).toEqual([false, "true"]);
        await act(async () => { fireEvent.click(tabs()[1]!, { detail: 2 }); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
        await act(async () => { fireEvent.click(tabs()[1]!, { detail: 1 }); });
        expect([pane.hasAttribute("data-collapsed"), told, document.activeElement === document.body]).toEqual([true, [true], true]);
        // By the keyboard, whose click has no count: the focus goes on to the rail's control.
        await act(async () => { fireEvent.click(getByRole("button", { name: "Expand Components" })); });
        tabs()[1]!.focus();
        await act(async () => { fireEvent.click(tabs()[1]!); });
        expect(document.activeElement).toBe(getByRole("button", { name: "Expand Components" }));
    });

    test("a pane that never collapses, and one whose host does not ask, take a press on the open tab as a tab's", async () => {
        initializeStore(new UIStore());
        for (const props of [{ collapsible: false, tabCollapses: true }, {}]) {
            const { container } = mountPane({ storageKey: "dock-tab-stays", tabs: TABS, ...props });
            await act(async () => { fireEvent.click(paneOf(container).querySelector("[role=tab]")!, { detail: 1 }); });
            expect(paneOf(container).hasAttribute("data-collapsed")).toBe(false);
            cleanup();
        }
    });

    test("a sidebar hands its rail's size to its styles, which inset the control by it; a tray's bar keeps its own, and so does a rail its host sizes", () => {
        initializeStore(new UIStore());
        const side = mountPane({ storageKey: "dock-rail-size", railSize: "60px", body: "BODY" });
        expect(paneOf(side.container).style.getPropertyValue("--dock-rail")).toBe("60px");
        cleanup();
        const tray = mountPane({ storageKey: "dock-rail-tray", orientation: "vertical", side: "end", railSize: "60px", body: "BODY" });
        expect(paneOf(tray.container).style.getPropertyValue("--dock-rail")).toBe("");
        cleanup();
        // A share of its host's room is the rail's width only while the pane is collapsed: none is handed on.
        const framed = mountPane({ storageKey: "dock-rail-share", railSize: "100%", body: "BODY" });
        expect(paneOf(framed.container).style.getPropertyValue("--dock-rail")).toBe("");
    });

    test("collapsed, a press anywhere on the rail expands the pane: on its bar beside the control, and on what it shows", async () => {
        initializeStore(new UIStore());
        const { container, getByRole, getByText } = mountPane({ storageKey: "dock-rail-press", tabs: TABS, badge: "47", defaultCollapsed: true });
        const pane = paneOf(container);
        await act(async () => { fireEvent.click(getByRole("button", { name: "Expand Components" }).parentElement!); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
        await act(async () => { fireEvent.click(getByRole("button", { name: "Collapse Components" })); });
        await act(async () => { fireEvent.click(getByText("47")); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
    });

    test("a pane that never collapses takes no press on its row, and has no control's side", async () => {
        initializeStore(new UIStore());
        const { container } = mountPane({ storageKey: "dock-row-fixed", collapsible: false, body: "STEPS" });
        const pane = paneOf(container);
        // No control, so no control's side: its row keeps its own inset, its name 16px from the pane's edge.
        expect(pane.hasAttribute("data-dock-control")).toBe(false);
        expect(pane.firstElementChild!.hasAttribute("data-toggles")).toBe(false);
        await act(async () => { fireEvent.click(pane.firstElementChild!); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
    });
});

describe("DockPane — the open tab, driven by its host (K1, #935)", () => {
    test("numeric rail counts abbreviate in the app locale, retaining the exact count and full tab count", () => {
        initializeStore(new UIStore());
        const ui = (locale: string, count: number, collapsed: boolean) => <ChakraProvider value={system}>
            <I18nProvider locale={locale}><DockPane storageKey="dock-large-count" label="Library" collapsed={collapsed} badge={count}
                tabs={[{ key: "flows", label: "Flows", count, body: "FLOWS" }]} /></I18nProvider>
        </ChakraProvider>;
        const view = render(ui("en-US", 2048, true));
        for (const locale of ["en-US", "de-DE"]) {
            for (const count of [0, 999, 2048, 999499, 1234567, 1234567890]) {
                view.rerender(ui(locale, count, true));
                const badge = view.container.querySelector("[data-dock-badge]")!;
                expect(badge.getAttribute("title")).toBe(formatters(locale).number(count));
                const full = formatters(locale).number(count);
                const compact = formatters(locale).compact(count);
                if (compact === full) expect(badge.textContent).toBe(full);
                else {
                    expect(badge.querySelector("[aria-hidden]")!.textContent).toBe(compact);
                    expect(badge.lastElementChild!.textContent).toBe(full);
                }
            }
            view.rerender(ui(locale, 1234567, false));
            expect(view.getByRole("tab", { name: `Flows ${formatters(locale).number(1234567)}` })).toBeTruthy();
        }
    });

    const tabs = [
        { key: "query", label: "Query", body: "STEPS" },
        { key: "datasets", label: "Datasets", body: "SOURCES" },
        { key: "library", label: "Library", body: "SAVED" },
    ];
    const pane = (props: { tab?: string; onTabChange?: (key: string) => unknown }) => (
        <ChakraProvider value={system}>
            <DockPane storageKey="dock-tab-test" label="Query" surface="shell" tabs={tabs} {...props} />
        </ChakraProvider>
    );
    const open = (getAllByRole: (role: string) => HTMLElement[]) =>
        getAllByRole("tab").filter(tab => tab.getAttribute("aria-selected") === "true").map(tab => tab.textContent);

    test("a tab given opens that tab, and the pane follows it when the host changes it", () => {
        initializeStore(new UIStore());
        const { getAllByRole, getByText, rerender } = render(pane({ tab: "datasets" }));
        expect(open(getAllByRole)).toEqual(["Datasets"]);
        expect(getByText("SOURCES").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(false);
        rerender(pane({ tab: "library" }));
        expect(open(getAllByRole)).toEqual(["Library"]);
        expect(getByText("SAVED").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(false);
        expect(getByText("SOURCES").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(true);
    });

    test("a tab opened from the pane is told to the host through onTabChange, after the click, through a microtask", async () => {
        initializeStore(new UIStore());
        const told: string[] = [];
        const { getAllByRole } = render(pane({ tab: "query", onTabChange: (key) => { told.push(key); } }));
        fireEvent.click(getAllByRole("tab")[2]!);
        expect(told).toEqual([]);
        await act(async () => { await Promise.resolve(); });
        expect(told).toEqual(["library"]);
        expect(open(getAllByRole)).toEqual(["Library"]);
        await act(async () => { fireEvent.keyDown(getAllByRole("tab")[2]!, { key: "Home" }); });
        expect(told).toEqual(["library", "query"]);
    });

    test("a tab's count follows its label, in its own slot, and is part of the tab's name; a tab with none has none", () => {
        initializeStore(new UIStore());
        const { getAllByRole, getByRole } = render(
            <ChakraProvider value={system}>
                <DockPane storageKey="dock-count-test" label="Library" surface="shell" tabs={[
                    { key: "rows", label: "Rows", count: "3", body: "TEMPLATES" },
                    { key: "columns", label: "Columns", body: "COLUMNS" },
                ]} />
            </ChakraProvider>,
        );
        const [rows, columns] = getAllByRole("tab");
        expect(getByRole("tab", { name: "Rows 3" })).toBe(rows);
        const count = rows!.querySelector("[data-tab-count]")!;
        expect(count.textContent).toBe("3");
        expect(count.previousSibling?.textContent).toBe(" ");
        expect(columns!.textContent).toBe("Columns");
        expect(columns!.querySelector("[data-tab-count]")).toBeNull();
    });

    test("a pane given neither keeps its own open tab, as before, and one given only onTabChange still tells it", async () => {
        initializeStore(new UIStore());
        const { getAllByRole, unmount } = render(pane({}));
        expect(open(getAllByRole)).toEqual(["Query"]);
        await act(async () => { fireEvent.click(getAllByRole("tab")[1]!); });
        expect(open(getAllByRole)).toEqual(["Datasets"]);
        unmount();
        const told: string[] = [];
        const again = render(pane({ onTabChange: (key) => { told.push(key); } }));
        await act(async () => { fireEvent.click(again.getAllByRole("tab")[2]!); });
        expect(open(again.getAllByRole)).toEqual(["Library"]);
        expect(told).toEqual(["library"]);
    });
});

describe("DockPane — a viewer's collapse, kept", () => {
    test("a pane kept collapsed is drawn collapsed from its first render: its lazy body never mounts", () => {
        initializeStore(new UIStore());
        window.localStorage.setItem(keptName("dock-kept.dock.collapsed"), "true");
        let mounted = 0;
        function Body() {
            useLayoutEffect(() => { mounted++; }, []);
            return <>BODY</>;
        }
        const { container } = render(
            <ChakraProvider value={system}>
                <DockPane storageKey="dock-kept" label="Library" persist="local" lazy body={<Body />} />
            </ChakraProvider>,
        );
        expect(container.querySelector("[data-collapsed]")).not.toBeNull();
        expect(mounted).toBe(0);
    });
});

describe("DockPane — collapsible, and a host's collapse (#1125)", () => {
    test("a pane that is not collapsible has no collapse control and never a rail, whatever its collapsed state says; its body is mounted", () => {
        initializeStore(new UIStore());
        const { queryByRole, getByText, container } = render(
            <ChakraProvider value={system}>
                <DockPane storageKey="dock-never" label="Query" surface="shell" collapsible={false} collapsed lazy body="STEPS" />
            </ChakraProvider>,
        );
        expect(queryByRole("button", { name: /Query$/ })).toBeNull();
        expect(container.querySelector("[data-collapsed]")).toBeNull();
        expect(getByText("Query").hasAttribute("data-selected")).toBe(true);
        expect(getByText("STEPS").closest("[hidden]")).toBeNull();
    });

    test("a host-driven collapsed is drawn in the commit it arrives in: a host reading the pane as it lays out sees it", () => {
        initializeStore(new UIStore());
        const seen: string[] = [];
        function Host({ collapsed }: { collapsed: boolean }) {
            const ref = useRef<HTMLDivElement>(null);
            useLayoutEffect(() => {
                seen.push(ref.current!.querySelector("[data-surface]")!.hasAttribute("data-collapsed") ? "rail" : "pane");
            });
            return <div ref={ref}><DockPane storageKey="dock-driven" label="Query" collapsed={collapsed} body="STEPS" /></div>;
        }
        const view = render(<ChakraProvider value={system}><Host collapsed={false} /></ChakraProvider>);
        view.rerender(<ChakraProvider value={system}><Host collapsed /></ChakraProvider>);
        view.rerender(<ChakraProvider value={system}><Host collapsed={false} /></ChakraProvider>);
        expect(seen).toEqual(["pane", "rail", "pane"]);
    });
});

describe("DockPane — a tab row too narrow for its tabs folds them (#1210)", () => {
    const TABS = [
        { key: "rows", label: "Rows", count: "11", body: "TEMPLATES" },
        { key: "registers", label: "Registers", count: "29", body: "MEMBERS" },
        { key: "columns", label: "Columns", count: "6", body: "COLUMNS" },
    ];
    /** The row's room, as the stand-in layout gives it. */
    let room = 260;
    /** Each test's own storage key: a pane keeps its open tab under it. */
    let storageKey = "";
    let mounts = 0;
    /** How many times the row has measured: each measure reads the menu's stand-in once. */
    let measures = 0;
    /** Each ResizeObserver's callback and what it observes: the row's is called as its room changes. */
    const observers: Array<{ callback: () => void; targets: Element[] }> = [];
    /** The page's fonts: jsdom has none, so the row hears this stand-in's `loadingdone`. */
    let fonts = new EventTarget();
    const saved = {
        rect: Element.prototype.getBoundingClientRect,
        clientWidth: Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!,
        computed: window.getComputedStyle,
        observer: (globalThis as { ResizeObserver?: unknown }).ResizeObserver,
    };
    /** A tab's width in the stand-in layout: 8px a letter of its name, and its count 7px after it at 6px a figure. */
    const tabWidth = (tab: Element) => {
        const count = tab.querySelector("[data-tab-count]")?.textContent ?? "";
        return 8 * (tab.firstElementChild?.textContent?.length ?? 0) + (count === "" ? 0 : 7 + 6 * count.length);
    };
    // jsdom lays nothing out: the row is as wide as its room, and the tabs measure as the stand-in says, 20px apart, the menu's stand-in 30px.
    // Rows 11 is 51px, Registers 29 91px, Columns 6 69px: whole they take 251px, and 200px without their counts.
    beforeEach(() => {
        room = 260;
        storageKey = `dock-fold-${++mounts}`;
        measures = 0;
        observers.length = 0;
        fonts = new EventTarget();
        Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
        Element.prototype.getBoundingClientRect = function (this: Element) {
            if (this.matches("[data-dock-more-measure]")) measures += 1;
            const width = this.matches('[role="tab"]') ? tabWidth(this)
                : this.matches("[data-tab-count]") ? 6 * (this.textContent?.length ?? 0)
                    : this.matches("[data-dock-more-measure]") ? 30
                        : this.matches("[data-dock-tabs]") ? room : 0;
            return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: 0, width, height: 0, toJSON: () => ({}) } as DOMRect;
        };
        Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get(this: Element) { return this.matches("[data-dock-tabs]") ? room : 0; } });
        window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
            const style = saved.computed.call(window, el, pseudo);
            const gap = el.matches('[role="tablist"], [data-dock-tabs]') ? "20px" : el.matches('[role="tab"]') ? "7px" : undefined;
            if (gap === undefined) return style;
            return new Proxy(style, {
                get: (target, prop) => {
                    if (prop === "columnGap") return gap;
                    const value = Reflect.get(target, prop) as unknown;
                    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
                },
            });
        }) as typeof window.getComputedStyle;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            private readonly observer: { callback: () => void; targets: Element[] };
            constructor(callback: () => void) { this.observer = { callback, targets: [] }; observers.push(this.observer); }
            observe(target: Element) { this.observer.targets.push(target); }
            unobserve() {}
            disconnect() { this.observer.targets.length = 0; }
        };
    });
    afterEach(() => {
        Element.prototype.getBoundingClientRect = saved.rect;
        Object.defineProperty(Element.prototype, "clientWidth", saved.clientWidth);
        window.getComputedStyle = saved.computed;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = saved.observer;
        Reflect.deleteProperty(document, "fonts");
    });
    /** The row's room has changed: the row's observers hear it, as the layout would tell them. */
    const resized = async () => {
        await act(async () => {
            for (const { callback, targets } of observers) if (targets.some((el) => el.matches("[data-dock-tabs]"))) callback();
        });
    };

    const mountLibrary = (props: { tab?: string } = {}) => render(
        <ChakraProvider value={system}>
            <DockPane storageKey={storageKey} label="Library" surface="shell" tabs={TABS} {...props} />
        </ChakraProvider>,
    );
    /** The row's form, the tabs on it (each its name), and the `+n` menu's words. */
    const rowOf = (view: ReturnType<typeof mountLibrary>) => {
        const more = view.container.querySelector("[data-dock-more]");
        return {
            fold: view.container.querySelector('[role="tablist"]')!.getAttribute("data-fold"),
            tabs: view.getAllByRole("tab").map((tab) => tab.textContent),
            more: more === null ? null : [more.textContent, more.getAttribute("aria-label")],
            measuring: view.container.querySelector("[data-dock-more-measure]") !== null,
        };
    };
    const openTabs = (view: ReturnType<typeof mountLibrary>) =>
        view.getAllByRole("tab").filter((tab) => tab.getAttribute("aria-selected") === "true").map((tab) => tab.textContent);
    /** Opens the `+n` menu, by its trigger's name. */
    const openMenu = async (view: ReturnType<typeof mountLibrary>, more: string) => {
        await act(async () => { fireEvent.click(view.getByRole("button", { name: more })); });
    };
    /** Picks a tab from the open menu as a pointer does: pressed on the item, which highlights it, then its click. */
    const pick = async (view: ReturnType<typeof mountLibrary>, name: string) => {
        const item = view.getByRole("menuitem", { name });
        await act(async () => { fireEvent.pointerDown(item); });
        await act(async () => { fireEvent.click(item); });
    };

    test("a row its tabs fit draws every tab with its count, as before, and no menu", () => {
        initializeStore(new UIStore());
        const view = mountLibrary();
        expect(rowOf(view)).toEqual({ fold: null, tabs: ["Rows 11", "Registers 29", "Columns 6"], more: null, measuring: false });
    });

    test("too narrow for the counts, the row leaves them out: every tab, each still named with its count", () => {
        initializeStore(new UIStore());
        room = 210;
        const view = mountLibrary();
        expect(rowOf(view)).toEqual({ fold: "compact", tabs: ["Rows 11", "Registers 29", "Columns 6"], more: null, measuring: false });
        expect(view.getByRole("tab", { name: "Registers 29" })).toBeTruthy();
    });

    test("narrower still, the trailing tabs fold into a +n menu; picking one opens it, and the row folds again around it", async () => {
        initializeStore(new UIStore());
        room = 160;
        const view = mountLibrary();
        expect(rowOf(view)).toEqual({ fold: "folded", tabs: ["Rows 11"], more: ["+2", "2 more tabs"], measuring: false });
        await openMenu(view, "2 more tabs");
        expect(view.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Registers 29", "Columns 6"]);
        await pick(view, "Columns 6");
        // Columns is open, and on the row beside Rows; Registers is the menu's.
        expect(openTabs(view)).toEqual(["Columns 6"]);
        expect(rowOf(view)).toEqual({ fold: "folded", tabs: ["Rows 11", "Columns 6"], more: ["+1", "1 more tab"], measuring: false });
        expect(view.getByText("COLUMNS").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(false);
        // Back on Rows, the row folds around it again: Columns returns to the menu.
        await act(async () => { fireEvent.click(view.getByRole("tab", { name: "Rows 11" })); });
        expect(rowOf(view)).toEqual({ fold: "folded", tabs: ["Rows 11"], more: ["+2", "2 more tabs"], measuring: false });
    });

    test("a press on the row with its +n menu open is the menu's, which it closes: the pane stays open (the page shows the menu go, and the next press collapse the pane: `dock.spec.ts`)", async () => {
        initializeStore(new UIStore());
        room = 160;
        const view = mountLibrary();
        await openMenu(view, "2 more tabs");
        const pane = view.container.querySelector<HTMLElement>("[data-surface]")!;
        const row = pane.firstElementChild!;
        await act(async () => { fireEvent.pointerDown(row); fireEvent.click(row); });
        expect(pane.hasAttribute("data-collapsed")).toBe(false);
    });

    test("the open tab never folds: a host's open tab at the row's end takes its place first", () => {
        initializeStore(new UIStore());
        room = 160;
        const view = mountLibrary({ tab: "columns" });
        expect(rowOf(view).tabs).toEqual(["Rows 11", "Columns 6"]);
        expect(openTabs(view)).toEqual(["Columns 6"]);
    });

    test("a lone open tab too wide beside the menu shrinks, its whole name its title", () => {
        initializeStore(new UIStore());
        room = 80;
        const view = mountLibrary({ tab: "registers" });
        expect(rowOf(view).tabs).toEqual(["Registers 29"]);
        const tab = view.getByRole("tab", { name: "Registers 29" });
        expect([tab.hasAttribute("data-squeezed"), tab.getAttribute("title")]).toEqual([true, "Registers"]);
    });

    test("the arrow keys, Home and End move among the tabs on the row, never to a folded one", async () => {
        initializeStore(new UIStore());
        // Room for Rows and Registers beside the menu, whichever is open; Columns folds.
        room = 180;
        const view = mountLibrary();
        expect(rowOf(view)).toEqual({ fold: "folded", tabs: ["Rows 11", "Registers 29"], more: ["+1", "1 more tab"], measuring: false });
        const key = async (name: string, k: string) => { await act(async () => { fireEvent.keyDown(view.getByRole("tab", { name }), { key: k }); }); };
        await key("Rows 11", "ArrowRight");
        expect(openTabs(view)).toEqual(["Registers 29"]);
        // Past the row's last tab, round to its first: Columns, folded, is skipped.
        await key("Registers 29", "ArrowRight");
        expect(openTabs(view)).toEqual(["Rows 11"]);
        await key("Rows 11", "ArrowLeft");
        expect(openTabs(view)).toEqual(["Registers 29"]);
        await key("Registers 29", "Home");
        expect(openTabs(view)).toEqual(["Rows 11"]);
        await key("Rows 11", "End");
        expect(openTabs(view)).toEqual(["Registers 29"]);
        expect(document.activeElement).toBe(view.getByRole("tab", { name: "Registers 29" }));
    });

    test("the row follows its room: wider, it unfolds; narrower again, it folds — measured again as the room changes", async () => {
        initializeStore(new UIStore());
        room = 160;
        const view = mountLibrary();
        expect(rowOf(view).fold).toBe("folded");
        room = 260;
        await resized();
        expect(rowOf(view)).toEqual({ fold: null, tabs: ["Rows 11", "Registers 29", "Columns 6"], more: null, measuring: false });
        room = 210;
        await resized();
        expect(rowOf(view).fold).toBe("compact");
    });

    test("other tabs are measured again: a longer count that no longer fits leaves the counts out", () => {
        initializeStore(new UIStore());
        room = 255;
        const view = mountLibrary();
        expect(rowOf(view).fold).toBeNull();
        view.rerender(
            <ChakraProvider value={system}>
                <DockPane storageKey={storageKey} label="Library" surface="shell" tabs={TABS.map((tab) => (tab.key === "rows" ? { ...tab, count: "1,204" } : tab))} />
            </ChakraProvider>,
        );
        expect(rowOf(view)).toEqual({ fold: "compact", tabs: ["Rows 1,204", "Registers 29", "Columns 6"], more: null, measuring: false });
    });

    test("an open +n menu stays open, with its items, as the row measures again — a font arriving, the room or a count changing — and goes once every tab has room on the row (#1235)", async () => {
        initializeStore(new UIStore());
        room = 160;
        const view = mountLibrary();
        await openMenu(view, "2 more tabs");
        /** Whether the menu's trigger says it is open, and the items the menu shows. */
        const menu = () => ({
            open: view.container.querySelector("[data-dock-more]")?.getAttribute("aria-expanded") ?? null,
            items: view.queryAllByRole("menuitem").map((item) => item.textContent),
        });
        expect(menu()).toEqual({ open: "true", items: ["Registers 29", "Columns 6"] });
        // A font arriving: in Chromium the page's first menu sets one off, as it inserts its styles.
        let before = measures;
        await act(async () => { fonts.dispatchEvent(new Event("loadingdone")); });
        expect(measures).toBe(before + 1);
        expect(menu()).toEqual({ open: "true", items: ["Registers 29", "Columns 6"] });
        // The room changing, the fold the same.
        before = measures;
        room = 170;
        await resized();
        expect(measures).toBe(before + 1);
        expect(menu()).toEqual({ open: "true", items: ["Registers 29", "Columns 6"] });
        // A tab's count changing: its item follows.
        before = measures;
        view.rerender(
            <ChakraProvider value={system}>
                <DockPane storageKey={storageKey} label="Library" surface="shell" tabs={TABS.map((tab) => (tab.key === "registers" ? { ...tab, count: "30" } : tab))} />
            </ChakraProvider>,
        );
        expect(measures).toBe(before + 1);
        expect(menu()).toEqual({ open: "true", items: ["Registers 30", "Columns 6"] });
        // Room for every tab: the menu goes with the fold.
        room = 260;
        await resized();
        expect(rowOf(view)).toEqual({ fold: null, tabs: ["Rows 11", "Registers 30", "Columns 6"], more: null, measuring: false });
        expect(document.querySelector('[role="menu"]')).toBeNull();
    });
});
