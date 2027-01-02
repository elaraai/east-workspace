/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Whether something is late (`late.ts`), over every order of its beginning, its moving on, its end and time that passes:
 * it is late exactly when it has been waited for, without moving on, for the whole of `LATE_MS`, and no longer.
 */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATE_MS, useLate } from "./late.js";

const MOVES = ["it is waited for", "it ends", "it moves on", "four tenths of the time pass", "it is drawn again"] as const;
type Move = (typeof MOVES)[number];
const DEPTH = 7;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** What was made of some moves: whether it is late at the end, and whether it should be. */
function after(moves: readonly Move[]): { readonly late: boolean; readonly should: boolean } {
    let [waiting, moved, now, since] = [false, 0, 0, 0];
    const hook = renderHook(({ waiting, moved }) => useLate(waiting, moved), { initialProps: { waiting, moved } });
    for (const move of moves) {
        switch (move) {
            case "it is waited for": if (!waiting) since = now; waiting = true; break;
            case "it ends": waiting = false; break;
            case "it moves on": moved++; since = now; break;
            case "four tenths of the time pass": now += LATE_MS * 0.4; act(() => { vi.advanceTimersByTime(LATE_MS * 0.4); }); break;
            case "it is drawn again": break;
        }
        hook.rerender({ waiting, moved });
    }
    const late = hook.result.current;
    hook.unmount();
    expect(vi.getTimerCount()).toBe(0);
    return { late, should: waiting && now - since >= LATE_MS };
}

describe("useLate", () => {
    it("is late exactly when it was waited for, without moving on, for the whole time: every order", () => {
        let [orders, late] = [0, 0];
        const walk = (moves: readonly Move[]): void => {
            const found = after(moves);
            orders++;
            if (found.late) late++;
            expect(found.late, moves.join(", ")).toBe(found.should);
            if (moves.length < DEPTH) for (const move of MOVES) if (move !== "it is drawn again" || moves.at(-1) !== move) walk([...moves, move]);
        };
        walk(["it is waited for"]);
        expect(orders).toBeGreaterThan(10_000);
        expect(late).toBeGreaterThan(10);
    });
});
