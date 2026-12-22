/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * What a React host sets on `EastChakraPlan` and no payload carries: its links
 * always drawn, its columns beside the rows' names, the ruler's caption and an
 * instant's text — and that a Plan given none of them draws as it does without.
 */

import { describe, test, expect, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { variant, some, none } from "@elaraai/east";
import { PlanPayloadType } from "@elaraai/e3-ui/internal";
import { system } from "@elaraai/east-ui-components";
import { EastChakraPlan, type EastChakraPlanProps, type PlanColumn, type PlanRootValue } from "./index.js";
import { planColumnsWidth } from "./columns.js";
import type { PlanWireRow } from "./model.js";
import type { PlanInstantValue } from "./instant.js";
import { planScale, withTickText } from "./scale.js";
import { oneBlock, rowId, rowSel, testKeyOf } from "./plan.test-utils.js";

const restores: (() => void)[] = [];
afterEach(() => {
    cleanup();
    localStorage.clear();
    for (const restore of restores.splice(0)) restore();
});

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const at = (n: number): PlanInstantValue => variant("number", n) as PlanInstantValue;

/** A row of one run, minutes apart on the number axis. */
const row = (key: string, start: number, end: number): PlanWireRow => ({
    id: rowId(key), parent: none,
    gutter: { label: key, id: true, sub: none, value: none, meta: none, stacked: false, swatches: [] },
    kind: variant("span", {
        runs: [{ key: "run", start: at(start), end: at(end), label: "", quantity: none, state: variant("actual", null), status: none, moved: none, icon: none, locked: none }],
        decisions: [], ports: [], rollup: none,
    }),
    collapsed: false, pinned: false, height: none, status: none, expand: none,
} as unknown as PlanWireRow);

const link = (from: string, to: string, run = "run") => ({
    key: `${from}>${to}`, from: { row: rowId(from), run: "run" }, to: { row: rowId(to), run }, quantity: none,
});

const root = (rows: PlanWireRow[], links: unknown[], height?: string): PlanRootValue => ({
    rows: variant("inline", oneBlock(rows)), links,
    axis: variant("number", { window: some({ min: 0, max: 10 }), step: 2, now: none, format: none, bounds: none }),
    grain: none, popover: none, hover: none, expandRender: none, expandGutter: none, editing: none, pick: none, slice: none, nested: none,
    footer: [], id: none, sources: [], canDrop: none, onSelect: none, onElementClick: none, onGroupToggle: none, onGrainChange: none, ui: none,
    style: height === undefined ? none : some({ height: some(height), maxHeight: none, density: none, gutterWidth: none }),
} as unknown as PlanRootValue);

const plan = (value: PlanRootValue, props: Partial<EastChakraPlanProps> = {}) => (
    <ChakraProvider value={system}><EastChakraPlan value={value} storageKey="host" {...props} /></ChakraProvider>
);

/** jsdom lays nothing out: the ribbon layer its width, and a bounded frame its view. */
function layOut(width: number, viewport = 0): void {
    const stubs: Record<string, (el: HTMLElement) => number> = {
        clientWidth: (el) => (el.hasAttribute("data-plan-ribbons") ? width : 0),
        clientHeight: (el) => (el.getAttribute("data-virtual-rows") === "bounded" ? viewport : 0),
        offsetHeight: (el) => (el.getAttribute("data-virtual-rows") === "bounded" ? viewport : 0),
    };
    for (const [name, get] of Object.entries(stubs)) {
        const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
        Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: HTMLElement) { return get(this); } });
        restores.push(() => {
            if (was !== undefined) Object.defineProperty(HTMLElement.prototype, name, was);
            else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
        });
    }
}

const ROWS = [row("a", 0, 2), row("b", 3, 5), row("c", 6, 8), row("d", 0, 1)];
const LINKS = [link("a", "b"), link("b", "c")];

const drawn = (container: HTMLElement) => [...container.querySelectorAll("[data-link-key]")].map((el) => el.getAttribute("data-link-key"));
const shownRows = (container: HTMLElement) => [...container.querySelectorAll("[data-plan-row]")].map((el) => testKeyOf(el.getAttribute("data-plan-row")!));
const gutterOf = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-plan-body]")!.style.getPropertyValue("--plan-gutter-w");

describe("a Plan with none of a host's props", () => {
    test("draws no link at rest, no column, and its own caption and ticks", () => {
        layOut(1240);
        const { container } = render(plan(root(ROWS, LINKS)));
        expect(container.querySelector("[data-plan-ribbons]")).toBeNull();
        expect(container.querySelectorAll('[data-plan-control="links"]')).toHaveLength(3);
        expect(container.querySelector("[data-plan-columns], [data-plan-column], [data-plan-column-title]")).toBeNull();
        // The name's cell is the row's own first cell, as every row's is.
        const first = container.querySelector(rowSel("a"))!;
        expect(first.firstElementChild!.getAttribute("role")).toBe("rowheader");
        expect(first.children).toHaveLength(2);
        expect(gutterOf(container)).toBe("240px");
        expect([...container.querySelectorAll("[data-tick-label]")].map((el) => el.textContent)).toEqual(["0", "2", "4", "6", "8"]);
        expect(container.querySelector('[data-slot="ruler"]')!.firstElementChild!.textContent).toBe("RESOURCE");
    });

    test("draws the very same page as one given their defaults", () => {
        layOut(1240);
        const bare = render(plan(root(ROWS, LINKS)));
        const html = bare.container.innerHTML.replace(/_r_[a-z0-9]+_|:r[a-z0-9]+:/g, "id");
        cleanup();
        const given = render(plan(root(ROWS, LINKS), { links: "focused", columns: [], caption: undefined, tickText: undefined }));
        expect(given.container.innerHTML.replace(/_r_[a-z0-9]+_|:r[a-z0-9]+:/g, "id")).toBe(html);
    });

    test("no payload names them: a Plan authored in East cannot set one", () => {
        const fields = new Set([...Object.keys(PlanPayloadType.fields), ...Object.keys(PlanPayloadType.fields.plan.fields)]);
        for (const prop of ["columns", "caption", "tickText"]) expect(fields.has(prop)).toBe(false);
    });
});

describe("links always drawn", () => {
    test("every link of the rows shown draws with no control pressed; no row is folded away, and none wears the control", () => {
        layOut(1240);
        const { container } = render(plan(root(ROWS, LINKS), { links: "always" }));
        expect(drawn(container)).toEqual(["a>b", "b>c"]);
        expect(shownRows(container)).toEqual(["a", "b", "c", "d"]);
        expect(container.querySelector('[data-plan-control="links"], [data-plan-focusbar]')).toBeNull();
    });

    test("a link to a run its row does not hold, or to a row the canvas does not, is not drawn", () => {
        layOut(1240);
        const { container } = render(plan(root(ROWS, [...LINKS, link("a", "c", "gone"), link("a", "nowhere")]), { links: "always" }));
        expect(drawn(container)).toEqual(["a>b", "b>c"]);
    });

    test("a Plan with no links mounts no layer", () => {
        layOut(1240);
        const { container } = render(plan(root(ROWS, []), { links: "always" }));
        expect(container.querySelector("[data-plan-ribbons]")).toBeNull();
    });

    test("selecting a row lights its links alone, and hides nothing", () => {
        layOut(1240);
        const { container } = render(plan(root(ROWS, LINKS), { links: "always" }));
        const lit = () => [...container.querySelectorAll("[data-plan-link][data-selected]")].map((el) => el.querySelector("[data-link-key]")?.getAttribute("data-link-key") ?? el.getAttribute("data-plan-link"));
        expect(lit()).toHaveLength(0);
        fireEvent.click(container.querySelector(`${rowSel("a")} [role=rowheader]`)!);
        expect(lit()).toHaveLength(1);
        expect(shownRows(container)).toEqual(["a", "b", "c", "d"]);
        fireEvent.click(container.querySelector(`${rowSel("b")} [role=rowheader]`)!);
        expect(lit()).toHaveLength(2);
        expect(drawn(container)).toHaveLength(2);
    });

    test("in a bounded frame a link with one end in view draws to the edge, and one between two rows out of view does not", () => {
        layOut(1240, 96);
        const many = Array.from({ length: 12 }, (_, i) => row(`r${i}`, i % 5, (i % 5) + 1));
        const { container } = render(plan(root(many, [link("r0", "r1"), link("r1", "r11"), link("r8", "r11")], "96px"), { links: "always" }));
        // The view holds the first three rows: r1's link runs out of it, and r8's joins two rows below it.
        expect(drawn(container)).toEqual(["r0>r1", "r1>r11"]);
    });
});

describe("a host's columns", () => {
    const columns: readonly PlanColumn[] = [
        { key: "state", title: "State", width: 110, cell: (r) => `is ${r.gutter.label}` },
        { key: "time", title: "Time", width: 70, align: "end", cell: (r) => (r.gutter.label === "d" ? null : <b>9s</b>) },
    ];

    test("each draws its title in the ruler and its cell on every row, after the name, in the order given", () => {
        const { container } = render(plan(root(ROWS, LINKS), { columns }));
        expect([...container.querySelectorAll("[data-plan-column-title]")].map((el) => el.textContent)).toEqual(["State", "Time"]);
        const cells = (key: string) => [...container.querySelectorAll(`${rowSel(key)} [data-plan-column]`)].map((el) => el.textContent);
        expect([cells("a"), cells("d")]).toEqual([["is a", "9s"], ["is d", ""]]);
        const cell = container.querySelector<HTMLElement>(`${rowSel("a")} [data-plan-column="time"]`)!;
        expect([cell.getAttribute("role"), cell.getAttribute("data-align"), cell.style.width]).toEqual(["gridcell", "end", "70px"]);
        expect(container.querySelector(`${rowSel("a")} [role=rowheader]`)!.textContent).toBe("a");
    });

    test("the gutter is as much wider as they are, and what a drag or a key keeps is the names' width alone", () => {
        expect(planColumnsWidth(columns)).toBe(180);
        const { container, rerender } = render(plan(root(ROWS, LINKS), { columns }));
        expect(gutterOf(container)).toBe("420px");
        const handle = container.querySelector("[data-gutter-handle]")!;
        expect(["aria-valuenow", "aria-valuemin", "aria-valuemax"].map((name) => handle.getAttribute(name))).toEqual(["420", "348", "540"]);
        fireEvent.keyDown(handle, { key: "ArrowRight" });
        expect(gutterOf(container)).toBe("428px");
        // The columns gone, the names keep the width they were given.
        rerender(plan(root(ROWS, LINKS)));
        expect(gutterOf(container)).toBe("248px");
    });

    test("the links start after them", () => {
        layOut(1240);
        const { container } = render(plan(root(ROWS, LINKS), { columns, links: "always" }));
        const x = Number(/M\s*([\d.]+)/.exec(container.querySelector('[data-plan-link="0"] [data-plan-ribbon-band]')!.getAttribute("d")!)![1]);
        // a's bar ends 2 of 10 across the plot, which is the layer less the 420px gutter.
        expect(x).toBeCloseTo(420 + 0.2 * (1240 - 420), 0);
    });

    test("a new list of columns draws the rows again; the same one draws nothing", () => {
        const value = root(ROWS, LINKS);
        let calls = 0;
        const counting: readonly PlanColumn[] = [{ key: "n", title: "N", width: 60, cell: () => { calls += 1; return "x"; } }];
        const { container, rerender } = render(plan(value, { columns: counting }));
        const first = calls;
        expect(first).toBeGreaterThan(0);
        rerender(plan(value, { columns: counting }));
        expect(calls).toBe(first);
        rerender(plan(value, { columns: [{ key: "n", title: "N", width: 60, cell: () => "y" }] }));
        expect(container.querySelector(`${rowSel("a")} [data-plan-column]`)!.textContent).toBe("y");
    });
});

describe("a host's caption and an instant's text", () => {
    test("the ruler says both, and moves nothing", () => {
        const { container } = render(plan(root(ROWS, LINKS), { caption: "Task", tickText: (n) => (n === 0 ? "start" : `${n} min`) }));
        expect(container.querySelector('[data-slot="ruler"]')!.firstElementChild!.textContent).toBe("Task");
        expect([...container.querySelectorAll("[data-tick-label]")].map((el) => el.textContent)).toEqual(["start", "2 min", "4 min", "6 min", "8 min"]);
    });

    test("a scale says its buckets and its instants in it, its places its own", () => {
        const scale = planScale({ kind: "number", window: { min: 0, max: 6 }, step: 2, now: 3 })!;
        const said = withTickText(scale, (n) => `t${n}`);
        expect(said.buckets.map((b) => b.label)).toEqual(["t0", "t2", "t4"]);
        expect(said.bucketText(said.buckets[1]!)).toBe("t2");
        expect(said.instantText(at(3))).toBe("t3");
        expect(said.buckets.map((b) => [b.x0, b.x1])).toEqual(scale.buckets.map((b) => [b.x0, b.x1]));
        expect([said.nowFrac, said.fracOf(at(3)), said.bucketOf(at(3))]).toEqual([scale.nowFrac, scale.fracOf(at(3)), scale.bucketOf(at(3))]);
        // An instant of another arm is said as the scale says it.
        const other = variant("ordinal", "x") as PlanInstantValue;
        expect(said.instantText(other)).toBe(scale.instantText(other));
    });
});
