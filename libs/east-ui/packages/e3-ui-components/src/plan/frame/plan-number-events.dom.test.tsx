/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Event kinds on a number axis (`planNumberAxisEvents`):
 * - instant Float marks (`at: "day"`) and Float spans (`start`..`end`) placed on a `Plan.axis.number` scale;
 * - clicking a sample shows its kind, title, Reading and Note in the inspector (with no "0 h" / "Hours" stat);
 * - editing Reading + Save patches the record; editing + Discard restores it;
 * - dropping a Treatment library card on Batch B at Day 9 creates a treatment starting at 9 (ending at 11.5);
 * - dragging the 2.25 sample one step right preserves its fractional offset and lands at 3.25;
 * - paged numeric `Slice.bindRecords` sources (`index.on(["day"])`) filter by number window.
 */

import { describe, test, expect } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, some } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { layOut } from "@elaraai/east-ui-components/testing";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-events";
import { boundFrame } from "../../sheet/frame.test-utils.js";
import { rowKeyOf, type PlanRowId } from "../model.js";
import { dragTo } from "../plan-move.test-utils.js";
import { act, el, entry, madeFrom, planHarness, rowAt, settle, slot } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-events": ex });
Element.prototype.scrollTo ??= function scrollTo() { /* jsdom lays nothing out */ };

const DRAG = { drag: true } as const;
const BATCH_A = entry("batches", "A");
const BATCH_A_MARKS = entry("batches.marks", "A");
const BATCH_B = entry("batches", "B");

const SAVE = editingMessages.apply();
const DISCARD = editingMessages.discard();

const plotOf = (c: HTMLElement, row: PlanRowId) => c.querySelector<HTMLElement>(`${rowAt(row)} [data-plan-plot]`)!;
const sampleMark = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`${rowAt(BATCH_A_MARKS)} [role="button"]${el("data-mark", "sample", key)}`);
const treatmentRun = (c: HTMLElement, key: string, row = BATCH_B) => c.querySelector<HTMLElement>(`${rowAt(row)} ${el("data-run", "treatment", key)}`);
const inspectorPane = (c: HTMLElement) => slot(c, "end")!;
const libraryPane = (c: HTMLElement) => slot(c, "start")!;
const fieldOf = (c: HTMLElement, key: string) => inspectorPane(c).querySelector<HTMLElement>(`[data-inspector-fields="form"] [data-field=${JSON.stringify(key)}]`)!;
const historyButton = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole("button", { name }) as HTMLButtonElement;

async function press(node: Element) {
    await act(async () => {
        fireEvent.mouseDown(node, { button: 0 });
        fireEvent.click(node);
    });
    await settle();
}

async function selectElement(node: Element) {
    fireEvent.click(node);
    await settle();
}

async function setNumberField(c: HTMLElement, key: string, value: string) {
    const user = userEvent.setup();
    const input = fieldOf(c, key).querySelector<HTMLInputElement>("input")!;
    await user.clear(input);
    await settle();
    for (const ch of value) {
        await user.type(input, ch);
        await settle();
    }
    await user.keyboard("{Enter}");
    await settle();
}

const PLOT_LEFT = 200;
const STEP_PX = 60;
const STEPS = 16;
const OFF = { x: 20, y: 900 };

function layOutNumberPlots(c: HTMLElement, rows: readonly PlanRowId[]): (row: PlanRowId) => number {
    const rects = new Map<Element, { left: number; top: number; width: number; height: number }>();
    const tops = new Map<string, number>();
    rows.forEach((row, i) => {
        rects.set(plotOf(c, row), { left: PLOT_LEFT, top: 40 * i, width: STEPS * STEP_PX, height: 32 });
        tops.set(rowKeyOf(row), 40 * i + 16);
    });
    layOut(rects);
    return (row) => tops.get(rowKeyOf(row))!;
}

describe("event kinds on a number axis (planNumberAxisEvents)", () => {
    const mountLab = async () => {
        const restore = boundFrame(2000);
        try {
            const mounted = await h.mount(ex.planNumberAxisEvents, DRAG);
            await settle();
            await waitFor(() => {
                expect(sampleMark(mounted.container, "S-2")).not.toBeNull();
                expect(treatmentRun(mounted.container, "T-1")).not.toBeNull();
            });
            return { container: mounted.container, restore };
        } catch (err) {
            restore();
            throw err;
        }
    };

    test("places samples (1.5, 2.25 in Day 2, 8.0 past now 7.44) and treatment (3.0..5.5) with no time-hours stats", async () => {
        const { container, restore } = await mountLab();
        try {
            // Nothing selected: inspector shows event count and never shows "Hours" or "0 h".
            const emptyInspector = inspectorPane(container);
            expect(emptyInspector.querySelector('[data-count="events"]')?.textContent).toContain("4");
            expect(emptyInspector.querySelector('[data-count="hours"]')).toBeNull();
            expect(emptyInspector.textContent ?? "").not.toMatch(/\b0\s*h\b|\bHours\b/);

            // Sample S-2 at 2.25 sits inside Day 2's column [2/16, 3/16) = [0.125, 0.1875).
            const s2 = sampleMark(container, "S-2")!;
            const s2Frac = Number(s2.getAttribute("data-plan-frac"));
            expect(s2Frac).toBeCloseTo(2.25 / 16, 4);
            expect(s2Frac).toBeGreaterThanOrEqual(2 / 16);
            expect(s2Frac).toBeLessThan(3 / 16);

            // Sample S-3 at 8.0 sits past now = 7.44 (7.44 / 16 = 0.465).
            const s3 = sampleMark(container, "S-3")!;
            const s3Frac = Number(s3.getAttribute("data-plan-frac"));
            expect(s3Frac).toBeCloseTo(8.0 / 16, 4);
            expect(s3Frac).toBeGreaterThan(7.44 / 16);

            // Treatment T-1 on Batch B spans 3.0 to 5.5 ([3/16, 5.5/16] = [18.75%, width 15.625%]).
            const t1 = treatmentRun(container, "T-1")!;
            expect(parseFloat(t1.style.left)).toBeCloseTo((3.0 / 16) * 100, 3);
            expect(parseFloat(t1.style.width)).toBeCloseTo(((5.5 - 3.0) / 16) * 100, 3);
        } finally {
            restore();
        }
    });

    test("clicking the 2.25 sample shows Sample, title, Reading and Note; Save patches samples and Discard restores", async () => {
        const { container, restore } = await mountLab();
        try {
            await selectElement(sampleMark(container, "S-2")!);
            const insp = inspectorPane(container);
            expect(insp.querySelector("[data-inspector-kind]")?.textContent).toBe("Sample");
            expect(insp.querySelector("[data-inspector-title]")?.textContent).toBe("Day 2 assay");
            expect(insp.querySelector('[data-fact="resource"]')?.textContent).toBe("Batch A");
            expect(insp.querySelector('[data-fact="at"]')?.textContent).toBe("2.25");
            expect(fieldOf(container, "reading").textContent).toContain("Reading");
            expect(fieldOf(container, "note").textContent).toContain("Note");
            expect(insp.textContent ?? "").not.toMatch(/\b0\s*h\b|\bHours\b/);

            // Edit Reading and Save -> commits patch to planLabSamples in e3.
            await setNumberField(container, "reading", "19.75");
            await press(historyButton(container, SAVE));
            await waitFor(async () => {
                const saved = await h.read(ex.planLabSamples);
                expect(saved.get("S-2")?.reading).toEqual(some(19.75));
            });

            // Edit Reading again and Discard -> restores 19.75 without patching e3.
            await setNumberField(container, "reading", "42.5");
            await press(historyButton(container, DISCARD));
            await waitFor(() => {
                const input = fieldOf(container, "reading").querySelector<HTMLInputElement>("input")!;
                expect(input.value).toBe("19.75");
            });
            const afterDiscard = await h.read(ex.planLabSamples);
            expect(afterDiscard.get("S-2")?.reading).toEqual(some(19.75));
        } finally {
            restore();
        }
    });

    test("dropping a Treatment library card on Batch B at Day 9 creates start=9..11.5; dragging 2.25 sample one step lands at 3.25", async () => {
        const { container, restore } = await mountLab();
        try {
            const yOf = layOutNumberPlots(container, [BATCH_A, BATCH_A_MARKS, BATCH_B]);

            // Drop Treatment library card ("feed", 2.5 units) onto Batch B at Day 9.
            const panel = libraryPane(container).querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
            const card = panel.querySelector<HTMLElement>(`[data-library-item=${JSON.stringify('(kind="treatment", key="feed")')}]`)!;
            expect(card).not.toBeNull();
            await dragTo(card, OFF, { x: PLOT_LEFT + 9.5 * STEP_PX, y: yOf(BATCH_B) });
            await settle();

            const createdKeys = madeFrom(container.querySelector<HTMLElement>(rowAt(BATCH_B))!, "data-run", "treatment", "feed");
            expect(createdKeys.length).toBe(1);
            const createdKey = createdKeys[0]!;
            const createdRun = treatmentRun(container, createdKey, BATCH_B)!;
            expect(parseFloat(createdRun.style.left)).toBeCloseTo((9.0 / 16) * 100, 3);
            expect(parseFloat(createdRun.style.width)).toBeCloseTo((2.5 / 16) * 100, 3);

            // Drag sample S-2 (2.25) one step right -> lands at 3.25.
            const s2 = sampleMark(container, "S-2")!;
            const fromX = PLOT_LEFT + 2.25 * STEP_PX;
            const toX = PLOT_LEFT + 3.25 * STEP_PX;
            await dragTo(s2, { x: fromX, y: yOf(BATCH_A_MARKS) }, { x: toX, y: yOf(BATCH_A_MARKS) });
            await settle();

            const movedS2 = sampleMark(container, "S-2")!;
            expect(Number(movedS2.getAttribute("data-plan-frac"))).toBeCloseTo(3.25 / 16, 4);

            // Save both changes and verify persisted Float fields in e3.
            await press(historyButton(container, SAVE));
            await waitFor(async () => {
                const treatments = await h.read(ex.planLabTreatments);
                const samples = await h.read(ex.planLabSamples);
                expect(treatments.get(createdKey)?.batch).toBe("B");
                expect(treatments.get(createdKey)?.start).toBe(9.0);
                expect(treatments.get(createdKey)?.end).toBe(11.5);
                expect(samples.get("S-2")?.day).toBe(3.25);
            });
        } finally {
            restore();
        }
    });

    test("paged numeric Slice.bindRecords source reads only events inside the numeric window", async () => {
        const pagedNumberPlan = {
            fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const batches = $.let(Record.bind(ex.planLabBatches, []));
                const samples = $.let(Record.bind(ex.planLabSamples));
                const sampleEntries = $.let(Data.bindPaged(ex.planLabSamples));
                const slice = $.let(Slice.bindRecords("dom.num.paged", {
                    sample: { source: Data.bindPaged(ex.planLabSamples, { indexes: ["plan_lab_samples_by_day"] }), fields: { day: { label: "Day" } }, range: "day" },
                }));
                return Plan({
                    id: "days-paged",
                    slice: { slice },
                    axis: Plan.axis.number({ window: { min: 0, max: 6 }, step: 1 }),
                    data: batches.read(),
                    series: [Plan.series.resources(ex.LabBatch, { key: "batches", title: "Batches", label: (b) => b.name })],
                    events: {
                        sample: Schedule.events(samples, {
                            name: "Sample", icon: "flask", title: "title", at: "day",
                            resource: { field: "batch", of: "batches" }, entries: sampleEntries,
                        }),
                    },
                });
            }))),
        };
        const { container } = await h.mount(pagedNumberPlan, DRAG);
        // Only samples in [0, 6) are read (S-1 at 1.5, S-2 at 2.25); S-3 at 8.0 is outside.
        // Because sample is the only event kind on batches, it draws directly on Batch A's landing row (`batches`).
        await waitFor(() => {
            expect(container.querySelector(`${rowAt(BATCH_A)} [role="button"]${el("data-mark", "sample", "S-1")}`)).not.toBeNull();
            expect(container.querySelector(`${rowAt(BATCH_A)} [role="button"]${el("data-mark", "sample", "S-2")}`)).not.toBeNull();
        });
        expect(container.querySelector(`${rowAt(BATCH_A)} [role="button"]${el("data-mark", "sample", "S-3")}`)).toBeNull();
    });
});
