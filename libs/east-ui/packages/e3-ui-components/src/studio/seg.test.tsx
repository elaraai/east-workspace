/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * How a segment group's names stand in its row (#1961): equal segments while
 * the widest name fits each, each as wide as its own name while they all fit
 * side by side, else stacked — from what each segment needs and the room, and
 * again as the room changes.
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "@elaraai/east-ui-components";
import { SegStrip, segStanding } from "./seg.js";

describe("segStanding", () => {
    test("equal while the widest need, times how many, fits; own while every need and a pixel each fits; else stack", () => {
        // Five buckets — Day, Month, Qtr, Week, Year — whose widest needs 54.
        const buckets = [43, 54, 45, 48, 46];
        expect(segStanding(270, buckets)).toBe("equal");
        expect(segStanding(258, buckets)).toBe("own");
        // 236 + 5 for rounding.
        expect(segStanding(241, buckets)).toBe("own");
        expect(segStanding(240, buckets)).toBe("stack");
        // A part of a pixel is a whole one.
        expect(segStanding(4 * 70, [69.2, 70, 50, 40])).toBe("equal");
        expect(segStanding(4 * 70 - 1, [69.2, 70, 50, 40])).toBe("own");
    });

    test("with no room yet, or no segments, equal", () => {
        expect(segStanding(0, [40, 50])).toBe("equal");
        expect(segStanding(200, [])).toBe("equal");
    });
});

// ── A group laid out: the room and each name's width stubbed, its resize told ─

/** The group's `clientWidth`: the room inside its edge, its dividers included. */
let room = 0;
/** Each name's width, by its words. */
const NAMES: Readonly<Record<string, number>> = { Day: 27, Month: 38, Qtr: 29, Week: 32, Year: 30 };
const observers = new Set<() => void>();
const was = {
    client: Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth"),
    scroll: Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth"),
    observer: (globalThis as { ResizeObserver?: unknown }).ResizeObserver,
};

beforeAll(() => {
    Object.defineProperty(Element.prototype, "clientWidth", {
        configurable: true,
        get(this: Element) { return this.hasAttribute("data-seg-strip") ? room : 0; },
    });
    Object.defineProperty(Element.prototype, "scrollWidth", {
        configurable: true,
        get(this: Element) { return this.hasAttribute("data-seg-name") ? NAMES[this.textContent ?? ""] ?? 0 : 0; },
    });
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
        constructor(private readonly told: () => void) { observers.add(this.notify); }
        notify = () => this.told();
        observe() {}
        unobserve() {}
        disconnect() { observers.delete(this.notify); }
    };
});

afterAll(() => {
    if (was.client !== undefined) Object.defineProperty(Element.prototype, "clientWidth", was.client);
    if (was.scroll !== undefined) Object.defineProperty(Element.prototype, "scrollWidth", was.scroll);
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = was.observer;
});

afterEach(() => { cleanup(); observers.clear(); });

/** The group's standing, as its attributes say it. */
function standing(group: HTMLElement): string {
    return group.hasAttribute("data-stack") ? "stack" : group.hasAttribute("data-own") ? "own" : "equal";
}

describe("<SegStrip>", () => {
    test("stands equal, own or stacked by its room, and moves between them as it is resized", () => {
        // Five names, the widest Month's 38 + 16: equal needs 5 × 54 = 270 inside its four dividers; own, 236 and a pixel each.
        room = 270 + 4;
        const { container } = render(
            <ChakraProvider value={system}>
                <SegStrip label="Period" name="bucket" current="month" onPick={() => {}}
                    options={["Day", "Month", "Qtr", "Week", "Year"].map((name) => ({ key: name.toLowerCase(), label: name }))} />
            </ChakraProvider>,
        );
        const group = container.querySelector<HTMLElement>('[data-seg-strip="bucket"]')!;
        expect(standing(group)).toBe("equal");
        const resize = (to: number) => act(() => { room = to; for (const notify of observers) notify(); });
        resize(258 + 4);
        expect(standing(group)).toBe("own");
        resize(241 + 4);
        expect(standing(group)).toBe("own");
        resize(240 + 4);
        expect(standing(group)).toBe("stack");
        resize(300);
        expect(standing(group)).toBe("equal");
    });
});
