/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A page for bounded frames of rows (`virtual-rows.tsx`) to scroll in, under
 * jsdom, which lays nothing out: a frame has a view, its content the height
 * its rows' box is given, its scroll is held to it, and a scroll — the user's,
 * the frame's own, or content that shrank under it — sends its event a frame
 * later. As in Chrome, no element is laid out taller than {@link TALLEST}.
 */

import { act } from "@testing-library/react";
import { vi } from "vitest";

/** The tallest element Chrome lays out, px. */
export const TALLEST = 33_554_432;

/** The bounded frames of a page. */
const FRAMES = '[data-virtual-rows="bounded"]';

/** The page, and its clock. */
export interface ScrollingPage {
    /** The next frame: the scroll events still to come, then the frame's time. */
    frame(): void;
    /** The scroll comes to rest, and what that moves is heard. */
    rest(): void;
    /** The user moves a frame's scroll to a place: the scrollbar's thumb dragged there, or the wheel turned that far. */
    scroll(el: HTMLElement, top: number): void;
    /** Puts jsdom, and the clock, back. */
    leave(): void;
}

/**
 * Lays jsdom's page out, under a fake clock.
 *
 * @param viewHeight - Each frame's view, px
 * @param rowHeight - Each mounted row, px
 * @returns The page
 */
export function scrollingPage(viewHeight: number, rowHeight: number): ScrollingPage {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const proto = HTMLElement.prototype;
    /** Where each frame was scrolled to, and where its last scroll event said it was. */
    const tops = new WeakMap<Element, number>();
    const heard = new WeakMap<Element, number>();
    const isFrame = (el: Element) => el.matches(FRAMES);
    const reach = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.clientHeight);

    const layout: Record<string, PropertyDescriptor> = {
        offsetHeight: { get(this: HTMLElement) { return this.hasAttribute("data-index") ? rowHeight : isFrame(this) ? viewHeight : 0; } },
        clientHeight: { get(this: HTMLElement) { return isFrame(this) ? viewHeight : 0; } },
        scrollHeight: {
            get(this: HTMLElement) {
                const rows = this.querySelector<HTMLElement>("[data-virtual-extent]");
                return rows === null ? 0 : Math.min(TALLEST, Number.parseFloat(rows.style.height));
            },
        },
        scrollTop: {
            get(this: HTMLElement) { return Math.min(tops.get(this) ?? 0, reach(this)); },
            set(this: HTMLElement, to: number) { tops.set(this, Math.max(0, Math.min(to, reach(this)))); },
        },
        scrollTo: { value(this: HTMLElement, { top }: ScrollToOptions) { if (top !== undefined) this.scrollTop = top; } },
        getBoundingClientRect: {
            value(this: HTMLElement) {
                const height = this.offsetHeight;
                return { x: 0, y: 0, top: 0, left: 0, right: 0, width: 0, height, bottom: height, toJSON: () => ({}) };
            },
        },
    };
    const kept = Object.keys(layout).map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
    for (const [name, descriptor] of Object.entries(layout)) Object.defineProperty(proto, name, { configurable: true, ...descriptor });

    const frame = () => act(() => {
        for (const el of document.querySelectorAll(FRAMES)) {
            if (el.scrollTop === (heard.get(el) ?? 0)) continue;
            heard.set(el, el.scrollTop);
            el.dispatchEvent(new Event("scroll"));
        }
        vi.advanceTimersByTime(16);
    });
    return {
        frame,
        rest: () => {
            act(() => { vi.advanceTimersByTime(400); });
            for (let i = 0; i < 3; i++) frame();
            act(() => { vi.advanceTimersByTime(400); });
        },
        scroll: (el, top) => {
            el.scrollTop = top;
            frame();
        },
        leave: () => {
            vi.useRealTimers();
            for (const [name, descriptor] of kept) {
                if (descriptor === undefined) Reflect.deleteProperty(proto, name);
                else Object.defineProperty(proto, name, descriptor);
            }
        },
    };
}
