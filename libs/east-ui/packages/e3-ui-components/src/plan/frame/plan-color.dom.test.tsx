/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Colour by on a Plan (east-workspace#2172), over a print works on e3 itself
 * (`color.test-utils.ts`): the shared check every builder runs
 * (`../../shared/color/color-by.test-utils.ts`) over what an event draws as —
 * a bar, a tile, a chip, a milestone — and over the Backlog's cards, in every
 * state. In it:
 *
 * - a bar, a tile and a chip wear the colour with no swatch, their state's own
 *   marks standing; one unsaved, in conflict, removed or rejected keeps its
 *   fill, and its swatch shows the colour;
 * - a service, whose kind lists no colouring, and an event with no customer
 *   have none;
 * - with no colourings listed there is no control, no legend and no mark.
 *
 * And what is the Plan's own: everything drawn from `series`, an exception, a
 * link, a count and a band stay as they are; the stacked bars step down one
 * hue and share the legend's strip; a colour follows an event's edits, its
 * move, its copy, its removal, its Undo and what a run of the optimiser adds;
 * a template has none; the
 * tooltip says it last, and a screen reader after how an element moves; a phone has the control and no strip; past the cap
 * the legend says to zoom in; a choice draws the elements alone — no row,
 * not the canvas — and places nothing again; and over a record read a cell at
 * a time, values and ends neither of which the app names are read off its
 * indexes, a colouring chosen draws each event once, as its colour lands, and
 * another planner's change draws no more than it does with none on.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, some } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { layOut } from "@elaraai/east-ui-components/testing";
import { Color, Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as paged from "@elaraai/e3-ui/examples/plan/plan-color";
import type { Example } from "../../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, strengthOf, turnOn, type ColorByCheck, type ColoredItem } from "../../shared/color/color-by.test-utils.js";
import { colorWords } from "../../shared/color/messages.js";
import { typeInInspector } from "../../shared/func/optimise-cases.test-utils.js";
import { LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, LockPress, lockFeed, lockHour, lockJobs, lockPresses, refusedAt, type Whose } from "../../shared/lock.test-utils.js";
import { PHONE, box, layOut as layOutFrame, phone } from "../../shared/toolbar-layout.test-utils.js";
import { setPlanRootRenderProbe } from "../canvas.js";
import { PLOT_LEFT, dragTo } from "../plan-move.test-utils.js";
import { setJoinedProbe, setPlacedComparedProbe } from "../root/events.js";
import { setBodyRowRenderProbe } from "../rows/BodyRow.js";
import { setPlanFrameRenderProbe } from "./index.js";
import { COLOR_RECORDS, colorJobs, colorPlan, october, type ColorPlanOptions } from "./color.test-utils.js";
import { act, el, elementKey, planHarness, settle, slot } from "./harness.test-utils.js";

/** Told the key of each element of an event as it draws: each asks for its colour as it does. */
const elementDrawn = vi.hoisted(() => vi.fn<(key: string) => void>());
vi.mock("../rows/element-color.js", async (load) => {
    const real = await load<typeof import("../rows/element-color.js")>();
    return { ...real, usePlanElementColor: (...given: Parameters<typeof real.usePlanElementColor>) => { elementDrawn(given[0]); return real.usePlanElementColor(...given); } };
});

const h = planHarness({ "plan/color": COLOR_RECORDS, "plan/plan-color": paged, "plan/color-lock": { lockFeed, lockJobs, lockPresses } });

// ── What the Plan draws ──────────────────────────────────────────────────────

/** An element on a Plan, by its kind and its event's key; `null` where it draws none. */
type At = (c: HTMLElement, key: string, kind?: string) => HTMLElement | null;
const drawnAs = (attr: Parameters<typeof el>[0], own: string): At => (c, key, kind = own) => c.querySelector<HTMLElement>(el(attr, kind, key));
const bar = drawnAs("data-run", "job"), tile = drawnAs("data-event", "proof"), chip = drawnAs("data-chip", "shift"), mark = drawnAs("data-mark", "stop");
/** A card of the Backlog's. */
const card: At = (c, key) => slot(c, "start")!.querySelector<HTMLElement>(`[data-library-item=${JSON.stringify(elementKey("job", key))}]`);
/** The colour an element wears, as the page paints it. */
const hueOf = (node: HTMLElement | null) => node!.style.getPropertyValue("--item-hue");
/** How it is marked. */
const markOf = (node: HTMLElement | null) => node!.getAttribute("data-item-color");
const swatchIn = (node: HTMLElement | null) => node!.querySelector("[data-item-swatch]");

async function press(node: Element | null | undefined) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); }
async function pressKey(node: HTMLElement, key: string) { await act(async () => { fireEvent.keyDown(node, { key }); }); await settle(); }
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole("button", { name });

let boards = 0;
/** A Plan mounted, its choices and its drafts its own. */
async function open(options: ColorPlanOptions = {}): Promise<HTMLElement> {
    const { container } = await h.mount(colorPlan(options), { storageKey: `plan-color-${boards++}`, drag: true });
    await settle();
    return container;
}

let others = 0;
/** The programmes unsaved; the labels in conflict, their note changed here and by another planner; and the season guide selected. */
async function inEveryState(c: HTMLElement): Promise<void> {
    await typeInInspector(c, bar(c, "unsaved"), "note", "Folded");
    await typeInInspector(c, bar(c, "clash"), "note", "Gloss");
    const jobs = new Map(await h.read(colorJobs));
    jobs.set("clash", { ...jobs.get("clash")!, note: `Matt ${others++}` });
    await h.patch(colorJobs, jobs);
    await press(bar(c, "confirmed"));
    expect([["early", "overlap"], ["unsaved", "draft"], ["clash", "conflict"], ["progress", "locked"], ["confirmed", "selected"]]
        .filter(([key, state]) => !bar(c, key!)!.hasAttribute(`data-${state}`)), "the states the board is drawn in").toEqual([]);
}

// ── What each event is coloured by ───────────────────────────────────────────

const CUSTOMERS = ["Awl Arts", "Bolt Books", "Chuck Cafe"] as const;
const [AWL, BOLT, CHUCK] = CUSTOMERS;
/** An event's entry of a colouring's legend, by its key; `undefined` where it has none. */
type Entries = Readonly<Record<string, string | undefined>>;
const BY_CUSTOMER: Entries = {
    actual: AWL, proposed: BOLT, progress: CHUCK, confirmed: AWL, estimated: BOLT, rejected: CHUCK, removed: AWL, nobody: "Unset", unsaved: BOLT, early: CHUCK, late: AWL, clash: CHUCK,
    wait1: BOLT, wait2: "Unset",
};
const SHEETS = ["< 10,000", "10,000–20,000", "20,000–30,000", "30,000–40,000", "≥ 40,000"] as const;
const BY_SHEETS: Entries = {
    actual: SHEETS[1], proposed: SHEETS[0], progress: SHEETS[4], confirmed: SHEETS[2], estimated: SHEETS[3], rejected: SHEETS[1], removed: SHEETS[0], nobody: SHEETS[3], unsaved: SHEETS[1],
    early: SHEETS[0], late: SHEETS[2], clash: SHEETS[4], wait1: SHEETS[1], wait2: SHEETS[3],
};
const LONG = ["Over 40,000 sheets", "Over 20,000 sheets"] as const;
const BY_LONG: Entries = { progress: LONG[0], clash: LONG[0], confirmed: LONG[1], estimated: LONG[1], nobody: LONG[1], late: LONG[1] };
const JOBS = ["actual", "proposed", "progress", "confirmed", "estimated", "rejected", "removed", "nobody", "unsaved", "early", "late", "clash"];
/** The jobs whose state fills them. */
const FILLED = ["rejected", "removed", "unsaved", "clash"];

/** A colouring for the check: its legend, and the events it is asked of. */
const coloring = (key: string, legend: readonly string[], entries: Entries, at: At, keys: readonly string[], filled: readonly string[], swatched = false): ColorByCheck["colorings"][number] => ({
    key, legend, items: keys.map((one): ColoredItem => ({ name: one, at: (c) => at(c, one), entry: entries[one], filled: filled.includes(one), bare: !swatched && !filled.includes(one) })),
});
/** A service on a press, whose kind lists no colouring. */
const SERVICE: ColoredItem = { name: "service", at: (c) => bar(c, "service", "service"), entry: undefined };

afterEach(() => { clearRefusedEdit(); });

describe("the events, in every state", () => {
    test("a bar takes its colour — by values, by a number and by conditions — and its form stays; a state's own fill does too, with a swatch", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed }); await inEveryState(c); return c; },
        colorings: ([["customer", CUSTOMERS, BY_CUSTOMER], ["sheets", SHEETS, BY_SHEETS], ["target", SHEETS, BY_SHEETS], ["long", LONG, BY_LONG]] as const).map(([key, words, entries]) => {
            const one = coloring(key, key === "customer" ? [...words, "Unset"] : words, entries, bar, JOBS, FILLED);
            return { ...one, items: [...one.items, SERVICE] };
        }),
    }));

    test("its line is in the colour itself by values and in the app's own range colours, and in the brand's by the heat ramp", async () => {
        const c = await open();
        const lines: (string | null)[] = [];
        for (const key of ["customer", "sheets", "target", "long"]) { await turnOn(c, key); lines.push(bar(c, "confirmed")!.getAttribute("data-item-line")); }
        expect(lines).toEqual(["own", "brand", "own", "own"]);
    });

    test("so do a tile, a chip and a milestone", () => checkColorBy({
        draw: (listed) => open({ listed }),
        colorings: [{
            key: "customer", legend: [...CUSTOMERS, "Unset"], items: [
                ...coloring("customer", [], { done: AWL, doing: BOLT, booked: CHUCK, asked: AWL, nobody: "Unset", dropped: BOLT }, tile, ["done", "doing", "booked", "asked", "nobody", "dropped"], ["dropped"]).items,
                ...coloring("customer", [], { worked: AWL, booked: BOLT, asked: CHUCK, nobody: "Unset", dropped: AWL }, chip, ["worked", "booked", "asked", "nobody", "dropped"], ["dropped"]).items,
                ...coloring("customer", [], { plates: AWL, ink: "Unset" }, mark, ["plates", "ink"], []).items,
            ],
        }],
    }));

    test("and a card of the Backlog, with its swatch before its title", async () => {
        const WAITING = ["wait1", "wait2"];
        await checkColorBy({
            draw: (listed) => open({ listed }),
            colorings: [coloring("customer", [...CUSTOMERS, "Unset"], BY_CUSTOMER, card, WAITING, [], true), coloring("sheets", SHEETS, BY_SHEETS, card, WAITING, [], true)],
        });
    });

    test("a template has none, and stays as it is", async () => {
        const c = await open();
        await press(within(slot(c, "start")!).getAllByRole("tab").find((tab) => !tab.textContent!.startsWith("Backlog")));
        const templates = () => [...slot(c, "start")!.querySelectorAll<HTMLElement>("[data-library-item]")].filter((one) => one.textContent!.includes("Reprint")).map((one) => one.outerHTML);
        const before = templates();
        expect(before).toHaveLength(1);
        for (const key of ["customer", "sheets"]) {
            await turnOn(c, key);
            expect(templates(), key).toEqual(before);
        }
    });

    test("one selected keeps its colour and its outline; one locked, its colour, its source's tag its own ink, and the mark of an edit refused on it", async () => {
        const locked = (listed: boolean): Example => ({
            fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const jobs = $.let(Record.bind(lockJobs)), presses = $.let(Data.bind(lockPresses));
                return Plan({
                    id: "color-lock", axis: Plan.axis({ window: { min: lockHour(0), max: lockHour(24) }, resolution: "hour", resolutions: ["hour", "day"] }), data: presses, inspector: true,
                    series: [Plan.series.resources(LockPress, { key: "presses", title: "Presses", label: (row) => row.name })],
                    events: { job: Schedule.events(jobs, {
                        name: "Job", icon: "gears", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" },
                        ...(listed ? { color: { title: Color.category(LockJob, "title", { label: "Title" }) } } : {}),
                    }) },
                });
            }))),
        });
        const at = (whose: Whose) => (c: HTMLElement) => bar(c, LOCK_JOB_KEY[whose]);
        let board!: HTMLElement;
        await checkColorBy({
            draw: async (listed) => {
                ({ container: board } = await h.mount(locked(listed), { storageKey: `plan-color-lock-${listed}` }));
                await settle();
                expect(at("loaded")(board)!.hasAttribute("data-locked")).toBe(true);
                return board;
            },
            colorings: [{ key: "title", legend: [LOCK_JOB_TITLE.loaded, LOCK_JOB_TITLE.own], items: [
                { name: "loaded", at: at("loaded"), entry: LOCK_JOB_TITLE.loaded, bare: true }, { name: "own", at: at("own"), entry: LOCK_JOB_TITLE.own, bare: true },
            ] }],
        });
        await turnOn(board, "title");
        const loaded = at("loaded")(board)!;
        expect(loaded.querySelector('[data-slot="sourceTag"]')!.hasAttribute("data-item-ground")).toBe(true);
        await press(loaded);
        await pressKey(loaded, "Delete");
        expect([refusedAt(loaded), markOf(loaded), loaded.hasAttribute("data-selected")]).toEqual([LOADED_REASON, "value", true]);
    });
});

/** The canvas as it is drawn, but for its events' colours and the stacked bars' own. */
function besideColors(c: HTMLElement): string {
    const copy = slot(c, "main")!.cloneNode(true) as HTMLElement;
    for (const swatch of copy.querySelectorAll("[data-item-swatch]")) swatch.remove();
    for (const node of copy.querySelectorAll<HTMLElement>("[data-item-said]")) {
        // Its colour in words: the last node its description is read from, and its own.
        const ids = node.getAttribute("aria-describedby")!.split(" ");
        node.querySelector(`[id="${ids.pop()}"]`)!.remove();
        if (ids.length === 0) node.removeAttribute("aria-describedby");
        else node.setAttribute("aria-describedby", ids.join(" "));
    }
    for (const node of copy.querySelectorAll<HTMLElement>("*")) {
        for (const { name } of [...node.attributes]) if (name.startsWith("data-item-")) node.removeAttribute(name);
        for (const name of [...node.style]) if (name.startsWith("--item-") || name === "--bar-slice-bg") node.style.removeProperty(name);
        if (node.getAttribute("style") === "") node.removeAttribute("style");
    }
    for (const legend of copy.querySelectorAll("[data-plan-bar-legend]")) legend.remove();
    return copy.innerHTML;
}

describe("what is no event's", () => {
    test("runs and marks from `series`, a decision, a band, a heat row, a chart, a link, an exception, a `+n` and the rows' names stay as they are", async () => {
        const c = await open();
        const before = besideColors(c);
        for (const drawn of ['[data-run="isolate"]', '[data-mark="open"]', '[data-mark="audit"]', "[data-cell]", el("data-mark", "stop", "late")]) expect(c.querySelector(drawn), drawn).not.toBeNull();
        for (const key of ["customer", "sheets", "long"]) {
            await turnOn(c, key);
            expect(besideColors(c), key).toBe(before);
            const events = ["job", "service", "proof", "shift", "stop"];
            const marked = [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-item-color]")].map((node) => ["data-run", "data-event", "data-chip", "data-mark"].map((attr) => node.getAttribute(attr)).find((one) => one !== null)!);
            expect(marked.filter((one) => !events.some((kind) => one.includes(`kind="${kind}"`))), `${key}: marked, and no event`).toEqual([]);
            expect([mark(c, "late")!.hasAttribute("data-item-color"), mark(c, "late")!.style.getPropertyValue("--item-dim")], `${key}: an exception`).toEqual([false, ""]);
        }
    });

    test("the stacked bars step down one hue while a colouring is on, and their legend shares its strip; None gives both back", async () => {
        const c = await open();
        const slices = () => [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-bar-stage]")].slice(0, 3).map((one) => [one.getAttribute("data-bar-stage"), one.style.getPropertyValue("--bar-slice-bg")]);
        const before = slices();
        expect(before).toHaveLength(3);
        const own = () => slot(c, "main")!.textContent!.includes("Paper in hand:") || within(slot(c, "main")!).queryAllByText("Coated").length > 0;
        expect([own(), colorLegend(c)]).toEqual([true, null]);
        await turnOn(c, "customer");
        const hued = slices();
        expect(hued.map(([key]) => key)).toEqual(before.map(([key]) => key));
        expect(new Set([...hued, ...before].map(([, color]) => color)).size, "three steps, none of them the app's own").toBe(6);
        expect([own(), within(colorLegend(c)!).queryAllByText("Coated").length]).toEqual([false, 1]);
        await turnOn(c, "sheets");
        expect(slices()).toEqual(hued);
        await turnOn(c, undefined);
        expect([slices(), own(), colorLegend(c)]).toEqual([before, true, null]);
    });
});

describe("an event's colour", () => {
    test("is the tooltip's last line, in words, Unset where it has no value; with none on there is no line", async () => {
        const c = await open();
        const user = userEvent.setup();
        const tip = () => document.querySelector<HTMLElement>('[data-plan-overlay="tooltip"]');
        /** What the tooltip says of the colour over an element, and whether that is the last it says. */
        const said = async (node: HTMLElement) => {
            await user.hover(node);
            await waitFor(() => expect(tip()).not.toBeNull());
            const line = tip()!.querySelector("[data-plan-tip-color]");
            const answer = [line?.textContent, line === null || tip()!.textContent!.endsWith(line.textContent!)];
            await user.unhover(node);
            await waitFor(() => expect(tip()).toBeNull());
            return answer;
        };
        expect(await said(bar(c, "confirmed")!)).toEqual([undefined, true]);
        await turnOn(c, "customer");
        expect([await said(bar(c, "confirmed")!), await said(bar(c, "nobody")!), await said(tile(c, "booked")!), await said(chip(c, "booked")!), await said(mark(c, "plates")!)])
            .toEqual(["Awl Arts", "Unset", CHUCK, BOLT, AWL].map((value) => [`Customer · ${value}`, true]));
        await turnOn(c, "sheets");
        expect(await said(bar(c, "confirmed")!)).toEqual(["Sheets · 24,000", true]);
    });

    /** What a screen reader says of an element: its name, and its description as the page works it out. */
    function heard(node: HTMLElement | null): readonly [name: string | null, description: string | undefined] {
        let description: string | undefined;
        within(node!.parentElement!).queryAllByRole("button", { hidden: true, description: (text, at) => { if (Object.is(at, node)) description = text; return true; } });
        return [node!.getAttribute("aria-label"), description];
    }

    test("is what a screen reader says last of a bar, a tile, a chip and a milestone, after how it moves, Unset where it has no value; None takes it off, and nothing else it says moves", async () => {
        const c = await open();
        const forms: readonly (readonly [form: string, node: () => HTMLElement | null, entry: string | undefined])[] = [
            ["a bar", () => bar(c, "confirmed"), AWL], ["a tile", () => tile(c, "booked"), CHUCK], ["a chip", () => chip(c, "booked"), BOLT], ["a milestone", () => mark(c, "plates"), AWL],
            ["a bar with no customer", () => bar(c, "nobody"), "Unset"], ["a tile with none", () => tile(c, "nobody"), "Unset"], ["a chip with none", () => chip(c, "nobody"), "Unset"], ["a milestone with none", () => mark(c, "ink"), "Unset"],
            ["a locked bar, which does not move", () => bar(c, "progress"), CHUCK],
            ["an exception", () => mark(c, "late"), undefined], ["a service", () => bar(c, "service", "service"), undefined],
        ];
        const all = () => forms.map(([form, node]) => [form, ...heard(node())] as const);
        const before = all();
        // How each moves, in the canvas's words; nothing of the one that does not.
        expect(before.map(([form, , description]) => [form, description !== ""]), "each says how it moves").toEqual(forms.map(([form]) => [form, !form.startsWith("a locked bar")]));
        await turnOn(c, "customer");
        expect(all()).toEqual(before.map(([form, name, help], i) => {
            const entry = forms[i]![2];
            return [form, name, [help, entry === undefined ? "" : `Customer · ${entry}`].filter((part) => part !== "").join(" ")];
        }));
        await turnOn(c, "sheets");
        expect(heard(bar(c, "confirmed"))[1]).toBe(`${before[0]![2]} Sheets · 24,000`);
        await turnOn(c, undefined);
        expect(all()).toEqual(before);
    });

    test("does not take the place of what a run of the optimiser did, where that alone describes a bar: on a page with no drag layer, which picks none up", async () => {
        const { container: c } = await h.mount(colorPlan(), { storageKey: `plan-color-${boards++}` });
        await settle();
        await press(c.querySelector("[data-optimise-button]"));
        await waitFor(() => expect(c.querySelectorAll('[data-run][data-op="add"]')).toHaveLength(2), { timeout: 10_000 });
        const did = bar(c, "wait1")!.title;
        expect([did !== "", heard(bar(c, "wait1"))[1]]).toEqual([true, did]);
        await turnOn(c, "customer");
        expect(heard(bar(c, "wait1"))[1]!.split(/\s*\n\s*/)).toEqual([did, `Customer · ${BOLT}`]);
        await turnOn(c, undefined);
        expect(heard(bar(c, "wait1"))[1]).toBe(did);
    });

    test("follows its edits, its copy, its removal and its Undo; a customer no stored job has is one of the Others", async () => {
        const c = await open({ initialColor: "customer" });
        const [awl, chuck] = [hueOf(bar(c, "confirmed")), hueOf(bar(c, "progress"))];
        await typeInInspector(c, bar(c, "confirmed"), "customer", CHUCK);
        expect([hueOf(bar(c, "confirmed")), markOf(bar(c, "confirmed")), swatchIn(bar(c, "confirmed")) !== null]).toEqual([chuck, "held", true]);
        await typeInInspector(c, bar(c, "confirmed"), "customer", "Dogwood Press");
        await waitFor(() => expect(colorEntries(c).map((entry) => entry.textContent)).toEqual([...CUSTOMERS, "Others", "Unset"]));
        await press(history(c, editingMessages.undo()));
        await press(history(c, editingMessages.undo()));
        expect([hueOf(bar(c, "confirmed")), markOf(bar(c, "confirmed"))]).toEqual([awl, "value"]);
        // Its copy, unsaved, and what is left once it is deleted.
        await press(bar(c, "confirmed"));
        await press(slot(c, "end")!.querySelector('[data-inspector-action="duplicate"]'));
        const copies = [...c.querySelectorAll<HTMLElement>("[data-run][data-draft]")];
        expect(copies.map((copy) => [hueOf(copy), markOf(copy)])).toEqual([[awl, "held"]]);
        await press(history(c, editingMessages.undo()));
        await press(bar(c, "late"));
        await pressKey(bar(c, "late")!, "Delete");
        expect(bar(c, "late")).toBeNull();
        await press(history(c, editingMessages.undo()));
        expect(hueOf(bar(c, "late"))).toBe(awl);
    });

    test("goes with it as it is moved to another press", async () => {
        const c = await open({ initialColor: "customer" });
        // Each row's plot, 40px a day, under the last.
        const plots = [...c.querySelectorAll<HTMLElement>("[data-plan-plot]")];
        layOut(new Map(plots.map((plot, i) => [plot, { left: PLOT_LEFT, top: i * 40, width: 14 * 40, height: 32 }])));
        const moved = bar(c, "confirmed")!, awl = hueOf(moved), from = plots.findIndex((plot) => plot.contains(moved)), to = plots.findIndex((plot) => plot.contains(bar(c, "early")));
        const x = PLOT_LEFT + 11.5 * 40;
        await dragTo(moved, { x, y: from * 40 + 16 }, { x, y: to * 40 + 16 });
        const landed = bar(c, "confirmed")!;
        expect([plots.findIndex((plot) => plot.contains(landed)), hueOf(landed), markOf(landed), swatchIn(landed) !== null]).toEqual([to, awl, "held", true]);
    });

    test("is on what a run of the optimiser adds, unsaved, as on its card", async () => {
        const c = await open({ initialColor: "customer" });
        const waiting = [hueOf(card(c, "wait1")), markOf(card(c, "wait2"))];
        await press(c.querySelector("[data-optimise-button]"));
        await waitFor(() => expect(c.querySelectorAll('[data-run][data-op="add"]')).toHaveLength(2), { timeout: 10_000 });
        expect([hueOf(bar(c, "wait1")), markOf(bar(c, "wait2"))]).toEqual(waiting);
        expect([markOf(bar(c, "wait1")), swatchIn(bar(c, "wait1")) !== null, swatchIn(bar(c, "wait2"))]).toEqual(["held", true, null]);
    });
});

describe("the control, the legend and a phone", () => {
    test("the control stands straight after the filters; the strip over the footer's counts, in its slot", async () => {
        const c = await open({ initialColor: "customer" });
        const items = [...slot(c, "toolbar")!.querySelectorAll("[data-toolbar-item]")].map((one) => one.getAttribute("data-toolbar-item")!);
        // The rail's filters, then the control, then the Plan's own.
        expect(items.slice(0, 3)).toEqual(["record-slices", "color-by", "groups"]);
        const footer = slot(c, "footer")!, legend = colorLegend(c)!;
        expect(footer.contains(legend)).toBe(true);
        expect(legend.compareDocumentPosition(footer.querySelector("[data-plan-count]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    test("a phone has the control and no strip, its bars coloured, and the stacked bars' legend at the canvas's foot, in the one hue", async () => {
        const c = await open({ initialColor: "customer" });
        // The frame, and the strip across it, as wide as a phone.
        await layOutFrame((node) => (node.matches("[data-builder-frame], [data-plan-color-strip]") ? box(PHONE) : undefined), PHONE);
        await settle();
        expect([phone(c), colorLegend(c), colorControl(c) !== null, markOf(bar(c, "confirmed"))]).toEqual([true, null, true, "value"]);
        expect(within(slot(c, "main")!).queryAllByText("Coated").length).toBeGreaterThan(0);
    });
});

/** Calls counted while something is done. */
async function countedOver(does: () => Promise<void> | void): Promise<Readonly<Record<"rows" | "canvas" | "joined" | "placed" | "frame" | "reads", number>>> {
    const rows = vi.fn(), canvas = vi.fn(), joined = vi.fn(), placed = vi.fn(), frame = vi.fn();
    const asked = () => h.requests().filter(({ kind }) => ["read", "page", "find", "rows", "runs", "place", "within", "call", "one-shot"].includes(kind)).length;
    const before = asked();
    setBodyRowRenderProbe(rows); setPlanRootRenderProbe(canvas); setJoinedProbe(joined); setPlacedComparedProbe(placed); setPlanFrameRenderProbe(frame);
    try { await does(); await settle(); } finally {
        setBodyRowRenderProbe(undefined); setPlanRootRenderProbe(undefined); setJoinedProbe(undefined); setPlacedComparedProbe(undefined); setPlanFrameRenderProbe(undefined);
    }
    return { rows: rows.mock.calls.length, canvas: canvas.mock.calls.length, joined: joined.mock.calls.length, placed: placed.mock.calls.length, frame: frame.mock.calls.length, reads: asked() - before };
}

describe("what a choice draws again", () => {
    test("the elements alone: no row, not the canvas, nothing joined or placed again, nothing read of a record read whole", async () => {
        const c = await open();
        // None, a value's, a step's, a condition's, and none: each marks the bar another way.
        for (const [name, to] of [["on", "customer"], ["another", "sheets"], ["conditions", "long"], ["None", undefined]] as const) {
            const worn = markOf(bar(c, "confirmed"));
            const counted = await countedOver(() => turnOn(c, to));
            expect({ ...counted, frame: counted.frame > 0 }, name).toEqual({ rows: 0, canvas: 0, joined: 0, placed: 0, frame: true, reads: 0 });
            expect(markOf(bar(c, "confirmed")), `${name}: the bar is drawn again`).not.toBe(worn);
        }
    });

    test("pointing at an entry, and holding it, draws nothing again at all", async () => {
        const c = await open({ initialColor: "customer" });
        const counted = await countedOver(() => {
            const [entry] = colorEntries(c);
            fireEvent.pointerEnter(entry!);
            fireEvent.click(entry!);
            fireEvent.pointerLeave(entry!);
        });
        expect(counted).toEqual({ rows: 0, canvas: 0, joined: 0, placed: 0, frame: 0, reads: 0 });
        expect([strengthOf(bar(c, "confirmed")!), strengthOf(bar(c, "progress")!), strengthOf(bar(c, "service", "service")!)]).toEqual(["1", "0.22", "0.22"]);
    });
});

describe("over a record read a cell at a time, its values and its ends named nowhere", () => {
    test("the legend and every job take them off the record's indexes", async () => {
        // The example is as tall as its page gives it, and jsdom lays none out: its rows are given the harness's height.
        vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return this.hasAttribute("data-virtual-rows") ? 700 : 0; });
        const { container: c } = await h.mount(paged.planColorRecords, { storageKey: `plan-color-${boards++}` });
        const entries = () => colorEntries(c).map((entry) => entry.textContent);
        // From the fewest sheets of any job to the most: 6,000 to 120,000.
        await waitFor(() => expect(entries()).toEqual(["≤ 28,799", "28,800–51,599", "51,600–74,399", "74,400–97,199", "≥ 97,200"]));
        await waitFor(() => expect(["J-1", "J-2", "J-3"].map((key) => markOf(bar(c, key)))).toEqual(["step", "step", "step"]));
        await turnOn(c, "customer");
        await waitFor(() => expect(entries()).toEqual(["City Arts", "Festival", "North Market"]));
        expect([hueOf(bar(c, "J-2")) === hueOf(bar(c, "J-4")), new Set(["J-1", "J-2", "J-3"].map((key) => hueOf(bar(c, key)))).size]).toEqual([true, 3]);
    });

    test("a colouring chosen draws each job once, as its colour lands; another planner's rename draws no more than with none on", async () => {
        vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return this.hasAttribute("data-virtual-rows") ? 700 : 0; });
        const { container: c } = await h.mount(paged.planColorRecords, { storageKey: `plan-color-${boards++}` });
        const keys = ["J-1", "J-2", "J-3", "J-4", "J-5"], marks = () => keys.map((key) => (bar(c, key) === null ? undefined : markOf(bar(c, key))));
        await waitFor(() => expect(marks()).toEqual(keys.map(() => "step")));
        await turnOn(c, undefined);
        await settle();
        const jobs = new Map(await h.read(paged.planColorJobs));
        const drawn = () => elementDrawn.mock.calls.flatMap(([drew]) => keys.filter((key) => elementKey("job", key) === drew)).sort();
        /** The jobs drawn again as another planner names one otherwise, each as often as it is. */
        const renamed = async (title: string) => {
            elementDrawn.mockClear();
            jobs.set("J-1", { ...jobs.get("J-1")!, title });
            await h.patch(paged.planColorJobs, jobs);
            await waitFor(() => expect(bar(c, "J-1")!.textContent).toContain(title));
            await settle();
            return drawn();
        };
        const withNone = await renamed("Brochure");
        elementDrawn.mockClear();
        await turnOn(c, "customer");
        await waitFor(() => expect(marks()).toEqual(keys.map(() => "value")));
        await settle();
        expect(drawn()).toEqual(keys);
        expect(await renamed("Leaflets")).toEqual(withNone);
    });
});

describe("past the cap", () => {
    test("the jobs' rows keep today's look and a colouring of theirs alone says to zoom in, with no entries; one of other kinds too has its own", async () => {
        const jobs = new Map(await h.read(colorJobs)), one = jobs.get("confirmed")!;
        for (let i = 0; i < 10_001; i++) {
            const start = october(5).getTime() + i * 60_000;
            jobs.set(`x${i}`, { ...one, title: `Proof ${i}`, press: some(`p${1 + (i % 3)}`), start: some(new Date(start)), end: some(new Date(start + 60_000)) });
        }
        await h.patch(colorJobs, jobs);
        const c = await open();
        expect(bar(c, "confirmed"), "the jobs are past the cap").toBeNull();
        const before = besideColors(c), waiting = card(c, "wait1")!.outerHTML;
        await turnOn(c, "sheets");
        expect([colorLegend(c)!.querySelector("[data-color-said]")?.textContent, colorEntries(c).length]).toEqual([colorWords.zoomIn, 0]);
        expect([besideColors(c), card(c, "wait1")!.outerHTML]).toEqual([before, waiting]);
        await turnOn(c, "customer");
        expect([colorLegend(c)!.querySelector("[data-color-said]"), colorEntries(c).map((entry) => entry.textContent)]).toEqual([null, [...CUSTOMERS, "Unset"]]);
        expect([markOf(tile(c, "done")), markOf(card(c, "wait1"))]).toEqual(["value", null]);
    });
});
