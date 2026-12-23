/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The footer of a board of panels (#2093), over a small board made by hand
 * (`panels-chrome.test-utils.tsx`): each layout's legend in the board's words, what is
 * left out where the board cannot show it, and the loading line.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { optimiseRunningLine } from "@elaraai/east-ui-components";
import { LoadingReveal, type LoadingLineValue } from "@elaraai/east-ui-components/internal";
import type { LegendFooterProps } from "./footer.js";
import { PanelsHost, layOut, payloadOf, testBoard, themed, type BoardOptions } from "./panels-chrome.test-utils.js";
import { PanelsFooter } from "./panels-footer.js";

beforeEach(layOut);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

/** The footer of a board: its legend, each item's kind and words, and its text. */
function mount(options: BoardOptions = {}, line?: LoadingLineValue, optimise?: LegendFooterProps["optimise"]) {
    const { container } = render(themed(<LoadingReveal waiting={line?.kind === "loading"}>
        <PanelsHost options={options} payload={payloadOf(options)} made={testBoard()}>{board => <PanelsFooter board={board} line={line} optimise={optimise} />}</PanelsHost>
    </LoadingReveal>));
    return { container, legend: [...container.querySelectorAll("[data-allocation-legend]")].map(el => [el.getAttribute("data-allocation-legend"), el.textContent]) };
}
const labels = (options: BoardOptions) => { const { legend } = mount(options); cleanup(); return legend.map(([, text]) => text); };

describe("the Timeline's legend", () => {
    test("each kind's booking, an unsaved one, what lands that day, the stock before it and what is drawn, and the links", () => {
        expect(mount().legend).toEqual([
            ["booking", "Booking · transfer"], ["draft", "Unsaved"], ["load", "Today’s loads"], ["prior", "Stock on hand · drawn"], ["link", "Link"], ["draftLink", "Unsaved link"],
        ]);
    });
    test("nothing the board cannot show: what lands with no kind that lands, what is drawn with none that draws", () => {
        expect(labels({ kinds: ["outs"] })).toEqual(["Transfer", "Unsaved", "Stock on hand · drawn", "Link", "Unsaved link"]);
        expect(labels({ kinds: ["ins"] })).toEqual(["Booking", "Unsaved", "Today’s loads", "Stock on hand", "Link", "Unsaved link"]);
    });
    test("nothing unsaved on a board that is read only", () => {
        const settings = { readOnly: true };
        expect(labels({ settings })).toEqual(["Booking · transfer", "Today’s loads", "Stock on hand · drawn", "Link"]);
        expect(labels({ settings, layout: "table" })).toEqual(["Booking or rack", "Free · unallocated"]);
    });
    test("resources that keep no stock show the day's load, and their other jobs only where one has any", () => {
        expect(labels({ stocked: false })).toEqual(["Booking · transfer", "Unsaved", "Today's load", "Link", "Unsaved link"]);
    });
});

test("the Table's legend: a cell that holds something, an unsaved one and a free one", () => {
    const { container, legend } = mount({ layout: "table" });
    expect(legend).toEqual([["booking", "Booking or rack"], ["draft", "Unsaved"], ["empty", "Free · unallocated"]]);
    expect(container.querySelector("[data-allocation-footer]")!.getAttribute("data-allocation-footer")).toBe("table");
});

test("the loading line stands after the legend: a read that failed says why, with Retry", () => {
    const onRetry = vi.fn();
    const { container, legend } = mount({}, { kind: "failed", text: ["Couldn't read ", { strong: "Tue 11" }], short: "Couldn't read", reason: "the server took too long", onRetry });
    expect(legend).toHaveLength(6);
    expect(container.textContent).toContain("Couldn't read Tue 11");
    fireEvent.click(container.querySelector("button")!);
    expect(onRetry).toHaveBeenCalledTimes(1);
});

test("a run of the app's optimiser: its line stands in the loading line's place while it is out, and its highlight ends the legend with Elara change", () => {
    const failed: LoadingLineValue = { kind: "failed", text: ["Couldn't read ", { strong: "Tue 11" }], short: "Couldn't read", reason: "", onRetry: () => undefined };
    const { container } = mount({}, failed, { line: optimiseRunningLine("Tue 11", 3), legend: false });
    expect([container.textContent!.includes("Optimising Tue 11"), container.textContent!.includes("Couldn't read"), container.querySelector("[data-optimise-legend]")]).toEqual([true, false, null]);
    cleanup();
    expect(mount({}, undefined, { line: undefined, legend: true }).container.querySelector("[data-optimise-legend]")!.textContent).toBe("Elara change");
});
