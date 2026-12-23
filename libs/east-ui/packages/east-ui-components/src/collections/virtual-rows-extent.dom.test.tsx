/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A bounded frame of rows taller than a browser lays an element out: every row
 * is reached, by the scrollbar, by the wheel and by a request, and a scroll
 * moves the rows by as much as it moved. The arithmetic is proved in
 * `scroll-extent.test.ts`; here the frame draws by it, in a page that holds an
 * element's height as Chrome does (`scrolling-page.test-utils.ts`).
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../theme/index.js";
import { TALLEST, scrollingPage, type ScrollingPage } from "./scrolling-page.test-utils.js";
import { VirtualRows, type VirtualRowsProps } from "./virtual-rows.js";

const ROW_H = 32;
const VIEW_H = 608;
/** Rows twice as tall as the tallest element. */
const COUNT = 2_050_000;
/** The first row of the view that ends on the last. */
const LAST_VIEW = COUNT - VIEW_H / ROW_H;

let page: ScrollingPage;
beforeEach(() => { page = scrollingPage(VIEW_H, ROW_H); });
afterEach(() => {
    cleanup();
    page.leave();
});

type Asked = Partial<Pick<VirtualRowsProps, "count" | "measureRows" | "getItemKey" | "scrollToIndex" | "scrollAlign" | "restoreAnchor" | "onAnchorChange">>;
const draw = (asked: Asked) => (
    <ChakraProvider value={system}>
        <VirtualRows height={`${VIEW_H}px`} maxHeight={undefined} count={COUNT} estimateSize={() => ROW_H} measureRows={false} overscan={4}
            renderRow={(i) => <div>row {i}</div>} {...asked} />
    </ChakraProvider>
);

function mount(asked: Asked = {}) {
    const view = render(draw(asked));
    const el = view.container.querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    const placeOf = (of: HTMLElement) => Number(/translateY\((-?[\d.e+]+)px\)/.exec(of.style.transform)?.[1] ?? Number.NaN);
    return {
        el,
        ask: (next: Asked) => { view.rerender(draw(next)); },
        /** The rows the view shows, and where each starts, px under the view's top. */
        shown: (): Map<number, number> => {
            const boxes = [...el.querySelectorAll<HTMLElement>("[data-index]")];
            const at = boxes.map((box, i): readonly [number, number] => [Number(box.dataset["index"]),
                (Number.isNaN(placeOf(box)) ? placeOf(box.parentElement!) + i * ROW_H : placeOf(box)) - el.scrollTop]);
            return new Map(at.filter(([, top]) => top > -ROW_H && top < VIEW_H));
        },
        drag: (to: number) => { page.scroll(el, to); },
        wheel: (by: number) => { page.scroll(el, el.scrollTop + by); },
        /** How far the element scrolls. */
        last: () => el.scrollHeight - el.clientHeight,
    };
}

/** What a view shows whose top is row `first`. */
const from = (first: number): Map<number, number> =>
    new Map(Array.from({ length: VIEW_H / ROW_H }, (_, i) => [first + i, i * ROW_H]));

describe.each([["fixed", false], ["measured", true]] as const)("a bounded frame of %s rows taller than a browser's tallest element", (_name, measureRows) => {
    test("the scrollbar's end is the last row's, and its start the first's", () => {
        const { el, shown, drag, last } = mount({ measureRows });
        expect(COUNT * ROW_H).toBeGreaterThan(TALLEST);
        expect(shown()).toEqual(from(0));
        drag(last());
        expect(shown()).toEqual(from(LAST_VIEW));
        page.rest();
        expect(shown(), "and at rest").toEqual(from(LAST_VIEW));
        expect(el.scrollTop).toBe(last());
        drag(0);
        expect(shown()).toEqual(from(0));
    });

    test("the wheel moves the rows by as much as it turned, wherever they are, and a rest moves none of them", () => {
        const { el, shown, drag, wheel, last } = mount({ measureRows });
        for (const share of [0.02, 0.4, 0.9]) {
            drag(Math.round(last() * share));
            page.rest();
            const [first, under] = [...shown()][0]!;
            let turned = 0;
            for (const by of [100, 100, -300, 600, 7]) {
                wheel(by);
                turned += by;
                const at = first * ROW_H - under + turned;
                expect(shown().get(Math.ceil(at / ROW_H)), `at ${share}, turned ${turned}`).toBe(Math.ceil(at / ROW_H) * ROW_H - at);
            }
            // Turned on and on, further than the thumb can follow, and then left
            for (let i = 0; i < 40; i++) wheel(1_000);
            const [before, thumb] = [shown(), el.scrollTop];
            expect(before.size).toBeGreaterThanOrEqual(VIEW_H / ROW_H);
            page.rest();
            expect(shown(), `at ${share}, at rest`).toEqual(before);
            // Away from the ends the thumb is put right, unseen
            if (share === 0.4) expect(el.scrollTop).not.toBe(thumb);
        }
    });

    test("wheeled back from a drag to near the top, the first row is reached", () => {
        const { shown, drag, wheel } = mount({ measureRows });
        drag(40_000);
        for (let i = 0; i < 45; i++) wheel(-1_000);
        expect(shown()).toEqual(from(0));
    });

    test("a request brings in any row, the last among them, and a scroll's rest is said by the row it is on", () => {
        const anchors: { index: number; offset: number }[] = [];
        const onAnchorChange = (at: { index: number; offset: number }) => { anchors.push(at); };
        for (const keyed of [{}, { getItemKey: (i: number) => `row-${i}` }]) {
            const { shown, ask, wheel } = mount({ measureRows, ...keyed });
            for (const [index, first] of [[COUNT - 1, LAST_VIEW], [1_234_567, 1_234_567], [3, 3]] as const) {
                ask({ measureRows, ...keyed, scrollToIndex: index, scrollAlign: "start" });
                expect(shown(), `row ${index}, in the commit that asks for it`).toEqual(from(first));
                page.rest();
                expect(shown(), `row ${index}, at rest`).toEqual(from(first));
            }
            ask({ measureRows, ...keyed, onAnchorChange, restoreAnchor: { index: 1_800_000, offset: 10 } });
            expect(shown().get(1_800_001)).toBe(ROW_H - 10);
            page.frame();
            wheel(5);
            page.rest();
            expect(anchors.at(-1)).toEqual({ index: 1_800_000, offset: 15 });
            cleanup();
        }
    });

    test("rows gone from under the view leave it on their new end, and rows come below it on the same rows", () => {
        const { el, shown, drag, last, ask } = mount({ measureRows });
        drag(last());
        // A few of them go, and then nearly all
        for (const count of [COUNT - 1_000, 500]) {
            ask({ measureRows, count });
            page.frame();
            expect(shown()).toEqual(from(count - VIEW_H / ROW_H));
            expect(el.scrollTop).toBe(last());
        }
        ask({ measureRows, count: COUNT });
        page.frame();
        page.rest();
        expect(shown()).toEqual(from(500 - VIEW_H / ROW_H));
    });
});
