/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * How a run lands on the board (`run-landing.ts`): where a panel scrolls to for its changes; the wait for its banner and for
 * every panel to rest, and what stops it; the order the bookings come in, across the panels and down each, a Table's chips as
 * the cards; what a resource holds as a link reaches it, or leaves it; a summary's bar after what is under it; and each link
 * drawn from its own booking, whatever another kind's key. jsdom lays nothing out: each element says where it stands.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { RUN_BOOKINGS_MS, RUN_LINK_AFTER_MS, RUN_LINK_MS, RUN_STEP_MS, RunPlaces, bringRunIntoView, runScroll, stageRun, type LandedLink, type RunStretch } from "./run-landing.js";
import { ROW_H } from "./timeline-layout.js";

const row = (i: number, rows = 1): RunStretch => ({ top: i * ROW_H, height: rows * ROW_H });
/** Whether the viewer asked for less motion, in a test. */
let less = false;

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: less }));
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const [left = 0, top = 0, width = 10, height = 10] = (this.getAttribute("data-at") ?? "").split(" ").filter(Boolean).map(Number);
        return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON() {} };
    });
});
afterEach(() => { less = false; document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

function html(markup: string): HTMLElement {
    const root = document.createElement("div");
    root.innerHTML = markup;
    document.body.append(root);
    return root;
}

describe("where a panel scrolls to", () => {
    const view = 10 * ROW_H;
    test.each<[string, readonly RunStretch[], number, number | undefined]>([
        ["nothing changed", [], 0, undefined],
        ["all of it in view already", [row(2), row(9)], 0, undefined],
        ["one row under the view: to the middle of the room, on a row's edge", [row(20)], 0, 16 * ROW_H],
        ["one row over the view", [row(1)], 12 * ROW_H, 0],
        ["several that fit, one of them out of view: all of them in the middle", [row(8), row(13)], 0, 6 * ROW_H],
        ["as tall as the room", [row(5), row(14)], 0, 5 * ROW_H],
        ["taller than the room: its first row at the top", [row(5), row(40)], 0, 5 * ROW_H],
        ["a booking of several bins counts whole", [row(9, 4)], 0, 6 * ROW_H],
    ])("%s", (_name, changed, at, to) => { expect(runScroll(changed, at, view)).toBe(to); });

    test("whatever it scrolls to holds every row that changed, where they fit", () => {
        for (let first = 0; first < 40; first++) for (let rows = 1; rows <= 10; rows++) for (const at of [0, 7 * ROW_H, 30 * ROW_H]) for (const room of [view, view + 17]) {
            const changed = [row(first), row(first + rows - 1)], to = runScroll(changed, at, room) ?? at;
            expect(to <= first * ROW_H && to + room >= (first + rows) * ROW_H, `${rows} rows from ${first}, at ${at}, in ${room}`).toBe(true);
        }
    });

    test("a panel that has no room yet is left where it is", () => { expect([runScroll([row(20)], 0, 0), runScroll([row(20)], 0, -48)]).toEqual([undefined, undefined]); });
});

describe("bringing the changes into view", () => {
    /** An open panel, scrolling as a browser does: some way at each look, until it is there. */
    function panel(places: RunPlaces, slot: string, changed: readonly RunStretch[], speed = 200) {
        const el = html("").appendChild(document.createElement("div"));
        Object.defineProperties(el, { clientHeight: { value: 10 * ROW_H + 48 }, scrollHeight: { value: 100 * ROW_H + 48 } });
        const asked: ScrollToOptions[] = [];
        let to = 0;
        el.scrollTo = ((options: ScrollToOptions) => {
            asked.push(options); to = options.top!;
            const step = () => { el.scrollTop += Math.sign(to - el.scrollTop) * Math.min(speed, Math.abs(to - el.scrollTop)); if (el.scrollTop !== to) setTimeout(step, 16); };
            setTimeout(step, 16);
        }) as typeof el.scrollTo;
        const leave = places.add(slot, () => ({ pane: { current: el }, pinned: 48, changed: () => changed }));
        return { el, asked, leave };
    }

    test("ready at once where nothing has to move, and nothing is scrolled", () => {
        const places = new RunPlaces(), { asked } = panel(places, "a", [row(2)]), ready = vi.fn();
        bringRunIntoView(places, null, ready);
        expect([ready.mock.calls.length, asked]).toEqual([1, []]);
    });

    test("every open panel goes to its own changes, a folded one's aside, unsnapped on its way; it is ready once all of them rest", () => {
        const places = new RunPlaces(), a = panel(places, "a", [row(20)]), b = panel(places, "b", [row(60)], 100), folded = panel(places, "c", [row(30)]), ready = vi.fn();
        folded.leave();
        bringRunIntoView(places, null, ready);
        expect([a.asked, b.asked, folded.asked]).toEqual([[{ top: 16 * ROW_H, behavior: "smooth" }], [{ top: 56 * ROW_H, behavior: "smooth" }], []]);
        vi.advanceTimersByTime(120);
        expect([a.el.scrollTop, ready.mock.calls.length, a.el.hasAttribute("data-snap-suspended")]).toEqual([16 * ROW_H, 0, true]);
        vi.advanceTimersByTime(600);
        expect([b.el.scrollTop, ready.mock.calls.length, a.el.hasAttribute("data-snap-suspended"), b.el.hasAttribute("data-snap-suspended")]).toEqual([56 * ROW_H, 1, false, false]);
    });

    test("a panel still going is waited for 880ms, and no longer", () => {
        const places = new RunPlaces(), ready = vi.fn();
        panel(places, "a", [row(90)], 1);
        bringRunIntoView(places, null, ready);
        vi.advanceTimersByTime(879);
        expect(ready).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(ready).toHaveBeenCalledOnce();
    });

    test("a banner still growing is waited for before anything is measured", () => {
        const places = new RunPlaces(), { asked } = panel(places, "a", [row(20)]), frame = html('<div data-optimise-banner="done"><div></div></div>'), banner = frame.firstElementChild!;
        Object.defineProperty(banner, "offsetHeight", { value: 12 });
        Object.defineProperty(banner.firstElementChild!, "scrollHeight", { value: 58 });
        bringRunIntoView(places, frame, vi.fn());
        expect(asked).toEqual([]);
        vi.advanceTimersByTime(200);
        expect(asked).toHaveLength(1);
    });

    test("stopped, it is never ready, whichever wait it was in, and a panel snaps to its rows again", () => {
        const places = new RunPlaces(), { el } = panel(places, "a", [row(60)], 100), ready = vi.fn();
        const stop = bringRunIntoView(places, null, ready);
        vi.advanceTimersByTime(80);
        stop();
        vi.advanceTimersByTime(2000);
        expect([ready.mock.calls.length, el.hasAttribute("data-snap-suspended")]).toEqual([0, false]);
    });

    test("under reduced motion each panel is at its changes at once", () => {
        less = true;
        const places = new RunPlaces(), { el, asked } = panel(places, "a", [row(20)]), ready = vi.fn();
        bringRunIntoView(places, null, ready);
        expect([el.scrollTop, asked, ready.mock.calls.length]).toEqual([16 * ROW_H, [], 1]);
        vi.advanceTimersByTime(100);
        expect(el.hasAttribute("data-snap-suspended")).toBe(false);
    });
});

describe("one thing after another", () => {
    const delays = (root: HTMLElement) => Object.fromEntries([...root.querySelectorAll<HTMLElement>("[data-name]")].map(el => [el.dataset.name, el.style.getPropertyValue("--optimise-delay")]));
    const card = (name: string, kind: string, id: string, at: string, op = "add") => `<i data-name="${name}" data-allocation-card="${id}" data-allocation-kind="${kind}" data-op="${op}" data-at="${at}"></i>`;
    const link = (kind: string, booking: string, resource: string, lands = true): LandedLink => ({ kind, booking, slot: "shelves", resource, lands });
    const reach = RUN_LINK_AFTER_MS + RUN_LINK_MS * 0.85;

    test("the bookings across the panels and down each, whatever their lane; a resource's bar as the first link reaches it, or leaves it where it is only drawn from; a summary's bar after what is under it; the last start is what it answers", () => {
        const root = html(`
            <div data-allocation-panel-box="bays">
                <div data-allocation-summary><i data-name="sum1" data-op="chg" data-at="0 0 90"></i><i data-name="sum2" data-op="chg" data-at="100 0 90"></i></div>
                ${card("late", "ins", "1", "0 300 90")}${card("early", "ins", "2", "100 100 90", "chg")}<i data-name="ghost" data-allocation-ghost="2" data-op="from"></i>
            </div>
            <div data-allocation-panel-box="shelves">
                <div data-allocation-summary><i data-name="sum3" data-op="chg" data-at="900 0 10"></i></div>
                <div data-allocation-resource="A"><div data-allocation-plot><i data-name="A" data-op="chg" data-at="200 0 50"></i></div></div>
                <div data-allocation-resource="B"><div data-allocation-plot><i data-name="B" data-op="chg" data-at="200 40 50"></i></div></div>
                <div data-allocation-item="A|1"><div data-allocation-plot><i data-name="A1" data-op="add" data-at="200 80 50"></i></div></div>
                <div data-allocation-resource="C"><div data-allocation-plot><i data-name="C" data-op="chg" data-at="200 90 50"></i></div></div>
            </div>
            <div data-allocation-panel-box="lines">${card("run", "outs", "1", "500 50 90")}</div>`);
        const last = stageRun(root, [link("ins", "1", "A"), link("ins", "2", "A"), link("outs", "1", "B", false)]), ms = (n: number) => `${Math.round(n)}ms`;
        const arrives = RUN_STEP_MS + reach;
        expect(delays(root)).toEqual({
            early: "0ms", late: ms(RUN_STEP_MS), run: ms(2 * RUN_STEP_MS), A: ms(reach), A1: ms(arrives), B: ms(2 * RUN_STEP_MS + RUN_LINK_AFTER_MS),
            sum1: ms(RUN_STEP_MS + 120), sum2: "120ms", sum3: ms(arrives + 120),
            // What no link of the run is on, and a ghost, keep what the cascade gave them.
            C: "", ghost: "",
        });
        expect(last).toBeCloseTo(arrives + 120, 5);
    });

    test("in the Table the chips come in as the cards do: down a table, along a row, then the next table", () => {
        const chip = (name: string, at: string) => `<i data-name="${name}" data-allocation-chip="request" data-op="add" data-at="${at}"></i>`;
        const root = html(`<div data-allocation-panel-box="bays">${chip("second", "0 80")}${chip("first", "0 40")}</div><div data-allocation-panel-box="shelves">${chip("fourth", "0 20")}${chip("third", "0 0")}</div>`);
        stageRun(root, []);
        expect(delays(root)).toEqual({ first: "0ms", second: `${RUN_STEP_MS}ms`, third: `${2 * RUN_STEP_MS}ms`, fourth: `${3 * RUN_STEP_MS}ms` });
    });

    test("however many there are, the bookings take no longer than their most", () => {
        const root = html(`<div data-allocation-panel-box="bays">${Array.from({ length: 200 }, (_, i) => card(`c${i}`, "ins", `${i}`, `0 ${i}`)).join("")}</div>`), last = stageRun(root, []);
        expect([last < RUN_BOOKINGS_MS, last > RUN_BOOKINGS_MS - 10, delays(root).c0]).toEqual([true, true, "0ms"]);
    });

    test("a link whose booking no open panel draws starts with the first; nothing to stage is nothing to wait for", () => {
        const root = html('<div data-allocation-panel-box="shelves"><div data-allocation-resource="A"><div data-allocation-plot><i data-name="A" data-op="chg"></i></div></div></div>');
        expect([stageRun(root, [link("ins", "9", "A")]), stageRun(null, []), stageRun(html(""), [])]).toEqual([reach, 0, 0]);
    });

    describe("the links", () => {
        const drawn: { readonly on: string; readonly delay: number; readonly duration: number }[] = [];
        /** A straight line of a length, each path's own: `M x y` and how long it runs. */
        beforeEach(() => {
            drawn.length = 0;
            const at = (el: Element) => el.getAttribute("d")!.split(" ").map(Number) as [number, number, number];
            Object.assign(SVGElement.prototype, {
                getTotalLength(this: Element) { return at(this)[2]; }, getPointAtLength(this: Element, along: number) { const [x, y] = at(this); return { x: x + along, y }; },
                animate(this: Element, _frames: unknown, timing: KeyframeAnimationOptions) { drawn.push({ on: this.getAttribute("data-name")!, delay: Math.round(timing.delay as number), duration: Math.round(timing.duration as number) }); },
            });
        });
        afterEach(() => { for (const name of ["getTotalLength", "getPointAtLength", "animate"]) Reflect.deleteProperty(SVGElement.prototype, name); });
        /** Two bookings of two kinds under one key: a line each, the first's in two pieces that meet at its middle, its id with a quote in it and captioned, and one that is no run's. */
        const layer = (tone = "elara") => `<div data-allocation-links><svg>
            <g data-plan-link="1&quot;" data-tone="${tone}"><path data-name="near" data-plan-ribbon-band d="0 0 200"></path><path data-name="far" data-plan-ribbon-band d="200 0 200"></path><path data-name="head" data-plan-ribbon-head d="0 0 0"></path>
                <path data-allocation-link="1|A" data-allocation-link-kind="ins" data-link="1&quot;" d="0 0 400"></path></g><g data-name="caption" data-plan-ribbon-label="1&quot;" data-tone="${tone}"></g><g data-name="draft caption" data-plan-ribbon-label="3" data-tone="draft"></g>
            <g data-plan-link="2" data-tone="${tone}"><path data-name="other" data-plan-ribbon-band d="0 90 400"></path><path data-allocation-link="1|A" data-allocation-link-kind="outs" data-link="2" d="0 90 400"></path></g>
            <g data-plan-link="3" data-tone="draft"><path data-name="draft" data-plan-ribbon-band d="0 50 400"></path><path data-allocation-link="7|A" data-allocation-link-kind="ins" data-link="3" d="0 50 400"></path></g></svg></div>`;
        const board = (tone?: string) => html(`<div data-allocation-panel-box="bays">${card("a", "ins", "1", "0 0")}</div><div data-allocation-panel-box="lines">${card("b", "outs", "1", "0 0")}</div>${layer(tone)}`);
        const both = [link("ins", "1", "A"), link("outs", "1", "A", false)];

        test("each is drawn from when its own kind's booking is in, its pieces one after the other, and its head and its caption as it ends; a link the run did not make stays as it is", () => {
            stageRun(board(), both);
            const from = RUN_LINK_AFTER_MS, half = RUN_LINK_MS / 2;
            expect(drawn).toEqual([
                { on: "near", delay: from, duration: half }, { on: "far", delay: from + half, duration: half }, { on: "other", delay: RUN_STEP_MS + from, duration: RUN_LINK_MS },
                { on: "head", delay: Math.round(from + RUN_LINK_MS * 0.9), duration: 90 }, { on: "caption", delay: from + RUN_LINK_MS, duration: 200 },
            ]);
        });

        test("none is drawn under reduced motion, nor where none is the run's", () => {
            less = true;
            stageRun(board(), both);
            less = false;
            stageRun(board("draft"), both);
            expect(drawn).toEqual([]);
        });
    });
});
