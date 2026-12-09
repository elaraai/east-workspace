/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * A pane's placeholder while its geometry moves (`settling`, a hand test, 8 Dec 2026): given, the open pane shows it
 * under its row in its bodies' place, its open body mounted and settling — no height, and laid out not at all, which the
 * recipe says — what it holds kept, and its tabs live; gone, the open tab's body shows again.
 */
import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { DockPane } from "./index.js";
afterEach(() => { cleanup(); localStorage.clear(); });

const TABS = [
    { key: "details", label: "Details", body: <input aria-label="NAME" defaultValue="typed" /> },
    { key: "issues", label: "Issues", body: <span>ISSUES</span> },
];

test("given a placeholder, the open pane shows it in its bodies' place, its open body mounted and settling and its tabs live; without, its open tab's body", () => {
    const pane = (settling: boolean) => (
        <ChakraProvider value={system}>
            <DockPane storageKey="settling" label="Inspector" tabs={TABS} settling={settling ? <div data-testid="placeholder">WAIT</div> : undefined} />
        </ChakraProvider>
    );
    const { container, rerender } = render(pane(true));
    const bodies = () => [...container.querySelectorAll<HTMLElement>("[data-dock-body]")].map((body) => [body.hidden, body.hasAttribute("data-dock-settling")]);
    expect([screen.getByTestId("placeholder").textContent, bodies()]).toEqual(["WAIT", [[false, true], [true, false]]]);
    // The recipe takes a settling body out of the layout: no height, and its contents laid out not at all.
    const body = (system.getSlotRecipe("dock") as { base: { body: Record<string, Record<string, unknown>> } }).base.body;
    expect(body["&[data-dock-settling]"]).toEqual({ contentVisibility: "hidden", flex: "none", height: "0", overflow: "hidden" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Details", "Issues"]);
    // What the hidden body holds is kept: the same field, its text as typed.
    const field = screen.getByRole("textbox", { name: "NAME", hidden: true });
    rerender(pane(false));
    expect([screen.queryByTestId("placeholder"), bodies(), screen.getByRole("textbox", { name: "NAME" })]).toEqual([null, [[false, false], [true, false]], field]);
    expect((field as HTMLInputElement).value).toBe("typed");
});

test("a collapsed pane is its rail whatever it is given: no placeholder", () => {
    const { container } = render(<ChakraProvider value={system}>
        <DockPane storageKey="settling-collapsed" label="Inspector" icon="sliders" defaultCollapsed tabs={TABS} settling={<div data-testid="placeholder">WAIT</div>} />
    </ChakraProvider>);
    expect([screen.queryByTestId("placeholder"), container.querySelector("[data-collapsed]") !== null]).toEqual([null, true]);
});
