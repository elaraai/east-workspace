/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A builder's toolbar laid out for a jsdom that lays nothing out: what the
 * checks every builder runs of its toolbar stand their widths on
 * (`search-left-out.test-utils.ts`, `toolbar-items.test-utils.ts`), on e3
 * itself (test use).
 *
 * {@link layOut} lays the page out with what a check says of an element in
 * place of what the harness measures — or of jsdom's own measures, where the
 * harness measures nothing (the Plan's, the Sheet's, the Flowchart's) — and
 * tells the page's watchers of it as a resize does. The widths are stand-ins
 * and go with the test, as every measure does. {@link rowOf} reads the row as
 * it lists itself, {@link shownOf} the items it draws, and {@link phone}
 * whether the builder's frame is in its phone's form.
 *
 * @packageDocumentation
 */

import { vi } from "vitest";
import { slot, width } from "../e3-web-mount.test-utils.js";

/** A desktop's main, as the harness lays it before each test. */
export const DESKTOP = 900;
/** A desktop's frame: what a frame measured at a phone's width is measured at again, a frame keeping what it last measured. */
export const DESKTOP_FRAME = 1200;
/** A phone's frame: the builder's frame, and its main, at a phone's width. */
export const PHONE = 390;
/** Each toolbar item, in whatever form it shows, as the row's floor lays it and a desktop's does. */
export const ITEM = 60;
/** The row at its floor: narrower than its items in any form. */
export const FLOOR_ROW = 200;

/**
 * A box of a width, 28px tall, at the page's corner.
 *
 * @param px - Its width
 * @returns The box
 */
export const box = (px: number): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: px, bottom: 28, width: px, height: 28, toJSON() {} }) as DOMRect;

/** An element's box, as it is measured. */
type Measure = (this: Element) => DOMRect;

/** What each test's measures were before a layout here was laid over them, by the measure's spy: the harness's own, or jsdom's. */
const measuredBefore = new WeakMap<object, Measure>();

/**
 * Lays the page out with what `over` says of an element in place of what the harness measures — or of jsdom's own
 * measures, where the harness measures nothing — tells the page's watchers of it as a resize does, main `main` px wide,
 * and settles. Each layout replaces the last: it lies over the measures as they were before the first.
 *
 * @param over - An element's box, where the layout says one; `undefined` for any other
 * @param main - Main's width, in px
 */
export async function layOut(over: (el: Element) => DOMRect | undefined, main: number): Promise<void> {
    const rect = Element.prototype.getBoundingClientRect;
    const spy = vi.isMockFunction(rect) ? vi.mocked(rect) : vi.spyOn(Element.prototype, "getBoundingClientRect");
    const base = measuredBefore.get(spy) ?? spy.getMockImplementation() ?? rect;
    measuredBefore.set(spy, base);
    spy.mockImplementation(function (this: Element) { return over(this) ?? base.call(this); });
    await width(main);
}

/** A phone's frame: the builder's frame 390px wide, and its main. */
export const atPhone = () => layOut((el) => (el.hasAttribute("data-builder-frame") ? box(PHONE) : undefined), PHONE);

/**
 * Whether the builder's frame is in its phone's form.
 *
 * @param container - What the builder rendered into
 * @returns Whether it is
 */
export const phone = (container: HTMLElement) => container.querySelector("[data-builder-frame][data-phone]") !== null;

/**
 * The toolbar's row as it lists itself: its items in order, by key — those it hides too — and its ladder's and its
 * floor's steps, in order.
 *
 * @param container - What the builder rendered into
 * @returns The row's lists
 * @throws {Error} When the builder's toolbar draws no row
 */
export function rowOf(container: HTMLElement): { items: string[]; ladder: string[]; floor: string[] } {
    const row = slot(container, "toolbar").querySelector("[data-toolbar]");
    if (row === null) throw new Error("the builder's toolbar draws no row");
    const steps = (name: string) => (row.getAttribute(name) ?? "").split(" ").filter((step) => step !== "");
    return {
        items: (row.getAttribute("data-toolbar-state") ?? "").split(";").map((item) => item.split("=")[0]!),
        ladder: steps("data-toolbar-ladder"),
        floor: steps("data-toolbar-floor"),
    };
}

/**
 * The items the toolbar's row draws, in the row's order, by key: those it hides are not among them.
 *
 * @param container - What the builder rendered into
 * @returns Each drawn item's key
 */
export const shownOf = (container: HTMLElement): string[] =>
    [...slot(container, "toolbar").querySelectorAll("[data-toolbar] > [data-toolbar-item]")].map((item) => item.getAttribute("data-toolbar-item") ?? "");
