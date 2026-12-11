/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A tile's content's own size (`natural.ts`, L2): its height and its width are
 * read with the frame's let go, whatever it stands at, and put back.
 */

import { afterEach, describe, expect, test } from "vitest";
import { AUTO_HEIGHT, contentHeight, contentWidth } from "./natural.js";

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
