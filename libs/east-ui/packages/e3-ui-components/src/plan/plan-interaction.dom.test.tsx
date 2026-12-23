/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Plan interaction DOM tests — selection and the esc ladder, the hover
 * cursor as DOM chrome (#609), element clicks and the keyboard rungs (#569),
 * the #615 interaction fixes, and the root's element resolvers (popover /
 * hover). The window the keys move is the record Slice's half-open range
 * (#1344), held by a source of it — the Plan's dated rows on e3 itself
 * (`rail.test-utils.ts`, #1376) — as an event kind's or a tab's is. A canvas
 * persists its toggles under its storageKey (#813), and the harness clears
 * them after each test.
 *
 * (Split out of `plan.dom.test.tsx`, #815.)
 */

import { describe, test, expect } from "vitest";
import { Profiler } from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { variant, some, none } from "@elaraai/east";
import { Slice, type RecordSliceAffordance } from "@elaraai/east-ui/internal";
import { system } from "@elaraai/east-ui-components";
import { markOf } from "@elaraai/east-ui-components/testing";
import { recordSliceWindow } from "@elaraai/east-ui-components/internal";
import { Data } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { EastChakraPlan, type PlanRootValue, type PlanValue } from "./index.js";
import { rowKeyOf, type PlanRowId, type PlanWireRow } from "./model.js";
import { entry } from "./row-id.test-utils.js";
import type { PlanInstantValue } from "./instant.js";
import type { PlanElementRefValue } from "./context.js";
import { PLAN_GEOMETRY } from "./geometry.js";
import { TEST_SERIES, blocksSource, oneBlock, keySurface, rowId, rowSel } from "./plan.test-utils.js";
import { PLAN_PAGE_SIZE } from "./use-plan-paging.js";
import { emulateWindowScroll, scrollStopped } from "./window-scroll.test-utils.js";
import { RAIL_MODULES, bindRail, type Rail } from "./rail.test-utils.js";

e3Harness(RAIL_MODULES, { measure: false });

const W27 = new Date("2026-06-29T00:00:00Z");           // Monday, ISO week 27
const W39 = new Date("2026-09-21T00:00:00Z");           // exclusive max → 12 weeks
const NOW = new Date("2026-08-12T00:00:00Z");
/** Instants on each arm — REAL East variant values, as the decoder yields them (#631). */
const t = (d: Date): PlanInstantValue => variant("time", d) as PlanInstantValue;

function run(key: string, start: Date, end: Date, state: unknown, opts?: { quantity?: number; unit?: string; text?: string; stuck?: boolean }) {
    return {
        key, start: t(start), end: t(end), label: key.toUpperCase(),
        quantity: opts?.quantity !== undefined
            ? some({ value: opts.quantity, unit: opts.unit !== undefined ? some(opts.unit) : none, format: none, text: opts.text !== undefined ? some(opts.text) : none })
            : none,
        state,
        status: opts?.stuck === true ? some({ label: "Over dwell", tone: variant("warning", null), ring: false }) : none,
        moved: none, icon: none,
    };
}

function gutter(label: string, opts?: { sub?: string; value?: string; meta?: string; id?: boolean }) {
    return {
        label,
        id: opts?.id === true,
        sub: opts?.sub !== undefined ? some(opts.sub) : none,
        value: opts?.value !== undefined ? some(opts.value) : none,
        meta: opts?.meta !== undefined ? some(opts.meta) : none,
        stacked: false,
        swatches: [],
    };
}

/** One WIRE row, as the source serves it — named by its test key (#822). */
function planRow(key: string, kind: unknown, opts?: { parent?: string; gutter?: unknown; expand?: unknown; collapsed?: boolean }): PlanWireRow {
    return {
        id: rowId(key),
        parent: opts?.parent !== undefined ? some(rowId(opts.parent)) : none,
        gutter: opts?.gutter ?? gutter(key),
        kind,
        collapsed: opts?.collapsed === true,
        pinned: false, height: none, status: none,
        expand: opts?.expand !== undefined ? some(opts.expand) : none,
    } as unknown as PlanWireRow;
}

function spanKind(runs: unknown[], opts?: { rollup?: string }) {
    return variant("span", {
        runs, decisions: [], ports: [],
        rollup: opts?.rollup !== undefined ? some(variant(opts.rollup, null)) : none,
    });
}

function planRoot(rows: PlanWireRow[], opts?: { footer?: unknown[]; now?: Date | undefined; slice?: unknown; resolutions?: unknown[]; links?: unknown[]; popover?: unknown; hover?: unknown; expandRender?: unknown; source?: unknown; pick?: unknown; axis?: unknown; style?: { height?: string; maxHeight?: string }; onElementClick?: unknown; ui?: unknown; onGrainChange?: unknown }): PlanRootValue {
    return {
        rows: opts?.source !== undefined ? variant("paged", blocksSource(opts.source)) : variant("inline", oneBlock(rows)),
        links: opts?.links ?? [],
        // The TIME arm by default (#631); the typed-axis tests pass their own.
        axis: opts?.axis ?? variant("time", {
            mode: variant("resolution", {
                window: some({ min: W27, max: W39 }),
                resolution: variant("week", null),
                resolutions: opts?.resolutions ?? [],
            }),
            now: opts?.now !== undefined ? some(opts.now) : (opts && "now" in opts ? none : some(NOW)),
            format: none,
            bounds: none,
        }),
        grain: none,
        popover: opts?.popover !== undefined ? some(opts.popover) : none,
        hover: opts?.hover !== undefined ? some(opts.hover) : none,
        expandRender: opts?.expandRender !== undefined ? some(opts.expandRender) : none,
        pick: opts?.pick !== undefined ? some(opts.pick) : none,
        slice: opts?.slice ?? none, nested: none,
        footer: opts?.footer ?? [],
        id: none, sources: [], editing: none, canDrop: none,
        onSelect: none,
        onElementClick: opts?.onElementClick !== undefined ? some(opts.onElementClick) : none,
        onGroupToggle: none,
        onGrainChange: opts?.onGrainChange !== undefined ? some(opts.onGrainChange) : none,
        ui: opts?.ui !== undefined ? some(opts.ui) : none,
        style: opts?.style !== undefined
            ? some({
                height: opts.style.height !== undefined ? some(opts.style.height) : none,
                maxHeight: opts.style.maxHeight !== undefined ? some(opts.style.maxHeight) : none,
                density: none,
                gutterWidth: none,
            })
            : none,
    } as unknown as PlanRootValue;
}

function renderPlan(value: PlanRootValue, key = "plan") {
    return render(
        <ChakraProvider value={system}>
            <EastChakraPlan value={value} storageKey={key} />
        </ChakraProvider>,
    );
}

describe("Plan selection + esc ladder", () => {
    test("click selects (data-selected); re-clicking holds; esc deselects", () => {
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))]));
        const row = () => container.querySelector(rowSel("m1"))!;
        fireEvent.click(row());
        expect(row().hasAttribute("data-selected")).toBe(true);
        fireEvent.click(row());
        expect(row().hasAttribute("data-selected")).toBe(true);
        const surface = keySurface(container);
        fireEvent.keyDown(surface, { key: "Escape" });
        expect(row().hasAttribute("data-selected")).toBe(false);
    });
});

describe("Plan hover cursor is DOM chrome (#609)", () => {
    const stubRect = (el: HTMLElement) => Object.defineProperty(el, "getBoundingClientRect", {
        value: () => ({ left: 0, top: 0, right: 1000, bottom: 32, width: 1000, height: 32, x: 0, y: 0, toJSON: () => ({}) }),
    });
    /** Where each mounted row's hairline stands, as a percentage of its plot, in the rows' order; `NaN` for one written no place. */
    const places = (container: HTMLElement): number[] =>
        [...container.querySelectorAll<HTMLElement>("[data-plan-cursorline]")].map((line) => Math.round(parseFloat(line.style.left) * 1e9) / 1e9);

    test("the hairline + ruler chip track the pointer through DIRECT DOM writes, across rows", () => {
        const { container } = renderPlan(planRoot([
            planRow("m1", spanKind([])),
            planRow("m2", spanKind([])),
            planRow("m3", spanKind([])),
        ]), "plan-609-cursor");
        const body = container.querySelector("[data-plan-body]") as HTMLElement;
        // One hairline element per data row, hidden until a plot is hovered —
        // each written its place by the cursor.
        expect(container.querySelectorAll("[data-plan-cursorline]")).toHaveLength(3);
        expect(body.hasAttribute("data-plan-cursor")).toBe(false);

        const plot = container.querySelector(rowSel("m1"))!.children[1] as HTMLElement;
        stubRect(plot);
        fireEvent.pointerMove(plot, { clientX: 500 });
        expect(body.hasAttribute("data-plan-cursor")).toBe(true);
        expect(places(container)).toEqual([50, 50, 50]);
        // The ruler chip names the hovered bucket: frac 0.5 of W27..W39 ⇒ W33.
        const chip = container.querySelector("[data-plan-cursorchip]") as HTMLElement;
        expect(chip.textContent).toBe("W33");
        expect(chip.style.display).not.toBe("none");

        // Crossing to ANOTHER row keeps tracking — every row's line, same chip.
        const plot2 = container.querySelector(rowSel("m3"))!.children[1] as HTMLElement;
        stubRect(plot2);
        fireEvent.pointerMove(plot2, { clientX: 250 });
        expect(places(container)).toEqual([25, 25, 25]);
        expect(chip.textContent).toBe("W30");

        fireEvent.pointerLeave(plot2);
        expect(body.hasAttribute("data-plan-cursor")).toBe(false);
        expect(chip.style.display).toBe("none");
    });

    test("the NOW chip yields when the pointer's ruler chip meets it, and returns when the pointer moves clear or leaves (#1818)", () => {
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))]), "plan-1818-now-yield");
        const plot = container.querySelector(rowSel("m1"))!.children[1] as HTMLElement;
        stubRect(plot);
        const chip = container.querySelector("[data-plan-cursorchip]") as HTMLElement;
        const nowChip = container.querySelector("[data-plan-nowchip]") as HTMLElement;
        expect(nowChip).not.toBeNull();
        expect(nowChip.hasAttribute("data-yielded")).toBe(false);

        // Stub realistic chip boxes along the 1000px track: NOW sits around x=524 (504..544).
        const box = (left: number, width: number) => ({
            left, right: left + width, top: 22, bottom: 35, width, height: 13, x: left, y: 22, toJSON: () => ({}),
        }) as DOMRect;
        Object.defineProperty(nowChip, "getBoundingClientRect", { value: () => box(504, 40), configurable: true });
        Object.defineProperty(chip, "getBoundingClientRect", {
            value: () => {
                const pct = parseFloat(chip.style.left) || 0;
                const center = (pct / 100) * 1000;
                return box(center - 20, 40);
            },
            configurable: true,
        });

        // Far from NOW: both chips stand clear.
        fireEvent.pointerMove(plot, { clientX: 150 });
        expect(chip.style.display).not.toBe("none");
        expect(nowChip.hasAttribute("data-yielded")).toBe(false);

        // Meeting NOW (within 4px clearance): NOW yields so they never collide as "NOV NOW".
        fireEvent.pointerMove(plot, { clientX: 520 });
        expect(chip.style.display).not.toBe("none");
        expect(nowChip.hasAttribute("data-yielded")).toBe(true);

        // Moving clear again restores NOW immediately.
        fireEvent.pointerMove(plot, { clientX: 800 });
        expect(nowChip.hasAttribute("data-yielded")).toBe(false);

        // Leaving while overlapping also restores NOW.
        fireEvent.pointerMove(plot, { clientX: 520 });
        expect(nowChip.hasAttribute("data-yielded")).toBe(true);
        fireEvent.pointerLeave(plot);
        expect(nowChip.hasAttribute("data-yielded")).toBe(false);
    });

    test("a move writes the hairlines and the chip, and nothing on the body: its attribute once, no variable (#1796)", () => {
        const { container } = renderPlan(planRoot([
            planRow("m1", spanKind([])),
            planRow("m2", spanKind([])),
        ]), "plan-1796-body");
        const body = container.querySelector("[data-plan-body]") as HTMLElement;
        const styled = body.getAttribute("style");
        // Every change to the body itself, as a move after the first must make none: a change to an inherited
        // variable there, or to an attribute its rows' styles hang on, has the browser style the canvas again.
        const seen: MutationRecord[] = [];
        const observer = new MutationObserver((records) => { seen.push(...records); });
        observer.observe(body, { attributes: true });
        const plot = container.querySelector(rowSel("m1"))!.children[1] as HTMLElement;
        stubRect(plot);
        for (let x = 100; x <= 900; x += 100) fireEvent.pointerMove(plot, { clientX: x });
        seen.push(...observer.takeRecords());
        observer.disconnect();
        expect(seen.map((r) => r.attributeName)).toEqual(["data-plan-cursor"]);
        expect(body.getAttribute("style")).toBe(styled);
        expect(body.style.getPropertyValue("--plan-cursor-x")).toBe("");
        expect(places(container)).toEqual([90, 90]);
    });

    test("a row mounting under a resting pointer takes the place the cursor holds, and one unmounted is written no more (#1796)", () => {
        const hall: PlanWireRow["kind"] = variant("group", { summary: variant("none", null) });
        const { container } = renderPlan(planRoot([
            planRow("m0", spanKind([])),
            planRow("hall", hall, { collapsed: true }),
            planRow("m1", spanKind([]), { parent: "hall" }),
            planRow("m2", spanKind([]), { parent: "hall" }),
        ]), "plan-1796-mounting");
        const body = container.querySelector("[data-plan-body]") as HTMLElement;
        const fold = () => fireEvent.click(container.querySelector(rowSel("hall", "data-plan-group"))!);
        expect(container.querySelector(rowSel("m1"))).toBeNull();
        const plot = container.querySelector(rowSel("m0"))!.children[1] as HTMLElement;
        stubRect(plot);
        fireEvent.pointerMove(plot, { clientX: 250 });
        expect(places(container)).toEqual([25]);

        // The hall opens under the resting pointer: its rows' lines stand where the first row's does.
        fold();
        expect(container.querySelector(rowSel("m1"))).not.toBeNull();
        expect(places(container)).toEqual([25, 25, 25]);
        fireEvent.pointerMove(plot, { clientX: 750 });
        expect(places(container)).toEqual([75, 75, 75]);

        // Folded again, its rows' lines are gone, and the next move writes the one left.
        const gone = [...container.querySelectorAll<HTMLElement>("[data-plan-cursorline]")].slice(1);
        fold();
        fireEvent.pointerMove(plot, { clientX: 500 });
        expect(places(container)).toEqual([50]);
        expect(gone.map((line) => parseFloat(line.style.left))).toEqual([75, 75]);

        // Off the plot, then a hall opened: its rows' lines are written no place until the pointer is back.
        fireEvent.pointerLeave(plot);
        expect(body.hasAttribute("data-plan-cursor")).toBe(false);
        fold();
        expect(places(container)).toEqual([50, NaN, NaN]);
        fireEvent.pointerMove(plot, { clientX: 100 });
        expect(places(container)).toEqual([10, 10, 10]);
    });

    test("a pointermove COMMITS NOTHING — profiler-verified O(0) renders per event", () => {
        // The issue's measurement: one full-canvas commit per pointermove,
        // linear in mounted rows (91.5ms per move at 200 rows). The cursor is
        // DOM chrome now, so the property under test is stronger than the
        // O(1)-rows criterion: ZERO React commits per pointer event.
        const commits: string[] = [];
        const rows = Array.from({ length: 30 }, (_u, i) => planRow(`r${i}`, spanKind([])));
        const { container } = render(
            <ChakraProvider value={system}>
                <Profiler id="plan-609" onRender={(_id, phase) => { commits.push(phase); }}>
                    <EastChakraPlan value={planRoot(rows)} storageKey="plan-609-profiler" />
                </Profiler>
            </ChakraProvider>,
        );
        const plot = container.querySelector(rowSel("r0"))!.children[1] as HTMLElement;
        stubRect(plot);
        const before = commits.length;
        for (let x = 100; x <= 900; x += 100) fireEvent.pointerMove(plot, { clientX: x });
        expect(commits.length).toBe(before);
        // ... and the chrome still tracked: the writes happened, renders did not.
        expect(places(container).every((at) => Math.abs(at - 90) < 1e-9)).toBe(true);
        expect(places(container)).toHaveLength(30);
    });
});

function bucketEvent(key: string, at: Date, state: unknown, opts?: { lane?: string; label?: string; stretch?: string; tone?: string }) {
    return {
        key, at: t(at),
        lane: opts?.lane !== undefined ? some(opts.lane) : none,
        label: opts?.label !== undefined ? some(opts.label) : none,
        icon: none, state,
        status: opts?.tone !== undefined ? some({ label: "Late", tone: variant(opts.tone, null), ring: false }) : none,
        color: none, colorPalette: none,
        stretch: opts?.stretch !== undefined ? some(variant(opts.stretch, null)) : none,
        content: none, animation: none,
    };
}

describe("Plan element clicks (#569, #824)", () => {
    test("every element kind reports its ref to the ONE onElementClick — and still selects", async () => {
        const seen: unknown[] = [];
        const at = new Date("2026-06-29Z");
        const { container } = renderPlan(planRoot([
            planRow("s", spanKind([run("r1", W27, new Date("2026-07-13Z"), variant("actual", null))])),
            planRow("b", variant("buckets", {
                lanes: [], events: [bucketEvent("e1", at, variant("confirmed", null))], markers: [],
            })),
            planRow("e", variant("events", {
                marks: [{ key: "k1", at: t(at), kind: variant("milestone", null), status: none, icon: none, label: none }],
            })),
            planRow("c", variant("cards", {
                chips: [{ key: "c1", from: t(W27), to: t(new Date("2026-07-13Z")), label: "CREW A",
                    state: variant("confirmed", null), status: none, icon: none }],
            })),
            planRow("h", variant("heat", {
                cells: variant("heat", {
                    cells: [{ at: t(at), value: some(80), label: some("80") }],
                    scale: { min: some(0), max: some(100), warnAt: none }, fold: variant("mean", null), format: none,
                }),
                aggregate: none, scale: none,
            })),
        ], {
            onElementClick: (ref: unknown) => { seen.push(ref); },
        }), "plan-clicks-569");

        fireEvent.click(container.querySelector('[data-run="r1"]')!);
        fireEvent.click(container.querySelector('[data-event="e1"]')!);
        fireEvent.click(container.querySelector('[data-mark="k1"]')!);
        fireEvent.click(container.querySelector('[data-chip="c1"]')!);
        fireEvent.click(screen.getByText("80"));
        await waitFor(() => expect(seen.length).toBe(5));

        // One callback, one variant: the ref's own tag names the element kind,
        // and its row is the row's typed id (#822).
        expect(seen).toEqual([
            variant("run", { row: rowId("s"), run: "r1" }),
            variant("event", { row: rowId("b"), event: "e1" }),
            variant("mark", { row: rowId("e"), mark: "k1" }),
            variant("chip", { row: rowId("c"), chip: "c1" }),
            variant("cell", { row: rowId("h"), at: t(at) }),
        ]);
        // The canvas behaviour is unchanged: the click also selected the row.
        expect(container.querySelector(rowSel("h"))!.hasAttribute("data-selected")).toBe(true);
    });
});

/** The rail over the dated rows' source — W27's and W39's — its window W27..W39: what the keys and the segment write. */
const weekly = (key: string, affordances: readonly RecordSliceAffordance[] = []): Promise<Rail> => bindRail(() => Slice.bindRecords(key, {
    dated: {
        source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
        fields: { at: { label: "At" } }, range: "at", initial: { at: { from: W27, to: W39 } },
    },
}), affordances);

describe("Plan keyboard rungs (#569)", () => {
    test("[ and ] PAN the window one period through the slice; n recenters on now — asserted on the WINDOW, not on emitted effects", async () => {
        const rail = await weekly("plan.kbd.pan");
        const part = rail.part("dated");
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            slice: some(rail.chrome),
        }), "plan-kbd-pan");
        const surface = keySurface(container);
        const range = () => { const w = recordSliceWindow(part)!; return { from: new Date(w.min), to: new Date(w.max) }; };

        // A record's range is half-open, as the window is (#1344) — and read
        // back whole, so a pan and its inverse land exactly where they began.
        fireEvent.keyDown(surface, { key: "[" });
        expect(range().from.toISOString()).toBe("2026-06-22T00:00:00.000Z");
        expect(range().to.toISOString()).toBe("2026-09-14T00:00:00.000Z");
        fireEvent.keyDown(surface, { key: "]" });
        expect(range().from.toISOString()).toBe("2026-06-29T00:00:00.000Z");
        expect(range().to.toISOString()).toBe("2026-09-21T00:00:00.000Z");

        // n re-derives the window on period edges with the same column count,
        // now (Aug 12 → its Monday, W33) a third of the way in.
        fireEvent.keyDown(surface, { key: "n" });
        expect(range().from.toISOString()).toBe("2026-07-13T00:00:00.000Z");
        expect(range().to.toISOString()).toBe("2026-10-05T00:00:00.000Z");
    });

    test("without a slice the pan rungs idle — the declared window is not writable", () => {
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))]), "plan-kbd-unbound");
        fireEvent.keyDown(keySurface(container), { key: "[" });
        expect(screen.getByText("W27")).toBeTruthy();
        expect(screen.queryByText("W26")).toBeNull();
    });

    test("g cycles the grain — the reducer arm is finally reachable", () => {
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))]), "plan-kbd-grain");
        expect(screen.getAllByText("RESOURCE").length).toBeGreaterThan(0);
        fireEvent.keyDown(keySurface(container), { key: "g" });
        expect(screen.getAllByText("GROUP").length).toBeGreaterThan(0);
        fireEvent.keyDown(keySurface(container), { key: "g" });
        expect(screen.getAllByText("RESOURCE").length).toBeGreaterThan(0);
    });
});

describe("The toolbar's expand/collapse control", () => {
    const group = (): PlanWireRow["kind"] => variant("group", { summary: variant("none", null) });
    /** Two root groups, each a parent of rows that are none. */
    const halls = () => [
        planRow("hall1", group(), { gutter: gutter("Hall 1") }),
        planRow("m1", spanKind([]), { parent: "hall1" }),
        planRow("hall2", group(), { gutter: gutter("Hall 2") }),
        planRow("m2", spanKind([]), { parent: "hall2" }),
    ];
    /** Two root groups, including a parent row nested inside the first: parents at two depths. */
    const grouped = () => [
        planRow("hall1", group(), { gutter: gutter("Hall 1") }),
        planRow("m1", spanKind([]), { parent: "hall1" }),
        planRow("job1", spanKind([]), { parent: "m1" }),
        planRow("hall2", group(), { gutter: gutter("Hall 2") }),
        planRow("m2", spanKind([]), { parent: "hall2" }),
    ];
    const toggle = (container: HTMLElement) => container.querySelector<HTMLButtonElement>("[data-plan-fold-all]");
    /** The stepper's Fold a level (`in`) or Open a level (`out`). */
    const step = (container: HTMLElement, way: "in" | "out") => container.querySelector<HTMLButtonElement>(`[data-plan-fold-level="${way}"]`)!;
    /** The stepper's chip: the deepest open level's name. */
    const chip = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-plan-fold-levels] [data-plan-segmenu='levels']")!;
    /** Whether a stepper button is off. */
    const off = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";

    test("parents at one depth get the one fold toggle; parents at two or more depths the stepper in its place; flat rows have nothing to fold", () => {
        const { container } = renderPlan(planRoot(halls()), "plan-fold-mount");
        expect(toggle(container)!.getAttribute("aria-label")).toBe("Collapse all");
        expect(toggle(container)!.getAttribute("title")).toBe("Collapse all");
        expect(markOf(toggle(container)!)).toBe("fas angles-up Collapse all");
        expect(toggle(container)!.tabIndex).toBe(0);
        expect(container.querySelector("[data-plan-fold-levels]")).toBeNull();
        const flat = renderPlan(planRoot([planRow("f1", spanKind([])), planRow("f2", spanKind([]))]), "plan-fold-flat");
        expect(toggle(flat.container)).toBeNull();
        expect(flat.container.querySelector("[data-frame-slot='toolbar']")).toBeNull();
        for (const [rows, key] of [[grouped(), "plan-fold-grouped"], [[
            planRow("p", spanKind([])),
            planRow("g", group(), { parent: "p" }),
            planRow("n1", spanKind([]), { parent: "g" }),
        ], "plan-fold-nested"]] as const) {
            const nested = renderPlan(planRoot([...rows]), key);
            expect(toggle(nested.container)).toBeNull();
            const stepper = nested.container.querySelector("[data-frame-slot='toolbar'] [data-plan-fold-levels]")!;
            expect([...stepper.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Fold a level", "Levels", "Open a level"]);
        }
    });

    test("keyboard activation folds every parent; opening a group flips the toolbar back to Collapse all until all are folded (#1817)", async () => {
        const { container } = renderPlan(planRoot(halls()), "plan-fold-keys");
        const user = userEvent.setup();
        act(() => toggle(container)!.focus());
        await user.keyboard("{Enter}");
        expect(toggle(container)!.getAttribute("aria-label")).toBe("Expand all");
        expect(container.querySelector(rowSel("m1"))).toBeNull();
        expect(container.querySelector(rowSel("m2"))).toBeNull();
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-group"))!);
        expect(container.querySelector(rowSel("m1"))).not.toBeNull();
        // Hall 1 is open so not everything is folded: the button returns to Collapse all.
        expect(toggle(container)!.getAttribute("aria-label")).toBe("Collapse all");
        // The one toggle shares the disclosures' state and is a native button: Space collapses all again, then expands all.
        act(() => toggle(container)!.focus());
        await user.keyboard(" ");
        expect(toggle(container)!.getAttribute("aria-label")).toBe("Expand all");
        expect(container.querySelector(rowSel("m1"))).toBeNull();
        await user.keyboard(" ");
        expect(toggle(container)!.getAttribute("aria-label")).toBe("Collapse all");
        expect(container.querySelector(rowSel("m1"))).not.toBeNull();
        expect(container.querySelector(rowSel("m2"))).not.toBeNull();
    });

    test("the stepper folds and opens a level a press, its chip naming the deepest open level and its menu going to any; at either end its button is off, still focusable", async () => {
        const { container } = renderPlan(planRoot(grouped()), "plan-fold-levels");
        const user = userEvent.setup();
        const shown = (...keys: string[]) => keys.map((key) => container.querySelector(rowSel(key)) !== null);
        // Every level open, no series named: the chip says so, and there is none left to open.
        expect(chip(container).textContent).toBe("All open");
        expect([off(step(container, "in")), off(step(container, "out"))]).toEqual([false, true]);
        expect(markOf(step(container, "in"))).toBe("fas angle-up");
        expect(markOf(step(container, "out"))).toBe("fas angle-down");
        // A press folds a level: the nested parent folds, the halls stay open.
        fireEvent.click(step(container, "in"));
        expect(shown("m1", "job1", "m2")).toEqual([true, false, true]);
        expect(chip(container).textContent).toBe("Level 2");
        // Another folds the halls; then nothing is open, and the fold is off — still a tab stop, its press doing nothing.
        act(() => step(container, "in").focus());
        await user.keyboard("{Enter}");
        expect(shown("m1", "m2")).toEqual([false, false]);
        expect(chip(container).textContent).toBe("All folded");
        expect([off(step(container, "in")), step(container, "in").tabIndex]).toEqual([true, 0]);
        await user.keyboard("{Enter}");
        expect(chip(container).textContent).toBe("All folded");
        // A press opens a level: the halls, the nested parent still folded.
        fireEvent.click(step(container, "out"));
        expect(shown("m1", "job1")).toEqual([true, false]);
        // The menu lists every level, the first folding all and the last opening all: it goes straight there.
        await user.click(chip(container));
        const menu = await screen.findByRole("menu");
        expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["All folded", "Level 2", "All open"]);
        await user.click(within(menu).getByRole("menuitem", { name: "All open" }));
        expect(shown("m1", "job1", "m2")).toEqual([true, true, true]);
        await user.click(chip(container));
        await user.click(await screen.findByRole("menuitem", { name: "All folded" }));
        expect(shown("m1", "m2")).toEqual([false, false]);
        // A hall opened by hand opens no more than itself, and the chip says how far is open.
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-group"))!);
        expect(shown("m1", "job1", "m2")).toEqual([true, false, false]);
        expect(chip(container).textContent).toBe("Level 2");
    });

    test("a hall folded by hand beside one open all the way: the chip names the level the open hall shows, and its own entry in the menu puts the folded hall back at that level", async () => {
        // Two halls, each a line, its press and the press's step: parents at three depths.
        const rows = ["1", "2"].flatMap((n) => [
            planRow(`hall${n}`, group()),
            planRow(`line${n}`, spanKind([]), { parent: `hall${n}` }),
            planRow(`press${n}`, spanKind([]), { parent: `line${n}` }),
            planRow(`step${n}`, spanKind([]), { parent: `press${n}` }),
        ]);
        const { container } = renderPlan(planRoot(rows), "plan-fold-level-by-hand");
        const user = userEvent.setup();
        const shown = (...keys: string[]) => keys.map((key) => container.querySelector(rowSel(key)) !== null);
        const pick = async (name: string) => {
            await user.click(chip(container));
            await user.click(await screen.findByRole("menuitem", { name }));
        };
        // Every level open; hall 1 folded by hand. Hall 2 still shows every level, so the chip says so.
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-group"))!);
        expect(shown("line1", "line2", "press2", "step2")).toEqual([false, true, true, true]);
        expect(chip(container).textContent).toBe("All open");
        // The level it names, picked: every hall at it, hall 1 back open.
        await pick("All open");
        expect(shown("line1", "press1", "step1", "step2")).toEqual([true, true, true, true]);
        // A level folded, then hall 1 by hand: the chip names the level hall 2 is open to, and picking it opens hall 1 to it.
        fireEvent.click(step(container, "in"));
        expect([chip(container).textContent, ...shown("press1", "step1")]).toEqual(["Level 3", true, false]);
        fireEvent.click(container.querySelector(rowSel("hall1", "data-plan-group"))!);
        expect([chip(container).textContent, ...shown("line1", "press2", "step2")]).toEqual(["Level 3", false, true, false]);
        await pick("Level 3");
        expect(shown("line1", "press1", "step1", "press2", "step2")).toEqual([true, true, false, true, false]);
    });

    test("under a level standing, a parent a new value declares folded is drawn by its depth in the value's first frame: one commit, no frame folded (#815)", () => {
        /** A hall, its line, the line's press and the press's step; the line declaring itself folded where `folded`. */
        const hall = (n: string, folded = false) => [
            planRow(`hall${n}`, group()),
            planRow(`line${n}`, spanKind([]), { parent: `hall${n}`, collapsed: folded }),
            planRow(`press${n}`, spanKind([]), { parent: `line${n}` }),
            planRow(`step${n}`, spanKind([]), { parent: `press${n}` }),
        ];
        const key = "plan-fold-level-declared";
        const commits: string[] = [];
        const tree = (value: PlanRootValue) => (
            <ChakraProvider value={system}>
                <Profiler id="plan-levels-declared" onRender={(_id, phase) => { commits.push(phase); }}>
                    <EastChakraPlan value={value} storageKey={key} />
                </Profiler>
            </ChakraProvider>
        );
        const { container, rerender } = render(tree(planRoot([...hall("1"), ...hall("2")])));
        const shown = (...keys: string[]) => keys.map((k) => container.querySelector(rowSel(k)) !== null);
        // A level folded: the halls and their lines open, the presses folded, and every parent read from now on so.
        fireEvent.click(step(container, "in"));
        expect(shown("line1", "press1", "step1")).toEqual([true, true, false]);
        // A third hall: its press folds by its depth.
        rerender(tree(planRoot([...hall("1"), ...hall("2"), ...hall("3")])));
        expect(shown("line3", "press3", "step3")).toEqual([true, true, false]);
        // Its line declares itself folded now. The level standing opens it by its depth, and the value's first frame
        // draws it so: the reconcile is a view of the render, never a frame folded and a second one open.
        commits.length = 0;
        rerender(tree(planRoot([...hall("1"), ...hall("2"), ...hall("3", true)])));
        expect(shown("line3", "press3", "step3")).toEqual([true, true, false]);
        expect(commits).toEqual(["update"]);
    });

    test("the stepper names each level by the series of the rows it shows, as the root titles them: the level the canvas is open down to", async () => {
        // A hall, its line, the line's step: three series, each titled by the root.
        const of = (row: PlanWireRow, series: string, parent?: readonly [string, string]): PlanWireRow =>
            ({ ...row, id: rowId(nameOf(row), series), parent: parent === undefined ? none : some(rowId(parent[0], parent[1])) }) as PlanWireRow;
        const nameOf = (row: PlanWireRow) => row.id.value.path.join("/");
        const rows = ["1", "2"].flatMap((n) => [
            of(planRow(`hall${n}`, group()), "halls"),
            of(planRow(`line${n}`, spanKind([])), "lines", [`hall${n}`, "halls"]),
            of(planRow(`step${n}`, spanKind([])), "steps", [`line${n}`, "lines"]),
        ]);
        const titled = { ...planRoot(rows), seriesTitles: new Map([["halls", "Halls"], ["lines", "Lines"], ["steps", "Steps"]]) } as unknown as PlanRootValue;
        const { container } = renderPlan(titled, "plan-fold-level-names");
        const user = userEvent.setup();
        const drawn = (key: string, series: string) => container.querySelector(rowSel(key, "data-plan-row", series)) !== null;
        // Every level open: down to the steps.
        expect(chip(container).textContent).toBe("Steps");
        fireEvent.click(step(container, "in"));
        expect([chip(container).textContent, drawn("line1", "lines"), drawn("step1", "steps")]).toEqual(["Lines", true, false]);
        fireEvent.click(step(container, "in"));
        expect([chip(container).textContent, drawn("line1", "lines")]).toEqual(["Halls", false]);
        await user.click(chip(container));
        const menu = await screen.findByRole("menu");
        expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Halls", "Lines", "Steps"]);
        await user.click(within(menu).getByRole("menuitem", { name: "Lines" }));
        expect([chip(container).textContent, drawn("line2", "lines"), drawn("step2", "steps")]).toEqual(["Lines", true, false]);
    });

    test("a level whose name another level's repeats — a series nesting under itself — is named where it is, so no two entries of the menu read alike", async () => {
        const user = userEvent.setup();
        /** The menu's entries, read as it opens, and the one picked. */
        const pickFrom = async (container: HTMLElement, name: string) => {
            await user.click(chip(container));
            const entries = within(await screen.findByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent);
            await user.click(screen.getByRole("menuitem", { name }));
            return entries;
        };
        // One series under itself to any depth, the root titling it: every level its rows'.
        const alike = renderPlan({ ...planRoot(grouped()), seriesTitles: new Map([[TEST_SERIES, "Resources"]]) } as unknown as PlanRootValue, "plan-fold-level-alike");
        expect(chip(alike.container).textContent).toBe("All open");
        fireEvent.click(step(alike.container, "in"));
        expect(chip(alike.container).textContent).toBe("Level 2");
        expect(await pickFrom(alike.container, "All folded")).toEqual(["All folded", "Level 2", "All open"]);
        expect(chip(alike.container).textContent).toBe("All folded");
        alike.unmount();
        // Halls, their lines, the lines' lines and their steps: the two levels of lines are numbered, the others named. A
        // title reading as a level's number is no name either.
        const of = (key: string, series: string, parent?: readonly [string, string]): PlanWireRow =>
            ({ ...planRow(key, spanKind([])), id: rowId(key, series), parent: parent === undefined ? none : some(rowId(parent[0], parent[1])) }) as PlanWireRow;
        const rows = ["1", "2"].flatMap((n) => [
            of(`hall${n}`, "halls"),
            of(`line${n}`, "lines", [`hall${n}`, "halls"]),
            of(`sub${n}`, "lines", [`line${n}`, "lines"]),
            of(`step${n}`, "steps", [`sub${n}`, "lines"]),
        ]);
        for (const [steps, last] of [["Steps", "Steps"], ["Level 2", "All open"]] as const) {
            const titled = { ...planRoot(rows), seriesTitles: new Map([["halls", "Halls"], ["lines", "Lines"], ["steps", steps]]) } as unknown as PlanRootValue;
            const { container, unmount } = renderPlan(titled, `plan-fold-level-repeat-${last}`);
            expect(chip(container).textContent).toBe(last);
            expect(await pickFrom(container, "Level 3")).toEqual(["Halls", "Level 2", "Level 3", last]);
            const drawn = (key: string, series: string) => container.querySelector(rowSel(key, "data-plan-row", series)) !== null;
            expect([chip(container).textContent, drawn("sub1", "lines"), drawn("step1", "steps")]).toEqual(["Level 3", true, false]);
            unmount();
        }
    });

    test("the levels are the rows the canvas draws: a block the viewer switches off in the Series tab adds no level and names none, and switched back on counts again", async () => {
        const user = userEvent.setup();
        /** The menu's entries, read as it opens, and closed again. */
        const entries = async (container: HTMLElement) => {
            await user.click(chip(container));
            const read = within(await screen.findByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent);
            // Toggle the trigger to close synchronously: Zag defers its Escape listener via `raf`, so `{Escape}` right
            // after `findByRole("menu")` can race ahead of the frame and leave the menu open for the next call.
            await user.click(chip(container));
            await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
            return read;
        };
        // Halls, their lines and the lines' steps, titled; beside them a block of the Plan's own rows — a milestone, its
        // stage, the stage's gate and the gate's check: parents at three depths of no series, one line of the Series tab.
        const of = (key: string, series: string, parent?: readonly [string, string]): PlanWireRow =>
            ({ ...planRow(key, spanKind([])), id: rowId(key, series), parent: parent === undefined ? none : some(rowId(parent[0], parent[1])) }) as PlanWireRow;
        const own = (...path: string[]): PlanWireRow =>
            ({ ...planRow(path.join("/"), spanKind([])), id: entry("", ...path), parent: path.length === 1 ? none : some(entry("", ...path.slice(0, -1))) }) as PlanWireRow;
        const rows = [
            ...["1", "2"].flatMap((n) => [
                of(`hall${n}`, "halls"), of(`line${n}`, "lines", [`hall${n}`, "halls"]), of(`step${n}`, "steps", [`line${n}`, "lines"]),
            ]),
            own("ms"), own("ms", "stage"), own("ms", "stage", "gate"), own("ms", "stage", "gate", "check"),
        ];
        const titled = { ...planRoot(rows), seriesTitles: new Map([["halls", "Halls"], ["lines", "Lines"], ["steps", "Steps"]]) } as unknown as PlanRootValue;
        const library = [variant("series", {
            kinds: [],
            rows: [{ item: { id: "rows.ms", title: "Milestones", subtitle: none, icon: none, count: none, narrowed: false }, hides: variant("rows", "ms") }],
        })] as unknown as PlanValue["library"];
        const { container } = render(
            <ChakraProvider value={system}>
                <EastChakraPlan value={titled} storageKey="plan-fold-level-hidden" library={library} />
            </ChakraProvider>,
        );
        const drawn = (id: PlanRowId) => container.querySelector(`[data-plan-row=${JSON.stringify(rowKeyOf(id))}]`) !== null;
        const switchMilestones = async () => {
            fireEvent.click(within(container).getByRole("tab", { name: /^Series/ }));
            fireEvent.click(within(container).getByRole("button", { name: "Toggle Milestones" }));
            await settle();
        };
        // The milestones drawn: four levels, each of two series, so none is named.
        expect([drawn(entry("", "ms", "stage", "gate", "check")), chip(container).textContent]).toEqual([true, "All open"]);
        expect(await entries(container)).toEqual(["All folded", "Level 2", "Level 3", "All open"]);
        // Switched off, they leave the canvas, and the levels with them: three, each of one series, named.
        await switchMilestones();
        expect([drawn(entry("", "ms")), drawn(rowId("step1", "steps")), chip(container).textContent]).toEqual([false, true, "Steps"]);
        expect(await entries(container)).toEqual(["Halls", "Lines", "Steps"]);
        fireEvent.click(step(container, "in"));
        expect([chip(container).textContent, drawn(rowId("line1", "lines")), drawn(rowId("step1", "steps"))]).toEqual(["Lines", true, false]);
        // Back on: drawn open to the level standing, the milestone's stage folded, and counted again.
        await switchMilestones();
        expect([drawn(entry("", "ms", "stage")), drawn(entry("", "ms", "stage", "gate")), chip(container).textContent]).toEqual([true, false, "Level 2"]);
        expect(await entries(container)).toEqual(["All folded", "Level 2", "Level 3", "All open"]);
    });

    test("each press of the stepper keeps the hall first in view where it was, as Collapse all does (#1817)", async () => {
        const restore = emulateWindowScroll();
        try {
            // Thirty halls, each a line, its press and the press's step: parents at three depths.
            const rows = Array.from({ length: 30 }, (_u, h) => [
                planRow(`hall${h}`, group()),
                planRow(`line${h}`, spanKind([]), { parent: `hall${h}` }),
                planRow(`press${h}`, spanKind([]), { parent: `line${h}` }),
                planRow(`step${h}`, spanKind([]), { parent: `press${h}` }),
            ]).flat();
            const { container } = renderPlan(planRoot(rows), "plan-fold-levels-place");
            const { group: groupPx, row: rowPx } = PLAN_GEOMETRY.default;
            /** Where hall 20's top is with `open` rows of each hall drawn under its band. */
            const hall20 = (open: number) => 20 * (groupPx + open * rowPx);
            // Into hall 20, its line's row at the top of the view.
            act(() => { window.scrollTo({ top: hall20(3) + groupPx }); });
            await scrollStopped();
            const press = async (act0: () => void | Promise<void>, rowsUnder: number) => {
                await act0();
                await scrollStopped();
                expect(window.scrollY).toBe(hall20(rowsUnder));
                expect(container.querySelector(rowSel("hall20", "data-plan-group"))).not.toBeNull();
            };
            await press(() => { fireEvent.click(step(container, "in")); }, 2);
            await press(() => { fireEvent.click(step(container, "in")); }, 1);
            await press(() => { fireEvent.click(step(container, "out")); }, 2);
            const user = userEvent.setup();
            await press(async () => {
                await user.click(chip(container));
                await user.click(await screen.findByRole("menuitem", { name: "All folded" }));
            }, 0);
            await press(async () => {
                await user.click(chip(container));
                await user.click(await screen.findByRole("menuitem", { name: "All open" }));
            }, 3);
        } finally {
            restore();
        }
    });

    test("the stepper stays through a scroll over rows not read, where no parent is held: its levels are known by the windows that showed them, its chip says what is open there, and a press stands for the rows read next (#1853)", async () => {
        const restore = emulateWindowScroll();
        try {
            // Fifty windows of a hall each — its line, the line's press, the press's step, each series titled — those
            // from the twentieth on not read while `far.held`.
            const far = { held: true };
            const of = (key: string, series: string, parent?: readonly [string, string]): PlanWireRow =>
                ({ ...planRow(key, series === "halls" ? group() : spanKind([])), id: rowId(key, series), parent: parent === undefined ? none : some(rowId(parent[0], parent[1])) }) as PlanWireRow;
            const source = {
                id: "plan-fold-levels-unread",
                page: (offset: bigint) => {
                    const w = Number(offset) / PLAN_PAGE_SIZE;
                    if (w >= 20 && far.held) return none;
                    return some([
                        of(`hall${w}`, "halls"), of(`line${w}`, "lines", [`hall${w}`, "halls"]),
                        of(`press${w}`, "presses", [`line${w}`, "lines"]), of(`step${w}`, "steps", [`press${w}`, "presses"]),
                    ]);
                },
                total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
                seek: none,
            };
            const titled = {
                ...planRoot([], { source }),
                windowEntries: BigInt(PLAN_PAGE_SIZE),
                seriesTitles: new Map([["halls", "Halls"], ["lines", "Lines"], ["presses", "Presses"], ["steps", "Steps"]]),
            } as unknown as PlanRootValue;
            const { container } = renderPlan(titled, "plan-fold-levels-unread");
            await settle();
            const drawn = (key: string, series: string) => container.querySelector(rowSel(key, series === "halls" ? "data-plan-group" : "data-plan-row", series)) !== null;
            const held = () => container.querySelectorAll("[data-plan-group], [data-plan-row]").length;
            expect([drawn("hall0", "halls"), drawn("step0", "steps"), chip(container).textContent]).toEqual([true, true, "Steps"]);
            fireEvent.click(step(container, "in"));
            expect([drawn("press0", "presses"), drawn("step0", "steps"), chip(container).textContent]).toEqual([true, false, "Presses"]);
            // Far down, over rows no window has brought: none is drawn, and no parent held.
            const { group: groupPx, row: rowPx } = PLAN_GEOMETRY.default;
            act(() => { window.scrollTo({ top: 35 * (groupPx + 2 * rowPx) }); });
            await scrollStopped();
            await settle();
            expect(held()).toBe(0);
            // The stepper is there still — it left the toolbar here, and the row folded again as the windows landed —
            // saying the level that stands, a level to fold and one to open.
            expect(container.querySelector("[data-frame-slot='toolbar'] [data-plan-fold-levels]")).not.toBeNull();
            expect(toggle(container)).toBeNull();
            expect([chip(container).textContent, off(step(container, "in")), off(step(container, "out"))]).toEqual(["Presses", false, false]);
            // A level folded there stands, and the rows land at it: the halls open, their lines folded.
            fireEvent.click(step(container, "in"));
            expect(chip(container).textContent).toBe("Lines");
            far.held = false;
            act(() => { window.scrollTo({ top: 35 * (groupPx + 2 * rowPx) + 1 }); });
            await scrollStopped();
            await settle();
            expect(held()).toBeGreaterThan(0);
            const landed = [...container.querySelectorAll<HTMLElement>("[data-plan-row]")].map((row) => row.getAttribute("data-plan-row")!);
            expect(landed.length).toBeGreaterThan(0);
            expect(landed.every((key) => key.includes("line"))).toBe(true);
            expect(chip(container).textContent).toBe("Lines");
        } finally {
            restore();
        }
    });

    test("the resolution segment is the same radio group — → sets the next period's preset through the slice (#1740)", async () => {
        const rail = await weekly("plan.632.resolution");
        const part = rail.part("dated");
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            slice: some(rail.chrome),
            resolutions: [variant("week", null), variant("day", null)],
        }), "plan-632-resolution");
        const seg = container.querySelector<HTMLElement>("[data-plan-seg='resolution']")!;
        expect(seg.getAttribute("role")).toBe("radiogroup");
        expect(seg.getAttribute("aria-label")).toBe("Resolution");
        const [week, day] = [...seg.querySelectorAll<HTMLElement>("[role='radio']")];
        expect(week!.getAttribute("aria-checked")).toBe("true");
        expect(week!.tabIndex).toBe(0);

        act(() => week!.focus());
        fireEvent.keyDown(week!, { key: "ArrowRight" });
        expect(document.activeElement).toBe(day);
        // The twelve weeks the source holds come in to the day's preset, from their own start: the columns are days.
        const held = recordSliceWindow(part)!;
        expect(held.min).toBe(W27.getTime());
        expect(held.max).toBeLessThan(W39.getTime());
        await waitFor(() => expect(day!.getAttribute("aria-checked")).toBe("true"));
        expect(day!.tabIndex).toBe(0);
    });
});

describe("Plan interaction fixes (#615)", () => {
    test("neither a caption click nor a sub-threshold strip click leaves a phantom brush esc rung", async () => {
        const rail = await weekly("plan.brush.phantom", ["brush"]);
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            slice: some(rail.chrome),
        }), "plan-brush-phantom");
        // The horizon is the dated rows' extent, read from e3: the strip draws once it has landed.
        await settle();

        // Select a row — the esc target a phantom rung would eat.
        fireEvent.click(container.querySelector(rowSel("m1"))!);
        expect(container.querySelector(rowSel("m1"))!.hasAttribute("data-selected")).toBe(true);

        // A caption click is not a brush gesture...
        const caption = screen.getByText(/^HORIZON/);
        fireEvent.pointerDown(caption, { pointerId: 1, buttons: 1 });
        fireEvent.pointerUp(caption, { pointerId: 1 });
        // ... and a sub-threshold strip click releases as a noop — the strip
        // emits neither commit nor clear, so the rung must settle on the UP.
        const track = container.querySelector("[data-brush-track]") as HTMLElement;
        Object.defineProperty(track, "getBoundingClientRect", {
            value: () => ({ left: 0, top: 0, right: 1000, bottom: 32, width: 1000, height: 32, x: 0, y: 0, toJSON: () => ({}) }),
        });
        fireEvent.pointerDown(track, { clientX: 300, pointerId: 1, buttons: 1 });
        fireEvent.pointerUp(track, { clientX: 302, pointerId: 1 });

        // ONE Escape clears the selection — nothing ate it.
        fireEvent.keyDown(keySurface(container), { key: "Escape" });
        expect(container.querySelector(rowSel("m1"))!.hasAttribute("data-selected")).toBe(false);
    });

    test("a press on the strip's window let go off the strip, having changed nothing, leaves no phantom esc rung either (#1440)", async () => {
        const rail = await weekly("plan.brush.offstrip", ["brush"]);
        const { container } = renderPlan(planRoot([planRow("m1", spanKind([]))], {
            slice: some(rail.chrome),
        }), "plan-brush-offstrip");
        await settle();
        fireEvent.click(container.querySelector(rowSel("m1"))!);
        expect(container.querySelector(rowSel("m1"))!.hasAttribute("data-selected")).toBe(true);
        const track = container.querySelector("[data-brush-track]") as HTMLElement;
        Object.defineProperty(track, "getBoundingClientRect", {
            value: () => ({ left: 0, top: 0, right: 1000, bottom: 32, width: 1000, height: 32, x: 0, y: 0, toJSON: () => ({}) }),
        });
        // Pressed on the window's middle, then straight down off the strip and let go over the page: no travel along
        // the track, so the release changes nothing, and the strip's row never hears it.
        const window = track.querySelector("[data-brush-window]") as HTMLElement;
        const x = (parseFloat(window.style.left) + parseFloat(window.style.width) / 2) * 10;
        fireEvent.pointerDown(track, { clientX: x, clientY: 16, pointerId: 1, buttons: 1 });
        fireEvent.pointerMove(document.body, { clientX: x, clientY: 300, pointerId: 1, buttons: 1 });
        fireEvent.pointerUp(document.body, { clientX: x, clientY: 300, pointerId: 1 });
        // ONE Escape clears the selection — nothing ate it.
        fireEvent.keyDown(keySurface(container), { key: "Escape" });
        expect(container.querySelector(rowSel("m1"))!.hasAttribute("data-selected")).toBe(false);
    });

    test("the resolution segment does not mount without a bound slice — its write has nowhere to go", () => {
        // A root group gives the frame a toolbar with no slice; the segment
        // used to render on `resolutions` alone, and clicking it dispatched a
        // slice write the effect runner drops. The unbound fallback story is
        // #572's.
        const hall: PlanWireRow["kind"] = variant("group", { summary: variant("none", null) });
        const { container } = renderPlan(planRoot([
            planRow("hall", hall),
            planRow("m1", spanKind([]), { parent: "hall" }),
        ], {
            resolutions: [variant("week", null), variant("day", null)],
        }), "plan-seg-gate");
        expect(container.querySelector("[data-frame-slot='toolbar'] [data-plan-fold-all]")).not.toBeNull();
        expect(container.querySelector("[data-plan-seg='resolution']")).toBeNull();
        expect(screen.queryByText("DAY")).toBeNull();
    });
});


describe("Plan element resolvers (popover / hover)", () => {
    test("the root popover resolver opens per ref — a some body for the named run, none opens nothing", async () => {
        const refs: string[] = [];
        const popover = (ref: PlanElementRefValue) => {
            if (ref.type !== "run") return none;
            refs.push(`${ref.type}:${ref.value.row.value.path.join("/")}/${ref.value.run}`);
            if (ref.value.run === "j4642") {
                return some(variant("Text", { value: "RUN DETAIL · J-4642", style: none }));
            }
            return none;
        };
        const { container } = renderPlan(planRoot([
            planRow("m1", spanKind([
                run("j4642", W27, new Date("2026-07-27Z"), variant("actual", null)),
                run("other", new Date("2026-07-27Z"), new Date("2026-08-10Z"), variant("confirmed", null)),
            ])),
        ], { popover }));
        const user = userEvent.setup();
        // The none-resolving run FIRST — the resolver ran, nothing opened
        // (lazy per-ref presence; no empty surface ever flashes).
        await user.click(container.querySelector('[data-run="other"]')!);
        expect(refs).toContain("run:m1/other");
        expect(screen.queryByText("RUN DETAIL · J-4642")).toBeNull();
        // The named run resolves some — the popover opens with the body, and
        // the ref carried the element kind + row + run keys.
        await user.click(container.querySelector('[data-run="j4642"]')!);
        expect(await screen.findByText("RUN DETAIL · J-4642")).toBeTruthy();
        expect(refs).toContain("run:m1/j4642");
    });

    test("without declared resolvers no overlay machinery mounts", () => {
        const { container } = renderPlan(planRoot([
            planRow("m1", spanKind([run("r1", W27, new Date("2026-07-27Z"), variant("actual", null))])),
        ]));
        // The bar renders bare — no popover/hovercard trigger wrappers.
        expect(container.querySelector('[data-run="r1"]')).toBeTruthy();
        expect(container.querySelector("[data-scope=\"popover\"]")).toBeNull();
        expect(container.querySelector("[data-scope=\"hover-card\"]")).toBeNull();
    });
});
