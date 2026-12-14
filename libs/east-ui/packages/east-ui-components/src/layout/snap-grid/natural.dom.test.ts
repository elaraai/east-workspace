/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A tile's content's own size (`natural.ts`, L2): its height and its width are
 * read with the frame's let go, whatever it stands at, and put back. And a
 * page's room, read with the page let go: the page is out of the layout for
 * the read alone, and a box over it that the read brought back to its start
 * is where it stood again.
 */

import { afterEach, describe, expect, test } from "vitest";
import { AUTO_HEIGHT, contentHeight, contentWidth, pageLetGo } from "./natural.js";

/**
 * A frame laid out as a browser would: at its height; with none of its own, at
 * its box's 480; and — its height `auto` and its least height let go — at its
 * content's 212.
 */
function frameAt(style: { height?: string; minHeight?: string }): HTMLElement {
    const frame = document.createElement("div");
    frame.style.height = style.height ?? "";
    frame.style.minHeight = style.minHeight ?? "";
    Object.defineProperty(frame, "offsetHeight", {
        configurable: true,
        get: () => (frame.style.height === "auto" && frame.style.minHeight === "0px" ? 212
            : frame.style.height.endsWith("px") ? Number.parseFloat(frame.style.height) : 480),
    });
    document.body.append(frame);
    return frame;
}

afterEach(() => { document.body.replaceChildren(); });

describe("a tile's content's own height", () => {
    test("is its content's, not the height it has been given: a tile set to 480 reads 212, and stays set to 480", () => {
        const frame = frameAt({ height: "480px" });
        expect(contentHeight(frame)).toBe(212);
        expect([frame.style.height, frame.style.minHeight]).toEqual(["480px", ""]);
    });

    test("is its content's where its box stretches it: a frame with no height of its own, standing at 480, reads 212 and keeps none", () => {
        const frame = frameAt({});
        expect(frame.offsetHeight).toBe(480);
        expect(contentHeight(frame)).toBe(212);
        expect([frame.style.height, frame.style.minHeight]).toEqual(["", ""]);
    });

    test("is its content's where it is held to a least height: its least height is let go for the read, and put back", () => {
        const frame = frameAt({ minHeight: "240px" });
        expect(contentHeight(frame)).toBe(212);
        expect([frame.style.height, frame.style.minHeight]).toEqual(["", "240px"]);
    });

    test("marks the frame with auto-height while reading so bounded content measures at its true content height, and restores whether it was set", () => {
        const seen: boolean[] = [];
        const frame = document.createElement("div");
        frame.style.height = "240px";
        Object.defineProperty(frame, "offsetHeight", {
            configurable: true,
            get: () => {
                seen.push(frame.hasAttribute(AUTO_HEIGHT));
                return frame.hasAttribute(AUTO_HEIGHT) ? 400 : 1900;
            },
        });
        document.body.append(frame);
        expect(contentHeight(frame)).toBe(400);
        expect(seen).toEqual([true]);
        expect(frame.hasAttribute(AUTO_HEIGHT)).toBe(false);

        frame.setAttribute(AUTO_HEIGHT, "");
        expect(contentHeight(frame)).toBe(400);
        expect(frame.hasAttribute(AUTO_HEIGHT)).toBe(true);
    });
});

describe("a tile's content's own width", () => {
    test("is read at the width its content asks for, and the width it is drawn at is put back", () => {
        const frame = document.createElement("div");
        frame.style.width = "300px";
        frame.style.minWidth = "120px";
        Object.defineProperty(frame, "offsetWidth", {
            configurable: true,
            get: () => (frame.style.width === "max-content" && frame.style.minWidth === "0px" ? 164 : 300),
        });
        document.body.append(frame);
        expect(contentWidth(frame)).toBe(164);
        expect([frame.style.width, frame.style.minWidth]).toEqual(["300px", "120px"]);
    });
});

describe("a page's room, read with the page let go", () => {
    /** A host that scrolls a canvas that holds the page, as the builder's does. */
    function scrolled(): { host: HTMLElement; canvas: HTMLElement; page: HTMLElement } {
        const host = document.createElement("div");
        const canvas = document.createElement("div");
        const page = document.createElement("div");
        canvas.append(page);
        host.append(canvas);
        document.body.append(host);
        return { host, canvas, page };
    }

    test("the page is out of the layout for the read, and drawn as it was after it — a display of its own kept", () => {
        const { page } = scrolled();
        const seen: string[] = [];
        expect(pageLetGo(page, () => { seen.push(page.style.display); return 460; })).toBe(460);
        expect([seen, page.style.display]).toEqual([["none"], ""]);
        page.style.display = "grid";
        pageLetGo(page, () => { seen.push(page.style.display); });
        expect([seen, page.style.display]).toEqual([["none", "none"], "grid"]);
    });

    test("a box scrolled down the page, brought to its start as the room is read, is put back where it stood — down and across", () => {
        const { host, canvas, page } = scrolled();
        host.scrollTop = 243;
        host.scrollLeft = 17;
        document.documentElement.scrollTop = 1200;
        // As a browser does once the page gives its scrollers nothing to scroll.
        const room = pageLetGo(page, () => {
            host.scrollTop = 0;
            host.scrollLeft = 0;
            document.documentElement.scrollTop = 0;
            return { h: 627 };
        });
        expect(room).toEqual({ h: 627 });
        expect([host.scrollTop, host.scrollLeft, document.documentElement.scrollTop]).toEqual([243, 17, 1200]);
        expect(canvas.scrollTop).toBe(0);
        document.documentElement.scrollTop = 0;
    });

    test("a box at its start, and one the read left where it stood, is not written", () => {
        const { host, canvas, page } = scrolled();
        host.scrollTop = 243;
        const written: string[] = [];
        for (const [name, el] of [["host", host], ["canvas", canvas]] as const) {
            let top = el.scrollTop;
            Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { written.push(`${name}=${v}`); top = v; } });
        }
        pageLetGo(page, () => undefined);
        expect([written, host.scrollTop]).toEqual([[], 243]);
    });

    test("a scrolled descendant inside the page (e.g. a virtualized table viewport) is also restored after display: none (#1986)", () => {
        const { page } = scrolled();
        const scroller = document.createElement("div");
        scroller.setAttribute("data-table-scroll", "");
        page.append(scroller);
        scroller.scrollTop = 360;
        scroller.scrollLeft = 48;
        pageLetGo(page, () => {
            // Simulate Chromium resetting descendant scroll offsets when an ancestor is hidden via display: none.
            scroller.scrollTop = 0;
            scroller.scrollLeft = 0;
            return { h: 600 };
        });
        expect([scroller.scrollTop, scroller.scrollLeft]).toEqual([360, 48]);
    });
});
