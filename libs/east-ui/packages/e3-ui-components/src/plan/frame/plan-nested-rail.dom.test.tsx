/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A rail that narrows nested rows (#1830), on e3 itself: the print works'
 * halls, their lines and the lines' presses, one record read lean a page at a
 * time beside its nested series index (`planNestedRail`). The page reads the
 * rail's choices in its own block and hands them to the lines' and the
 * presses' `match`: a line chosen draws its hall, the line and its presses; a
 * press chosen, its hall, its line and the press; cleared, every row, folded as
 * it was — and nothing else is drawn between. Each choice builds the Plan
 * again, once, which the test counts beside the requests it makes. A line and
 * a press are Set fields: the rail takes one exact value of either, and refuses
 * a prefix, a range or two values, so the page's block reads their `values`
 * alone.
 *
 * And the two sides of #1865, the windows drawn with the latest root's seam:
 * a `match` that moved is drawn — a page whose `match` reads presses an input
 * pins, the input written under it — and a page evaluated again with nothing
 * moved makes no window again.
 */

import { describe, test, expect, onTestFinished } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { East, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, variant } from "@elaraai/east";
import { Reactive, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-nested-rail";
import * as fx from "@elaraai/e3-ui/fixtures/plan/plan-nested-rail";
import { evaluateAgain, evaluatesAgain } from "../../e3-web-mount.test-utils.js";
import { boundFrame } from "../../sheet/frame.test-utils.js";
import { countBuilds } from "../../shared/builds.test-utils.js";
import { rowKeyOf, type PlanRowId } from "../model.js";
import { bindRail } from "../rail.test-utils.js";
import { setNestedPagedProbe, type PlanNestedPaged } from "../root/nested.js";
import { act, entry, planHarness, programOf, settle, slot } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-nested-rail": ex, "plan/plan-nested-rail.fixtures": fx });
evaluatesAgain();

/** The halls' record, as e3's requests name it. */
const HALLS = "records.plan_rail_halls";
const text = printFor(StringType);
const stringEqual = equalFor(StringType);
const decodeState = decodeBeast2For(RecordSliceStateType);
const encodeState = encodeBeast2For(RecordSliceStateType);

/** Every row the halls could draw, in the canvas's order: each hall, each of its lines, and each line's presses, by their keys. */
const ROWS: readonly (readonly [string, PlanRowId])[] = [1, 2, 3].flatMap((hall) => {
    const hk = `H-${hall}`;
    return [[hk, entry("halls", hk)] as const, ...[1, 2].flatMap((line) => {
        const lk = `L-${hall}.${line}`;
        return [[lk, entry("lines", hk, lk)] as const, ...[1, 2, 3].map((press) => [`P-${hall}.${line}.${press}`, entry("presses", hk, lk, `P-${hall}.${line}.${press}`)] as const)];
    })];
});

/** The rows the canvas draws, by their keys, in order. */
function drawn(c: HTMLElement): string {
    const main = slot(c, "main")!;
    return ROWS.filter(([, id]) => {
        const key = JSON.stringify(rowKeyOf(id));
        return main.querySelector(`[data-plan-row=${key}], [data-plan-group=${key}]`) !== null;
    }).map(([key]) => key).join(" ");
}

/** The rows by their keys, those under a hall left out where it is folded. */
const rowsOf = (folded: readonly string[] = []): string => ROWS.map(([key]) => key)
    .filter((key) => !folded.some((hall) => key.startsWith(`L-${hall.slice(2)}.`) || key.startsWith(`P-${hall.slice(2)}.`)))
    .join(" ");

/** A hall's band: the group strip that folds its lines. */
const band = (c: HTMLElement, hall: string) => c.querySelector<HTMLElement>(`[data-plan-group=${JSON.stringify(rowKeyOf(entry("halls", hall)))}]`);

describe("a rail that narrows nested rows, read in the page's block (#1830)", () => {
    test("a line chosen draws its hall, the line and its presses; a press chosen, its hall, its line and the press; cleared, every row, folded as it was — nothing else drawn between, and each choice builds the Plan again", async () => {
        const builds = countBuilds("Plan", programOf(ex.planNestedRail));
        const restore = boundFrame(2000);
        onTestFinished(() => { restore(); builds.restore(); });
        const { container: c } = await h.mount(ex.planNestedRail, { program: builds.program });
        await settle();
        await waitFor(() => expect(drawn(c)).toBe(rowsOf()), { timeout: 120_000 });
        // Hall 1 folded, as a planner folds it: its lines and presses go.
        fireEvent.click(band(c, "H-1")!);
        await settle();
        await waitFor(() => expect(band(c, "H-1")!.getAttribute("aria-expanded")).toBe("false"));
        const folded = rowsOf(["H-1"]);
        expect(drawn(c)).toBe(folded);

        const KEY = "ex.planNestedRail.rows";
        /** A choice of the rows source, as the rail writes it, and what it cost and drew: every state drawn on the way. */
        const choose = async (field: string | undefined, value?: string) => {
            const runs = builds.runs;
            const decodes = builds.decodes;
            const from = h.requests().length;
            const before = drawn(c);
            const seen: string[] = [];
            const observer = new MutationObserver(() => { const now = drawn(c); if (seen.at(-1) !== now) seen.push(now); });
            observer.observe(slot(c, "main")!, { subtree: true, childList: true, attributes: true });
            const where = new SortedMap(field === undefined ? [] : [[field, variant("values", [text(value!)])] as const], compareFor(StringType));
            try {
                await act(async () => { getStore().write(KEY, encodeState({ ...decodeState(getStore().read(KEY)!), preset: none, where } as never)); });
                await settle();
            } finally {
                observer.disconnect();
            }
            const final = drawn(c);
            return {
                final,
                between: seen.filter((state) => state !== before && state !== final),
                runs: builds.runs - runs,
                decodes: builds.decodes - decodes,
                requests: h.requests().slice(from).filter((request) => request.dataset === HALLS)
                    .map((request) => `${request.kind}${request.query.get("index") === null ? "" : ` ${request.query.get("index")}`}`),
            };
        };

        const line = await choose("line", "L-2.1");
        expect(line.final).toBe("H-2 L-2.1 P-2.1.1 P-2.1.2 P-2.1.3");
        const press = await choose("press", "P-3.2.2");
        expect(press.final).toBe("H-3 L-3.2 P-3.2.2");
        const cleared = await choose(undefined);
        expect(cleared.final).toBe(folded);
        expect(band(c, "H-1")!.getAttribute("aria-expanded")).toBe("false");
        // Each choice drew the rows it ends on, and nothing else on the way.
        expect([line.between, press.between, cleared.between]).toEqual([[], [], []]);
        // What each choice cost: the page's block run again once and the Plan's payload decoded again once; the rows source
        // read through the chosen field's index — its runs found, then a page of them — and, cleared, the rows it held.
        expect(Object.fromEntries(Object.entries({ line, press, cleared }).map(([name, step]) =>
            [name, { runs: step.runs, decodes: step.decodes, requests: step.requests }]))).toEqual({
            line: { runs: 1, decodes: 1, requests: ["find plan_rail_halls_by_line", "page plan_rail_halls_by_line"] },
            press: { runs: 1, decodes: 1, requests: ["find plan_rail_halls_by_press", "page plan_rail_halls_by_press"] },
            cleared: { runs: 1, decodes: 1, requests: [] },
        });
    }, 600_000);

    test("a line and a press are Set fields: the rail takes one exact value of either, and refuses a prefix, a range and two values", async () => {
        const rail = await bindRail(() => Slice.bindRecords("spec.planNestedRail.choices", {
            rows: {
                source: Data.bindPaged(ex.planRailHalls, {
                    indexes: ["plan_rail_halls_by_name", "plan_rail_halls_by_line", "plan_rail_halls_by_press", "plan_rail_halls_in_time"],
                }),
                fields: { name: { label: "Hall" }, line: { label: "Line" }, press: { label: "Press" } }, search: ["name", "line", "press"],
            },
        }), ["fields"]);
        const part = rail.part("rows");
        for (const [field, value] of [["line", "L-2.1"], ["press", "P-3.2.2"]] as const) {
            const config = part.config.fields.find((f) => stringEqual(f.fieldId, field))!;
            // Its editor offers no prefix ("All starting with …") and no range, and takes one value.
            expect({ set: config.set, multiple: config.multiple, kind: config.kind }).toEqual({ set: true, multiple: false, kind: "string" });
            expect(() => part.prefix(field, value.slice(0, 3))).toThrow("Choose an exact value for this field");
            expect(() => part.range(field, text("A"), text("Z"))).toThrow("This field does not support a range");
            expect(() => part.choose(field, [text(value), text("L-1.1")])).toThrow("Choose one value");
        }
        // The hall's name, a plain String, takes a prefix: it narrows the halls alone, as the page means it to.
        part.prefix("name", "Hall");
        const chosen = part.read().where.get("name");
        expect(chosen?.type === "prefix" && stringEqual(chosen.value, "Hall")).toBe(true);
    }, 600_000);
});

// ============================================================================
// The windows drawn with the latest root's seam (#1865)
// ============================================================================

/**
 * A page whose presses' `match` reads the presses an input pins, bound in the page's block: no choice of the rail's
 * narrows them, so what moves the rows drawn is the `match` alone, as the input is written. The input's note is the
 * footer's, read by no series: written alone, the payload is decoded anew and its seam is the same.
 */
const pinned = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const slice = $.let(Slice.bindRecords("plan.nested.pinned", {
        rows: {
            source: Data.bindPaged(ex.planRailHalls, { indexes: ["plan_rail_halls_by_name", "plan_rail_halls_in_time"] }),
            fields: { name: { label: "Hall" } }, search: ["name"],
        },
    }));
    const pins = $.let(Data.bind(fx.planRailPinned));
    const pin = $.const(pins.read());
    // The presses alone are what the series read: the note moves no function of theirs.
    const presses = $.const(pin.presses);
    return Plan({
        axis: Plan.axis({ window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-11-02T00:00:00Z") }, resolution: "day" }),
        slice: { slice }, footer: [{ text: pin.note }],
        series: [Plan.series.group(ex.RailHall, {
            key: "halls", title: "Halls", label: (hall) => hall.name,
            children: Plan.children("lines", [Plan.series.group(ex.RailLine, {
                key: "lines", title: "Lines", label: (line) => line.name,
                match: (line) => line.presses.keys().isDisjointFrom(presses).not(),
                children: Plan.children("presses", [Plan.series.heat(ex.RailPress, {
                    key: "presses", title: "Presses", label: (press) => press.name,
                    match: (_press, key) => presses.has(key),
                    cells: Plan.heatCells(Plan.values("load", (load) => ({ value: some(load) })), { min: 0, max: 1 }),
                })]),
            })]),
        })],
    });
}))) };

/** Each window the nested series' wrapper hands on from now, until the test ends. */
function handed(): PlanNestedPaged[] {
    const windows: PlanNestedPaged[] = [];
    setNestedPagedProbe((paged) => { windows.push(paged); });
    onTestFinished(() => setNestedPagedProbe(undefined));
    return windows;
}

describe("the windows of rows read lean are drawn with the latest root's seam (#1865)", () => {
    test("a `match` that moved is drawn: the input the page's presses' `match` reads is written, and each window is made again with the new seam", async () => {
        const restore = boundFrame(2000);
        onTestFinished(restore);
        const { container: c } = await h.mount(pinned);
        await settle();
        await waitFor(() => expect(drawn(c)).toBe("H-1 L-1.1 P-1.1.1 H-2 H-3"), { timeout: 120_000 });
        const windows = handed();
        await h.write(fx.planRailPinned, { presses: new Set(["P-2.2.3"]), note: "" });
        await settle();
        await waitFor(() => expect(drawn(c)).toBe("H-1 H-2 L-2.2 P-2.2.3 H-3"), { timeout: 60_000 });
        expect(windows.map((window) => window.how)).toContain("whole");
    }, 600_000);

    test("a page evaluated again with nothing the series read moved makes no window again — decoded anew the same, and with only its footer's note moved: the seam held stands", async () => {
        const restore = boundFrame(2000);
        onTestFinished(restore);
        const { container: c } = await h.mount(pinned);
        await settle();
        await waitFor(() => expect(drawn(c)).toBe("H-1 L-1.1 P-1.1.1 H-2 H-3"), { timeout: 120_000 });
        const windows = handed();
        // Its payload decoded anew from the same bytes.
        await evaluateAgain();
        await settle();
        // The note alone written: the page's block runs again and its payload, whose footer moved, is decoded anew —
        // every function in it made anew, the series' the same.
        await h.write(fx.planRailPinned, { presses: new Set(["P-1.1.1"]), note: "Week 41" });
        await settle();
        await waitFor(() => expect(slot(c, "footer")!.textContent).toContain("Week 41"), { timeout: 60_000 });
        expect(windows.filter((window) => window.how === "whole").map((window) => window.offset)).toEqual([]);
        expect(drawn(c)).toBe("H-1 L-1.1 P-1.1.1 H-2 H-3");
    }, 600_000);
});
