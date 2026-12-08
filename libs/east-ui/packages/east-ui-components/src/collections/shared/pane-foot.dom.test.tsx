/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The foot under a list in a builder's pane (east-workspace#1844, A6-9): what
 * the list hides and its Show all as one note — the host's words, then the
 * action, a button in the note's line that brings everything back in one
 * step, its tooltip where its host gives one — and a host's own notes; each
 * part carrying the data attributes its host marks it with.
 */
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { PaneFoot, PaneFootHidden, PaneFootNote } from "./pane-foot.js";
afterEach(() => { cleanup(); });

test("what a list hides reads as one note, its Show all a button in its line that acts once a press; its tooltip only where given", () => {
    const onAction = vi.fn();
    const { container, rerender } = render(<ChakraProvider value={system}>
        <PaneFoot data-host-foot=""><PaneFootHidden note="3 hidden" action="Show all" onAction={onAction} title="Show all columns" /></PaneFoot>
    </ChakraProvider>);
    const foot = container.querySelector<HTMLElement>("[data-pane-foot]")!;
    expect([foot.hasAttribute("data-host-foot"), foot.textContent]).toEqual([true, "3 hidden · Show all"]);
    const action = within(foot).getByRole("button", { name: "Show all" });
    expect([action.getAttribute("type"), action.title]).toEqual(["button", "Show all columns"]);
    fireEvent.click(action);
    expect(onAction).toHaveBeenCalledTimes(1);
    rerender(<ChakraProvider value={system}>
        <PaneFoot><PaneFootHidden note="3 hidden" action="Show all" onAction={onAction} /></PaneFoot>
    </ChakraProvider>);
    expect(within(container.querySelector<HTMLElement>("[data-pane-foot]")!).getByRole("button", { name: "Show all" }).hasAttribute("title")).toBe(false);
});

test("a host's notes stand side by side in one foot, each with the attributes its host marks it with", () => {
    const { container } = render(<ChakraProvider value={system}>
        <PaneFoot data-index-notes="">
            <PaneFootNote data-index-note="">Zone A holds more racks than the tab lists</PaneFootNote>
            <PaneFootNote data-index-note="">12 more matches</PaneFootNote>
        </PaneFoot>
    </ChakraProvider>);
    const foot = container.querySelector<HTMLElement>("[data-pane-foot][data-index-notes]")!;
    expect([...foot.querySelectorAll("[data-index-note]")].map((note) => [note.tagName, note.textContent]))
        .toEqual([["SPAN", "Zone A holds more racks than the tab lists"], ["SPAN", "12 more matches"]]);
});
