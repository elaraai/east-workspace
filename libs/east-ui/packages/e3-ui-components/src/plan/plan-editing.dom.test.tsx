/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Every change is a draft (#880) — each dropped job drafts the entry its row
 * came from, drawn where it was made with the Sheet's marks; Undo and Redo
 * through the history bar and the keys; Discard; and Save as ONE checked batch
 * whose drafts retire only once the source reads back what it committed. What
 * the session cannot do says so in the frame's banners, with their Retry and
 * Discard (#1193, PB24). Every test runs inline and paged: the behaviour is
 * the canvas's, whatever the source. And, paged alone, a Save whose answer
 * comes only after the canvas has heard of another writer's later change
 * (#1599): the canvas is never put back at the presses as the Save left them.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { DictType, East, StringType, equalFor, none, some, variant } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { initializeStore } from "@elaraai/east-ui-components/internal";
import { UIStore, getRegisteredPlatformImplementations } from "@elaraai/east-ui-components";
import { Plan } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import { patchRecord, type E3Request } from "../e3-web.test-utils.js";
import { Ruled, ruled } from "../shared/functions.test-utils.js";
import type { PlanRootValue } from "./index.js";
import { usePlanEditing } from "./use-plan-editing.js";
import {
    PRESSES_DATASET, PRESSES_RECORD, Presses, SEED, type PressValue,
    banner, bannerAction, dropCellOf, dropJob, history, historyButton, hoverJob, jobsDrawn, key, markOf, marks,
    canvasHarness, mountCanvas, releaseCanvases, settle, statusLine, type EditingCanvas,
} from "./plan-editing.test-utils.js";

// The paged canvases' presses, on e3.
const h = canvasHarness();

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

beforeEach(() => { initializeStore(new UIStore()); });
afterEach(() => {
    cleanup();
    releaseCanvases();
    localStorage.clear();
});

const pressesEqual = equalFor(Presses);
/** Whether two sets of presses hold the same — East's equality over them. */
const samePresses = (a: ReadonlyMap<string, PressValue>, b: ReadonlyMap<string, PressValue>) => pressesEqual(new Map(a), new Map(b));
/** What each gesture was, in order. */
const origins = (canvas: EditingCanvas) => canvas.patches.map((p) => p.origin.type);
/** Each gesture's label, in order. */
const labels = (canvas: EditingCanvas) => canvas.patches.map((p) => p.label);
/** The jobs each press draws, as the canvas draws them. */
const jobs = (c: HTMLElement, presses: readonly string[] = ["p1", "p2", "p3"]) => presses.map((p) => jobsDrawn(c, p));
/** A job another writer puts on a press — in the axis's second week. */
const ELSEWHERE = { at: variant("time", new Date("2026-07-06T00:00:00Z")) };

for (const arm of ["inline", "paged"] as const) {
    describe(`${arm}: every change is a draft (#880)`, () => {
        test("a job dropped on a press drafts that press — drawn and marked pending there, one patch, nothing written", async () => {
            const canvas = await mountCanvas({ arm });
            const c = canvas.container;
            expect(dropCellOf(c, "p2")).not.toBeNull();
            await dropJob(canvas, "job-1", "p2");
            // The canvas draws the drafted press: its job, and the pending mark.
            expect(jobsDrawn(c, "p2")).toEqual(["job-1"]);
            expect(marks(c)).toEqual({ p2: "pending" });
            // One gesture, one patch — the press's whole entry drafted.
            expect(labels(canvas)).toEqual(["Drop job-1 on Press 2"]);
            expect(origins(canvas)).toEqual(["drop"]);
            expect(canvas.patches[0]!.draftChanges.map((d) => d.id)).toEqual(["p2"]);
            // A draft: nothing saved, the source as it was.
            expect(canvas.applies).toHaveLength(0);
            expect((await canvas.stored()).get("p2")!.jobs.size).toBe(0);
            expect(samePresses(await canvas.stored(), SEED)).toBe(true);
            expect(historyButton(canvas, "Save").disabled).toBe(false);
        });

        test("Undo and Redo walk the gestures — through the history bar and the keys", async () => {
            const canvas = await mountCanvas({ arm });
            const c = canvas.container;
            await dropJob(canvas, "job-1", "p1");
            await dropJob(canvas, "job-2", "p2");
            expect(jobs(c)).toEqual([["job-1"], ["job-2"], []]);
            await history(canvas, "Undo");
            expect(jobs(c)).toEqual([["job-1"], [], []]);
            expect(marks(c)).toEqual({ p1: "pending" });
            // Ctrl+Z undoes, as ⌘Z does.
            await key(c, { key: "z", ctrlKey: true });
            expect(jobs(c)).toEqual([[], [], []]);
            expect(marks(c)).toEqual({});
            expect(historyButton(canvas, "Undo").disabled).toBe(true);
            // Ctrl+Shift+Z and Ctrl+Y redo.
            await key(c, { key: "z", ctrlKey: true, shiftKey: true });
            expect(jobs(c)).toEqual([["job-1"], [], []]);
            await key(c, { key: "y", ctrlKey: true });
            expect(jobs(c)).toEqual([["job-1"], ["job-2"], []]);
            await key(c, { key: "z", metaKey: true });
            expect(jobs(c)).toEqual([["job-1"], [], []]);
            await key(c, { key: "Z", metaKey: true, shiftKey: true });
            expect(jobs(c)).toEqual([["job-1"], ["job-2"], []]);
            await history(canvas, "Undo");
            await history(canvas, "Redo");
            expect(jobs(c)).toEqual([["job-1"], ["job-2"], []]);
            expect(origins(canvas)).toEqual(["drop", "drop", "undo", "undo", "redo", "redo", "undo", "redo", "undo", "redo"]);
            expect(canvas.applies).toHaveLength(0);
            expect(samePresses(await canvas.stored(), SEED)).toBe(true);
        });

        test("canDrop refuses before a draft — the refused press shows ⊘, and nothing is drafted", async () => {
            const canvas = await mountCanvas({ arm, onlyPress1: true });
            const c = canvas.container;
            const letGo = await hoverJob(canvas, "job-1", "p2");
            expect(dropCellOf(c, "p2")!.hasAttribute("data-drop-invalid")).toBe(true);
            await letGo();
            expect(canvas.patches).toHaveLength(0);
            expect(marks(c)).toEqual({});
            expect(jobsDrawn(c, "p2")).toEqual([]);
            // The press it admits takes the job.
            await dropJob(canvas, "job-1", "p1");
            expect(jobsDrawn(c, "p1")).toEqual(["job-1"]);
            expect(labels(canvas)).toEqual(["Drop job-1 on Press 1"]);
        });

        test("Discard drops every draft at once, and the history with them", async () => {
            const canvas = await mountCanvas({ arm });
            const c = canvas.container;
            await dropJob(canvas, "job-1", "p1");
            await dropJob(canvas, "job-2", "p2");
            await history(canvas, "Discard");
            expect(marks(c)).toEqual({});
            expect(jobs(c)).toEqual([[], [], []]);
            expect(origins(canvas)).toEqual(["drop", "drop", "discard"]);
            expect(historyButton(canvas, "Undo").disabled).toBe(true);
            expect(historyButton(canvas, "Save").disabled).toBe(true);
            expect(canvas.applies).toHaveLength(0);
        });

        test("Save sends ONE checked batch — and its drafts retire only once the source reads back what it committed", async () => {
            const canvas = await mountCanvas({ arm });
            const c = canvas.container;
            await dropJob(canvas, "job-1", "p1");
            await dropJob(canvas, "job-2", "p2");
            await history(canvas, "Save");
            // One request for the two gestures, written once.
            expect(canvas.applies).toHaveLength(1);
            expect(await canvas.writes()).toBe(1);
            const stored = await canvas.stored();
            expect([...stored.get("p1")!.jobs.keys()]).toEqual(["job-1"]);
            expect([...stored.get("p2")!.jobs.keys()]).toEqual(["job-2"]);
            // Committed — but not read back yet: the drafts stand.
            expect(statusLine(canvas)).toBe("Saved — reading it back…");
            expect(marks(c)).toEqual({ p1: "pending", p2: "pending" });
            await canvas.confirm();
            // Read back: the source's own rows, as the drafts drew them — no longer drafts.
            expect(marks(c)).toEqual({});
            expect(statusLine(canvas)).toBeNull();
            expect(jobs(c)).toEqual([["job-1"], ["job-2"], []]);
            expect(historyButton(canvas, "Save").disabled).toBe(true);
            expect(canvas.applies).toHaveLength(1);
        });

        test("a source that moves under pending drafts carries them over: another writer's job on another press stands beside them, Save stays on, and Undo stands — none of the drafts moved", async () => {
            const canvas = await mountCanvas({ arm });
            const c = canvas.container;
            await dropJob(canvas, "job-1", "p1");
            // Another writer puts a job on Press 2.
            await canvas.move(new Map([...SEED, ["p2", { ...SEED.get("p2")!, jobs: new Map([["job-9", ELSEWHERE]]) }]]));
            expect(banner(c, "stale")).toBeNull();
            expect(statusLine(canvas)).toBeNull();
            // The draft, over the source as it now stands.
            expect(jobs(c)).toEqual([["job-1"], ["job-9"], []]);
            expect(marks(c)).toEqual({ p1: "pending" });
            expect(historyButton(canvas, "Save").disabled).toBe(false);
            // The other writer's job is on another press: no draft moved, and the history stands — Undo takes the drop
            // back still, and Redo puts it there again. The canvas takes a gesture.
            expect(historyButton(canvas, "Undo").disabled).toBe(false);
            await history(canvas, "Undo");
            expect([jobs(c), marks(c)]).toEqual([[[], ["job-9"], []], {}]);
            await history(canvas, "Redo");
            expect([jobs(c), marks(c)]).toEqual([[["job-1"], ["job-9"], []], { p1: "pending" }]);
            expect(dropCellOf(c, "p3")).not.toBeNull();
            await history(canvas, "Save");
            expect(canvas.applies).toHaveLength(1);
        });

        test("an acknowledgement lost after the write leaves its Save to ask again while the editing goes on — Undo and the canvas take their gestures, Discard waits — and Retry sends the SAME request, written once, what was dropped since left to save", async () => {
            const canvas = await mountCanvas({ arm });
            const c = canvas.container;
            await dropJob(canvas, "job-1", "p1");
            canvas.loseNextAck();
            await history(canvas, "Save");
            // The banner says so, with its Retry; the toolbar keeps one row.
            expect(banner(c, "unknown")!.textContent).toContain("Acknowledgement lost");
            expect(c.querySelector('[data-frame-slot="toolbar"] [role="alert"]')).toBeNull();
            // A Save never stops the editing: Undo is on, and the canvas takes a drop. Discard waits for the answer.
            expect([historyButton(canvas, "Undo").disabled, historyButton(canvas, "Discard").disabled]).toEqual([false, true]);
            expect(dropCellOf(c, "p1")).not.toBeNull();
            await dropJob(canvas, "job-2", "p1");
            // The drop is a gesture of the history, as any other.
            expect(labels(canvas)).toEqual(["Drop job-1 on Press 1", "Drop job-2 on Press 1"]);
            await bannerAction(c, "unknown", "apply");
            expect(banner(c, "unknown")).toBeNull();
            expect(canvas.queryByRole("alert")).toBeNull();
            // The request as it was first sent, the drop made since no part of it.
            expect(canvas.applies).toHaveLength(2);
            expect(canvas.applies[1]).toEqual(canvas.applies[0]);
            expect(await canvas.writes()).toBe(1);
            expect([...(await canvas.stored()).get("p1")!.jobs.keys()]).toEqual(["job-1"]);
            await canvas.confirm();
            // Read back: the first drop is the source's, and the second is what is left to save.
            expect(marks(c)).toEqual({ p1: "pending" });
            expect(jobs(c).map((drawn) => [...drawn].sort())).toEqual([["job-1", "job-2"], [], []]);
            expect(historyButton(canvas, "Save").disabled).toBe(false);
        });

        test("the author's check marks the press it refuses — and Save waits for it", async () => {
            const canvas = await mountCanvas({ arm, ready: true });
            const c = canvas.container;
            await dropJob(canvas, "job-1", "p1");
            expect(markOf(c, "p1")).toBe("pending");
            await dropJob(canvas, "job-2", "p1");
            expect(markOf(c, "p1")).toBe("invalid");
            expect(historyButton(canvas, "Save").disabled).toBe(true);
            // Press 2 has no crew: a job there waits for one.
            await dropJob(canvas, "job-1", "p2");
            expect(markOf(c, "p2")).toBe("incomplete");
            expect(historyButton(canvas, "2 issues").disabled).toBe(false);
            await history(canvas, "Undo");
            await history(canvas, "Undo");
            expect(marks(c)).toEqual({ p1: "pending" });
            expect(historyButton(canvas, "Save").disabled).toBe(false);
        });
    });
}

test("a row whose function alone another takes the place of is drafted, and one with the same function made again is not (#2165)", () => {
    const Rules = DictType(StringType, Ruled);
    const program = East.function([Rules], Plan.Types.Root, ($, rules) => {
        const onApply = $.const(East.function([Editing.Types.ChangeSet(Ruled, StringType)], Editing.Types.ApplyResult, () => variant("applied", { revision: none })));
        return Plan.Root({
            axis: Plan.axis({ window: { min: new Date("2026-06-29T00:00:00Z"), max: new Date("2026-09-21T00:00:00Z") }, resolution: "week" }), data: rules,
            series: [Plan.series.span(Ruled, { key: "presses", title: "Presses", label: (press) => press.name, runs: () => [] })], editing: { onApply },
        });
    });
    const value = East.compile(program, getRegisteredPlatformImplementations())(new Map([["p1", ruled(1n)]])) as PlanRootValue;
    const hook = renderHook(() => usePlanEditing({ value, data: value, rows: [], origin: new Map(), storageKey: "plan-2165", labelOf: (row) => row }));
    /** The entries drafted once a gesture has given Press 1 a function that adds `n`. */
    const draftedBy = (n: bigint) => {
        act(() => {
            const { session } = hook.result.current;
            const version = (rule: bigint) => ({ draft: variant("value", ruled(rule)), wire: undefined, place: some(variant("keyOrder", null)) });
            session.record([{ id: "p1", before: session.entries.get("p1") ?? version(1n), after: version(n) }], "typed", "Another rule");
        });
        return [...hook.result.current.drafted.drafts.keys()];
    };
    expect([draftedBy(2n), draftedBy(1n)]).toEqual([["p1"], []]);
});

describe("paged: a Save's answer that comes late (#1599)", () => {
    test("a Save whose answer comes after the canvas has heard of another writer's later job on another press never takes the canvas back to the presses as the Save left them: their job stays drawn, the Save is read back where the canvas reads, and e3 refuses none of its reads", async () => {
        const canvas = await mountCanvas({ arm: "paged" });
        const c = canvas.container;
        // Every answer e3 gives the canvas's reads of the presses, from here.
        const reads = h.e3.answers((request: E3Request) => request.kind !== "mutate" && request.dataset === PRESSES_DATASET);
        await dropJob(canvas, "job-1", "p1");
        // The Save commits, and its answer is held on its way back.
        const answer = h.e3.holdAnswers((request: E3Request) => request.kind === "mutate" && request.record === PRESSES_RECORD);
        // The canvas hears nothing between the Save's commit and the other writer's, as `E3Harness.late` scripts it: a
        // poll of its own answered there would tell it of the Save's commit alone, and the read it then made — held as a
        // read back is — would reach e3 only after the other writer had committed, refused in an order this does not script.
        const polls = h.e3.hold((request: E3Request) => request.kind === "status");
        await history(canvas, "Save");
        await answer.holding;
        // Another writer puts a job on Press 2, after the Save's commit; the canvas hears of it, and reads it.
        const saved = await canvas.stored();
        await patchRecord(h.e3, h.workspace, records.planPresses, new Map([...saved, ["p2", { ...saved.get("p2")!, jobs: new Map([["job-9", ELSEWHERE]]) }]]));
        await act(async () => { polls.release(); });
        await h.poll();
        await canvas.confirm();
        expect(jobs(c)).toEqual([["job-1"], ["job-9"], []]);
        // Only then the Save's answer: it names the presses as the Save left them, which the canvas has passed.
        await act(async () => { answer.release(); });
        await canvas.confirm();
        expect(jobs(c)).toEqual([["job-1"], ["job-9"], []]);
        // Read back where the canvas reads: nothing left to save, no Save out.
        expect([marks(c), statusLine(canvas), historyButton(canvas, "Save").disabled]).toEqual([{}, null, true]);
        // Saved once: the one request from here, beside the other writer's commit.
        expect([canvas.applies.length, await canvas.writes()]).toEqual([1, 2]);
        expect(reads.filter((answer) => answer.status >= 400).length, "e3 refuses none of the canvas's reads: it is never asked for presses as they no longer are").toBe(0);
    });
});

describe("the narrow layout (#880)", () => {
    const realRect = Element.prototype.getBoundingClientRect;
    const realObserver = globalThis.ResizeObserver;
    /** Every ResizeObserver the frame and the canvas made — fired as a browser fires them when their container resizes. */
    const observers = new Set<ResizeObserverProbe>();
    class ResizeObserverProbe {
        constructor(readonly callback: ResizeObserverCallback) {}
        observe(): void { observers.add(this); }
        unobserve(): void {}
        disconnect(): void { observers.delete(this); }
    }
    beforeEach(() => { (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverProbe; });
    afterEach(() => {
        Element.prototype.getBoundingClientRect = realRect;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = realObserver;
        observers.clear();
    });

    /** The container narrows to `px`: every element measures it, every observer fires, and the canvas measures again on the next frame. */
    async function narrowTo(px: number): Promise<void> {
        Element.prototype.getBoundingClientRect = function () {
            return { left: 0, top: 0, right: px, bottom: 600, width: px, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        };
        await act(async () => {
            for (const ro of [...observers]) ro.callback([], ro as unknown as ResizeObserver);
            await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
        });
        await settle();
    }

    for (const arm of ["inline", "paged"] as const) {
        test(`${arm}: drafts made on the canvas wear their marks on their cards once it narrows — the history riding the toolbar's second row`, async () => {
            const canvas = await mountCanvas({ arm, ready: true });
            const c = canvas.container;
            expect(c.querySelector("[data-plan-narrow]")).toBeNull();
            await dropJob(canvas, "job-1", "p1");
            // Press 2 has no crew: its job waits for one.
            await dropJob(canvas, "job-2", "p2");
            expect(marks(c)).toEqual({ p1: "pending", p2: "incomplete" });
            await narrowTo(360);
            expect(c.querySelector("[data-plan-narrow]")).toBeTruthy();
            expect(c.querySelector("[data-plan-row]")).toBeNull();
            // A phone's frame: the history is the toolbar's second row (Mobile Builder Frame Spec.md FR6).
            expect(c.querySelector("[data-frame-slot='sessionRow'] [data-slot='history'][data-history-form='phone']")).toBeTruthy();
            // Each card wears its press's draft mark, its own refusal among them, as its row did.
            expect(marks(c)).toEqual({ p1: "pending", p2: "incomplete" });
            await history(canvas, "Undo");
            expect(marks(c)).toEqual({ p1: "pending" });
            await history(canvas, "Undo");
            expect(marks(c)).toEqual({});
        });
    }
});
