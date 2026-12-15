/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A tile's resize is its pointer's (`../../pointer/follow-pointer.ts`, the rule
 * every gesture is held to): the handle's press begins it, that pointer's moves
 * alone snap it, and it ends once — landed by that pointer's release, or let go
 * of, landing nothing, as the browser takes the pointer back, as a mouse moves
 * with its button no longer held, as the window loses the page, and at Esc.
 *
 * - Another pointer's move and lift over the handle neither snap the tile nor
 *   land the resize.
 * - A resize let go of leaves no preview standing, and no later pointer over
 *   the handle resizes the tile.
 * - A resize whose handle goes under it — the host lets go of the selection,
 *   and the handles with it — still ends as its pointer lifts: nothing is left
 *   following a pointer, and no tile is left drawn at a size it does not have.
 */

import { expect, test } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { variant } from "@elaraai/east";
import { boxOf, canvasTestSetup, clickTile, fixedOf, key, mountSnapGrid, pageEl, selectedTile, settle, shareOf, tileEl, tileOf, type EditingSnapGrid } from "./snap-grid-editing.test-utils.js";

canvasTestSetup();

type Sent = "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel";
/** Whether a pointer's button is held as an event of it is sent: from its press, through its moves. */
const held = (type: Sent): number => (type === "pointerDown" || type === "pointerMove" ? 1 : 0);
/** A finger's event, where it lands: on the handle, or wherever the page hears it. */
const finger = (type: Sent, on: Element | Window, pointerId: number, clientX = 0) =>
    act(async () => { fireEvent[type](on, { pointerId, pointerType: "touch", isPrimary: pointerId === 3, button: 0, buttons: held(type), clientX, clientY: 0 }); });
/** A mouse's event. */
const mouse = (type: Sent, on: Element | Window, clientX: number, buttons = held(type)) =>
    act(async () => { fireEvent[type](on, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointerMove" ? -1 : 0, buttons, clientX, clientY: 0 }); });

/** A tile's width as drawn, its gap in it. */
const widthOf = (c: HTMLElement, key: string): number => boxOf(c, key).w;

/** The page mounted and the trend — 600 px of the page's 1000 — selected: its right-edge handle. */
async function open(): Promise<{ canvas: EditingSnapGrid; c: HTMLElement; handle: () => HTMLElement | null }> {
    const canvas = await mountSnapGrid();
    const c = canvas.container;
    await clickTile(c, "trend");
    return { canvas, c, handle: () => tileEl(c, "trend").querySelector<HTMLElement>('[data-handle="span"]') };
}

test("another pointer's move and lift over the handle neither snap the tile nor land the resize; its own pointer's lift lands it, one gesture", async () => {
    const { canvas, c, handle } = await open();
    await finger("pointerDown", handle()!, 3);
    await finger("pointerMove", handle()!, 3, 200);
    expect(widthOf(c, "trend")).toBe(800);
    // Another finger passes over the handle, and lifts there.
    await finger("pointerMove", handle()!, 9, 100);
    await finger("pointerUp", handle()!, 9, 100);
    await settle();
    expect([widthOf(c, "trend"), canvas.patches.length]).toEqual([800, 0]);
    // Its own goes on, and lifts: the resize lands where it stood.
    await finger("pointerMove", handle()!, 3, 100);
    await finger("pointerUp", handle()!, 3, 100);
    await settle();
    expect([widthOf(c, "trend"), canvas.patches.map((p) => p.label)]).toEqual([700, ["Resize Revenue trend"]]);
});

test("a resize is let go of, landing nothing, as the browser takes its pointer back, as a mouse moves with its button no longer held, as the window loses the page and at Esc — the tile drawn as it was, and no later pointer over the handle resizing it", async () => {
    const { canvas, c, handle } = await open();
    const ends: readonly (readonly [string, "finger" | "mouse", () => Promise<void>])[] = [
        ["taken back", "finger", () => finger("pointerCancel", handle()!, 3)],
        ["no button held", "mouse", () => mouse("pointerMove", handle()!, 700, 0)],
        ["the window lost", "finger", () => act(async () => { fireEvent.blur(window); })],
        ["Esc", "mouse", () => key(c, { key: "Escape" }, "trend")],
    ];
    for (const [how, by, end] of ends) {
        if (by === "finger") {
            await finger("pointerDown", handle()!, 3);
            await finger("pointerMove", handle()!, 3, 200);
        } else {
            await mouse("pointerDown", handle()!, 0);
            await mouse("pointerMove", handle()!, 200);
        }
        expect(widthOf(c, "trend"), how).toBe(800);
        await end();
        // Let go: the tile as it was, still selected, nothing recorded.
        expect([widthOf(c, "trend"), selectedTile(c), canvas.patches.length], how).toEqual([600, "trend", 0]);
        // Its pointer's later moves and lift, and another's, resize nothing.
        await finger("pointerMove", handle()!, 3, 300);
        await mouse("pointerMove", handle()!, 300);
        await finger("pointerUp", handle()!, 3, 300);
        await mouse("pointerUp", handle()!, 300);
        await settle();
        expect([widthOf(c, "trend"), canvas.patches.length], how).toEqual([600, 0]);
    }
});

test("a resize whose handle goes under it — the host lets go of the selection — still ends as its pointer lifts: it lands, and no preview is left standing", async () => {
    const { canvas, c, handle } = await open();
    await finger("pointerDown", handle()!, 3);
    await finger("pointerMove", handle()!, 3, 200);
    expect(widthOf(c, "trend")).toBe(800);
    // The host deselects: the tile's handles go, the pressed one among them.
    await canvas.hostSelects(null);
    expect(handle()).toBeNull();
    // The finger lifts, wherever the page hears it: the resize lands, one gesture.
    await finger("pointerUp", window, 3, 200);
    await settle();
    expect([widthOf(c, "trend"), canvas.patches.map((p) => p.label)]).toEqual([800, ["Resize Revenue trend"]]);
    // Undone, the tile is as it was: what it drew was the draft, never a preview left behind.
    await key(c, { key: "z", ctrlKey: true }, "trend");
    expect(widthOf(c, "trend")).toBe(600);
});

test("SnapGridEditor preserves scrollTop and avoids pageLetGo during virtual-scroll mutations inside [data-table-scroll] (#1986)", async () => {
    const canvas = await mountSnapGrid({
        seed: [
            tileOf("records", "Records", shareOf(100), fixedOf(320)),
            tileOf("autoTable", "Auto table", shareOf(100), variant("content", null)),
        ],
        renderContent: (cell) => (
            <div>
                <div data-table-scroll="" data-testid={`ed-scroll-${cell.key}`}>
                    <div data-testid={`ed-rows-${cell.key}`} />
                </div>
            </div>
        ),
    });
    const c = canvas.container;
    const rows = pageEl(c);
    const fixedScroller = c.querySelector<HTMLElement>('[data-testid="ed-scroll-records"]')!;
    const autoScroller = c.querySelector<HTMLElement>('[data-testid="ed-scroll-autoTable"]')!;
    const fixedRows = c.querySelector<HTMLElement>('[data-testid="ed-rows-records"]')!;
    const autoRows = c.querySelector<HTMLElement>('[data-testid="ed-rows-autoTable"]')!;

    let hiddenCount = 0;
    const styleProto = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, "display");
    let curDisplay = rows.style.display;
    Object.defineProperty(rows.style, "display", {
        configurable: true,
        get: () => curDisplay,
        set: (val: string) => {
            if (val === "none") hiddenCount += 1;
            curDisplay = val;
            styleProto?.set?.call(rows.style, val);
        },
    });

    fixedScroller.scrollTop = 240;
    autoScroller.scrollTop = 180;

    await act(async () => {
        const r1 = document.createElement("div");
        r1.textContent = "row-20";
        fixedRows.append(r1);
        const r2 = document.createElement("div");
        r2.textContent = "row-40";
        autoRows.append(r2);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });

    expect(hiddenCount).toBe(0);
    expect(fixedScroller.scrollTop).toBe(240);
    expect(autoScroller.scrollTop).toBe(180);
}, 30_000);
