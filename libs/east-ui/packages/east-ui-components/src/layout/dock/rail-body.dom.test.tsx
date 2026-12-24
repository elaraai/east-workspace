/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * What a collapsed pane lists on its rail (#2092): the last thing on it, under
 * its label, there while the pane is collapsed alone. A press on a control in
 * it is the control's; a press beside one expands the pane, as the rail does.
 */
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { DockPane } from "./index.js";
afterEach(() => { cleanup(); localStorage.clear(); });

const pane = (collapsed: boolean, onPress: () => void) => (
    <ChakraProvider value={system}>
        <DockPane storageKey="listed" label="Lines" icon="truck" badge={2} detail="Tue 11" collapsed={collapsed} body={<div />}
            railBody={<><button type="button" onClick={onPress}>R-118</button><p>two more</p></>} />
    </ChakraProvider>
);

test("the rail's body is the last thing on it, drawn while the pane is collapsed alone", () => {
    const { container, rerender } = render(pane(true, vi.fn()));
    const body = container.querySelector<HTMLElement>("[data-dock-rail-body]")!;
    expect(body.previousElementSibling!.hasAttribute("data-dock-detail")).toBe(true);
    expect(body.nextElementSibling).toBeNull();
    rerender(pane(false, vi.fn()));
    expect(container.querySelector("[data-dock-rail-body]")).toBeNull();
});

test("a press on what it lists is that control's; one beside it expands the pane", () => {
    const onPress = vi.fn();
    const { container, getByText } = render(
        <ChakraProvider value={system}>
            <DockPane storageKey="pressed" label="Lines" defaultCollapsed body={<div />}
                railBody={<><button type="button" onClick={onPress}>R-118</button><p>two more</p></>} />
        </ChakraProvider>);
    fireEvent.click(getByText("R-118"));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-collapsed]")).not.toBeNull();
    fireEvent.click(getByText("two more"));
    expect(container.querySelector("[data-collapsed]")).toBeNull();
});
