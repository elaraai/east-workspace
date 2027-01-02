/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * The strip of colours to choose one of (`swatches.tsx`), a Studio series' and
 * Colour by's: each choice named by its words or its tooltip, the one that is
 * on said so, and a press of it telling nothing.
 */

import { ChakraProvider } from "@chakra-ui/react";
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { system } from "@elaraai/east-ui-components";
import { SwatchStrip, type SwatchChoice } from "./swatches.js";

afterEach(cleanup);

const CHOICES: readonly SwatchChoice[] = [
    { key: "auto", token: undefined, words: "Auto", on: false }, { key: "accent.teal", token: "accent.teal", label: "Teal", on: true },
    { key: "accent.pink", token: "accent.pink", label: "Pink", on: false }, { key: "custom", token: "fg.muted", words: "Custom", on: false },
];
const drawn = (onPick: (key: string) => void) =>
    render(<ChakraProvider value={system}><SwatchStrip label="Colour" shape="square" choices={CHOICES} onPick={onPick} data-colors="" /></ChakraProvider>);

test("each choice is a button by its name, in its theme colour, the one that is on pressed", () => {
    drawn(() => undefined);
    const strip = screen.getByRole("group", { name: "Colour" });
    expect(strip.hasAttribute("data-colors")).toBe(true);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((one) => [one.getAttribute("aria-label") ?? one.textContent, one.getAttribute("aria-pressed"), one.getAttribute("data-state")])).toEqual([
        ["Auto", "false", "off"], ["Teal", "true", "on"], ["Pink", "false", "off"], ["Custom", "false", "off"],
    ]);
    expect(buttons.map((one) => one.querySelector<HTMLElement>("[data-token]")?.style.getPropertyValue("--swatch-color"))).toEqual([
        undefined, expect.stringMatching(/^var\(.*accent-teal\)$/), expect.stringMatching(/^var\(.*accent-pink\)$/), expect.stringMatching(/^var\(.*fg-muted\)$/),
    ]);
});

test("a press tells the choice, and one of the choice that is on tells nothing", () => {
    const onPick = vi.fn();
    drawn(onPick);
    fireEvent.click(screen.getByRole("button", { name: "Teal" }));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Pink" }));
    fireEvent.click(screen.getByRole("button", { name: "Auto" }));
    expect(onPick.mock.calls).toEqual([["accent.pink"], ["auto"]]);
});
