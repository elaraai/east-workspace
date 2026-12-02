/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's DOM test harness over the print works' examples (#1192, #1193,
 * #1195, #1197), on e3 itself (#1375): the examples' records deployed to
 * e3-web, each test a workspace of its own, every read a real one through the
 * records' indexes and every Save a real commit through their patch doors.
 * What a test counts it reads from the request log (`h.requests`); another
 * planner's write is a real commit ({@link PlanHarness.commit}). A test file
 * calls {@link planHarness} once, at its top, and mounts Plans as a surface
 * does: through the dispatcher, under the page's drag layer when its cards
 * drag, as the showcase mounts an e3 example.
 *
 * Each test runs alone (#1280, `test-runs.test-utils.ts`): once a test ends,
 * the work it left in flight settles before the next begins, and a body its
 * timeout abandoned starts nothing more. A test file takes `act` from here,
 * never from Testing Library.
 *
 * @packageDocumentation
 */

import { vi } from "vitest";
import { fireEvent, within, type RenderResult } from "@testing-library/react";
import { StringType, equalFor, parseFor, printFor, type EastType, type ValueTypeOf } from "@elaraai/east";
import { ScheduleEventRefType } from "@elaraai/e3-ui/internal";
import { parseEventRef, printEventRef } from "../../shared/schedule/event-ref.js";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-events";
import type { E3Record, E3RequestKind } from "../../e3-web.test-utils.js";
import { act, e3Harness, programOf, settle, type E3Harness, type Example, type UIProgram } from "../../e3-web-mount.test-utils.js";
import { rowKeyOf, type PlanRowId } from "../model.js";
import { entry } from "../row-id.test-utils.js";
// The canvas is an extension: its renderer registers as it loads.
import "../index.js";

/** The `act` the harness's tests take: each scope its test's work, until it closes (#1280). */
export { act, programOf, settle };

/** A compiled Plan: a program that returns its UI component. */
export type PlanProgram = UIProgram;

/** How a test mounts a Plan. */
export interface MountOptions {
    /** Mount the page's drag layer around it, as a surface whose cards drag does. */
    drag?: boolean | undefined;
    /** The program to render in place of the example's own: a counted one (`builds.test-utils.ts`). */
    program?: PlanProgram | undefined;
    /** Where its view and sessions are kept; `plan` unless given. */
    storageKey?: string | undefined;
}

/** What a Plan test reads and writes through: e3, and the print works mounted over it. */
export interface PlanHarness extends E3Harness {
    /**
     * Commits a record's state as another planner would, through its patch
     * door; then lets the mounted Plans' reads and renders settle.
     *
     * @param record - The record, which declares its patch door
     * @param state - Its new state
     */
    commit<T extends EastType>(record: E3Record<T>, state: ValueTypeOf<T>): Promise<void>;
    /**
     * Mounts a Plan through the dispatcher, as a surface does, once what it
     * reads whole has loaded.
     *
     * @param example - The Plan's example, or its own East function as one (`{ fn }`)
     * @param options - Whether the page holds a drag layer, a program in its place, where it keeps its sessions
     * @returns The render
     */
    mount(example: Example, options?: MountOptions): Promise<RenderResult>;
    /**
     * The kinds of request a record was read with so far, in order: through
     * one of its indexes, or however it was read.
     *
     * @param dataset - The record's path, as e3's requests name it: `records.plan_works`
     * @param index - The index read through; every request naming the record when left out
     * @returns Each request's kind: `page`, `find`, `runs`, …
     */
    readKinds(dataset: string, index?: string): E3RequestKind[];
}

/**
 * Installs the harness around each test of the file: e3 with the print works'
 * examples deployed, started once; a workspace of its own, and a fresh store,
 * for each test; after each, the DOM and the viewer's storage are cleared.
 *
 * @param modules - The e3-ui example modules the file mounts, by their keys: the print works' unless given
 * @returns The harness
 */
export function planHarness(modules: Readonly<Record<string, Readonly<Record<string, unknown>>>> = { "plan/plan-events": ex }): PlanHarness {
    const h = e3Harness(modules, { measure: false });
    const mountOver = h.mount;
    return Object.assign(h, {
        commit: <T extends EastType>(record: E3Record<T>, state: ValueTypeOf<T>) => h.patch(record, state),
        readKinds: (dataset: string, index?: string) => h.requests()
            .filter((request) => request.dataset === dataset && (index === undefined || (request.query.get("index") ?? undefined) === index))
            .map((request) => request.kind),
        mount: (example: Example, options: MountOptions = {}) => mountOver(example, {
            drag: options.drag === true,
            storageKey: options.storageKey ?? "plan",
            ...(options.program !== undefined && { program: options.program }),
        }),
    });
}

/**
 * A region of the Plan's frame.
 *
 * @param container - The render's container
 * @param name - The region: `toolbar`, `banners`, `start`, `main`, `end` or `footer`
 * @returns Its element, if the frame draws it
 */
export const slot = (container: HTMLElement, name: string) => container.querySelector<HTMLElement>(`[data-builder-frame] [data-frame-slot="${name}"]`);

/**
 * A pane's tabs, as they read.
 *
 * @param pane - The pane's region
 * @returns Each tab's text: its name and its count
 */
export const tabs = (pane: HTMLElement) => [...pane.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);

/**
 * Switches one of the library's Series tab's lines on or off by its name, as a viewer does, the tab opened first where
 * it is not; then lets what it starts settle.
 *
 * @param container - The render's container
 * @param name - The line's name: its series' title, or its kind's name
 * @throws {Error} When the Plan's library has no Series tab
 */
export async function toggleSeries(container: HTMLElement, name: string): Promise<void> {
    const pane = slot(container, "start")!;
    const tab = [...pane.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Series "));
    if (tab === undefined) throw new Error("no Series tab");
    if (tab.getAttribute("aria-selected") !== "true") {
        fireEvent.click(tab);
        await settle();
    }
    const panel = pane.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
    fireEvent.click(within(panel).getByRole("button", { name: `Toggle ${name}` }));
    await settle();
}

/**
 * Zooms the canvas to a resolution through the toolbar's segment, as a planner does — its option found by its label —
 * then lets what it starts settle.
 *
 * @param container - The render's container
 * @param resolution - The resolution
 * @throws {Error} When the toolbar's segment offers no such zoom
 */
export async function zoomTo(container: HTMLElement, resolution: "day" | "week" | "month" | "quarter" | "year"): Promise<void> {
    const seg = slot(container, "toolbar")?.querySelector<HTMLElement>("[data-plan-seg='resolution']");
    const option = [...(seg?.querySelectorAll<HTMLElement>("[role='radio']") ?? [])].find((o) => sameText(o.textContent?.trim().toLowerCase() ?? "", resolution));
    if (option === undefined) throw new Error(`the toolbar offers no ${resolution} zoom`);
    await act(async () => {
        fireEvent.mouseDown(option, { button: 0 });
        fireEvent.click(option);
    });
    await settle();
}

/**
 * Folds or opens a Plan's parents, nested two or more levels deep, through the first or the last entry of its toolbar's
 * level menu — every parent folded, as Collapse all does, or every one open, as Expand all does; then lets what it starts
 * settle.
 *
 * @param container - The render's container
 * @param which - The menu's first entry, or its last
 * @throws {Error} When the toolbar draws no level menu, or it does not open
 */
export async function pickLevel(container: HTMLElement, which: "first" | "last"): Promise<void> {
    const chip = slot(container, "toolbar")?.querySelector<HTMLElement>("[data-plan-fold-levels] [data-plan-segmenu='levels']");
    if (chip === null || chip === undefined) throw new Error("the toolbar draws no level menu");
    await act(async () => { fireEvent.click(chip); });
    const items = await vi.waitFor(() => {
        const open = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
        if (open.length === 0) throw new Error("the level menu did not open");
        return open;
    });
    const item = which === "first" ? items[0]! : items[items.length - 1]!;
    await act(async () => { fireEvent.pointerDown(item); });
    await act(async () => { fireEvent.click(item); });
    await vi.waitFor(() => { if (document.querySelector("[role=menu]") !== null) throw new Error("the level menu did not close"); });
    await settle();
}

/**
 * Picks a date in the date navigator's popover, as a planner does — its month browsed to, then its day, or its week
 * where the popover opens on weeks — so the window starts there, as long as it was; then lets what it starts settle. A
 * date picked is held to nothing, where the arrows, the keys and a pan stop at the ends of the time the canvas knows
 * anything of (#1740): how a test moves the dates past its records'.
 *
 * @param container - The render's container
 * @param date - The day the window is to start on: a Monday, where the popover opens on weeks
 * @throws {Error} When the toolbar draws no date navigator, or its popover offers no such date
 */
export async function pickDate(container: HTMLElement, date: Date): Promise<void> {
    const navigator = slot(container, "toolbar")?.querySelector<HTMLElement>('[data-time-navigation="plan"]');
    const trigger = navigator?.querySelector<HTMLElement>("[data-time-trigger]");
    if (navigator === null || navigator === undefined || trigger === null || trigger === undefined) throw new Error("the toolbar draws no date navigator");
    const press = async (node: Element) => {
        await act(async () => {
            fireEvent.mouseDown(node, { button: 0 });
            fireEvent.click(node);
        });
        await settle();
    };
    await press(trigger);
    const picker = () => {
        const open = document.querySelector<HTMLElement>('[data-time-picker="plan"]');
        if (open === null) throw new Error("the date navigator's popover did not open");
        return open;
    };
    // The popover opens on the month the window starts in: browse from it to the date's.
    const from = new Date(Number(navigator.getAttribute("data-time-anchor")));
    const months = (date.getUTCFullYear() - from.getUTCFullYear()) * 12 + date.getUTCMonth() - from.getUTCMonth();
    for (let step = 0; step < Math.abs(months); step++) {
        await press(within(picker()).getByRole("button", { name: months > 0 ? "Next month" : "Previous month" }));
    }
    const choice = picker().querySelector(`[data-time-week="${date.getTime()}"], [data-time-day="${date.getTime()}"]`);
    if (choice === null) throw new Error(`the date navigator offers no ${date.toISOString()}`);
    await press(choice);
}

/**
 * Lays the horizon's strip out over jsdom's measures (#1438), which the
 * harness leaves to the test: its width is what the returned setter last set,
 * and a resize tells the strip it moved.
 *
 * @returns Sets the strip's width, px
 */
export function horizonLaidOut(): (px: number) => void {
    let laid = 0;
    const real = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return this.hasAttribute("data-plan-horizon-track") || this.hasAttribute("data-brush-track")
            ? { x: 0, y: 0, top: 0, left: 0, right: laid, bottom: 32, width: laid, height: 32, toJSON() {} } as DOMRect
            : real.call(this);
    });
    return (px) => { laid = px; };
}

/** A row's id, by its series and path: the one every Plan test names a row by (`row-id.test-utils.ts`). */
export { entry };

/**
 * The selector of a row, by its id — `data-plan-row` holds its id's text.
 *
 * @param id - The row's id
 * @returns The selector
 */
export const rowAt = (id: PlanRowId) => `[data-plan-row=${JSON.stringify(rowKeyOf(id))}]`;

/**
 * An event's element key: its event, as East prints a `Schedule.Types.EventRef`.
 *
 * @param kind - The event's kind
 * @param key - The event's key in its record
 * @returns The key its elements carry
 */
export const elementKey = (kind: string, key: string) => printEventRef({ kind, key });

/**
 * The selector of an event's element, by the attribute its draw carries.
 *
 * @param attr - `data-run` for a bar, `data-chip` for a chip, `data-event` for a tile, `data-mark` for a mark
 * @param kind - The event's kind
 * @param key - The event's key in its record
 * @returns The selector
 */
export const el = (attr: "data-run" | "data-chip" | "data-event" | "data-mark", kind: string, key: string) =>
    `[${attr}=${JSON.stringify(elementKey(kind, key))}]`;

const sameText = equalFor(StringType);

/**
 * The keys of a kind's events made from another's — a template's, a copied
 * event's — among those drawn under a root: each `<from>-…`. A kind whose
 * record its session holds whole numbers them (`plates-2`); one read a window
 * at a time draws each suffix at random (`brochure-5f3a9c2e`), since its
 * earlier copies may stand out of view — so a test reads the key made, never
 * names it.
 *
 * @param root - Where to look: the canvas, or a row's element
 * @param attr - The attribute their draw carries
 * @param kind - The events' kind
 * @param from - The key they are made from
 * @returns Their keys, in the order they are drawn
 */
export function madeFrom(root: ParentNode, attr: "data-run" | "data-chip" | "data-event" | "data-mark", kind: string, from: string): string[] {
    return [...root.querySelectorAll(`[${attr}]`)].flatMap((node) => {
        const ref = parseEventRef(node.getAttribute(attr) ?? "");
        return ref.success && sameText(ref.value.kind, kind) && ref.value.key.startsWith(`${from}-`) ? [ref.value.key] : [];
    });
}

/** A key made from another's over a kind read a window at a time: the other's, and eight hex digits drawn at random. */
export const drawnFrom = (from: string) => new RegExp(`^${from}-[0-9a-f]{8}$`);

/**
 * A press's row of the ops record `planRowDrop` edits (#1436): a row of its `press` series, by the press's key.
 *
 * @param container - The render's container
 * @param press - The press's key: `p03`
 * @returns Its row
 */
export const dropPressRow = (container: HTMLElement, press: string) => container.querySelector<HTMLElement>(rowAt(entry("press", press)))!;

/**
 * A run of a press's row of the ops record (#1436), by its job's id — what a run of `data`'s own rows is keyed by.
 *
 * @param container - The render's container
 * @param press - The press's key
 * @param id - The job's id: `j4642`
 * @returns Its run, if the row draws it
 */
export const dropRunOf = (container: HTMLElement, press: string, id: string) =>
    container.querySelector<HTMLElement>(`${rowAt(entry("press", press))} [data-run=${JSON.stringify(id)}]`);

/**
 * jsdom lays nothing out. Gives the ribbons' layer its width — the default
 * 240px gutter and a 1000px plot — so a links focus lays its ribbons out, every other
 * element measuring 0; and, given `tall`, a bounded frame a view tall enough
 * for every row (TanStack sizes the frame by `offsetHeight`, the view reads
 * `clientHeight`), so every row mounts and no end clamps to an edge.
 *
 * @param options - Whether a bounded frame's view is tall enough for every row
 * @returns The restore
 */
export function ribbonWidth({ tall = false }: { tall?: boolean } = {}): () => void {
    const heightOf = (el: HTMLElement) => (el.getAttribute("data-virtual-rows") === "bounded" ? 4000 : 0);
    const stubs: Record<string, (el: HTMLElement) => number> = {
        clientWidth: (el) => (el.hasAttribute("data-plan-ribbons") ? 1240 : 0),
        ...(tall ? { clientHeight: heightOf, offsetHeight: heightOf } : {}),
    };
    const saved = Object.keys(stubs).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, get] of Object.entries(stubs)) {
        Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return get(this); } });
    }
    return () => {
        for (const [k, d] of saved) {
            if (d !== undefined) Object.defineProperty(HTMLElement.prototype, k, d);
            else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
        }
    };
}
