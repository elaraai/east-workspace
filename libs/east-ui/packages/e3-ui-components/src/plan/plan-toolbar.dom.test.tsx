/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Plan's toolbar items on its frame's one row under width pressure (#952,
 * #1193, PB20, PB21, #1344): one ladder over its items — the record rail of its
 * one `Slice.bindRecords` first, in the rail's order (each field's chip, the
 * terminal Filters chip, the icon), its summary after every step of it, then
 * the Plan's own (the user's decision): the date navigator's label shortens, the
 * resolution segment folds into its menu, the fold-all toggle into its icon;
 * the key search folds into its icon; the date navigator's arrows go only then
 * (#1740); the fold toggle and the resolution then
 * fold into the date navigator's View, as Calendar's and Roster's do, and the
 * overlaps chip with them; the history item folds last, to its buttons. Where
 * parents nest two levels deep the level stepper stands for the toggle and
 * takes only the room the toggle had: its whole form gives way before every
 * other step, to its two buttons, which stand where the toggle's words did;
 * where the toggle keeps its icon the stepper is that icon; and the View holds
 * it whole — so every other item stands as it does beside the toggle. The window is the date
 * navigator's on a time axis, so the range field of a source holding it is no
 * chip of the rail; on a number axis the leading source's range is, and
 * another source's range follows it. The canvas's rows' source holds no
 * window: its dates stay a chip, and with no source holding the window the
 * navigator steps the canvas's own. Its arrows ask the canvas for a pan of the
 * window's own length, and one with nowhere to go in the time the canvas knows
 * is disabled (#1740). A segment's menu chip draws Font Awesome's caret (#1263). The
 * rail is the Plan's records' on e3 itself (`rail.test-utils.ts`, #1376): its
 * counts are e3's. jsdom lays nothing out, so each item's width is stubbed by
 * the form it shows; the gap is 10px. The row's ResizeObserver is captured, so
 * a test moves the row's width the way the browser reports it: the toolbar
 * draws again only as its items move, and the Plan hands it the same items
 * while what they show holds.
 */

import { describe, test, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { useMemo } from "react";
import { render, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider, useSlotRecipe } from "@chakra-ui/react";
import { DictType, East, IntegerType, StringType, StructType, printFor, toEastTypeValue, variant, some, none, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Editing, Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import {
    system, formatters, EditSession, editingMessages, Toolbar, type HistoryBarProps,
} from "@elaraai/east-ui-components";
import { markOf } from "@elaraai/east-ui-components/testing";
import { Data, Plan } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import * as planEvents from "@elaraai/e3-ui/examples/plan/plan-events";
import { act, settle } from "../e3-web-mount.test-utils.js";
import { boundFrame, frameScrolls } from "../sheet/frame.test-utils.js";
import { entry, pickLevel, planHarness, rowAt, slot, zoomTo } from "./frame/harness.test-utils.js";
import { PLAN_GEOMETRY } from "./geometry.js";
import { rowKeyOf } from "./model.js";
import { emulateWindowScroll, scrollStopped } from "./window-scroll.test-utils.js";
import { usePlanToolbarItems } from "./shell/Toolbar.js";
import type { PlanChrome } from "./root/chrome.js";
import { NOTHING_OVER } from "./root/fallback.js";
import type { PlanEventItemValue, PlanOverlaps } from "./frame/counts.js";
import { asTimeInstant } from "../shared/schedule/instant.js";
import { scheduleEventKey, scheduleOverlaps } from "../shared/schedule/overlaps.js";
import type { PlanEntryRef } from "./use-plan-editing.js";
import { planScale, type PlanScale } from "./scale.js";
import type { PlanToolsState } from "./links/connect.js";
import { PLAN_WORDS } from "./words.js";
import { createPlanController } from "./controller/index.js";
import { PlanControllerContext } from "./controller/react.js";
import { PlanDispatchContext } from "./context.js";
import type { PlanEvent } from "./plan-state.js";
import { rowKey } from "./plan.test-utils.js";
import { RAIL_MODULES, bindRail } from "./rail.test-utils.js";

// ── Grouped halls fixture for Collapse all / Expand all scroll anchoring (#1817) ──

const ANCHOR_HALLS = 45;
const ANCHOR_HALL_START = 10;
const ANCHOR_PRESSES = 12;
const AnchorPress = StructType({ name: StringType });
const AnchorHall = StructType({ name: StringType, presses: DictType(StringType, AnchorPress) });
const AnchorHalls = DictType(StringType, AnchorHall);

function makeAnchorHalls(halls: number, presses: number): ValueTypeOf<typeof AnchorHalls> {
    const out = new Map<string, ValueTypeOf<typeof AnchorHall>>();
    for (let i = 0; i < halls; i++) {
        const n = ANCHOR_HALL_START + i;
        const ps = new Map<string, ValueTypeOf<typeof AnchorPress>>();
        for (let p = 0; p < presses; p++) {
            const pid = `P${n}-${String(p).padStart(2, "0")}`;
            ps.set(pid, { name: `Press ${n}.${p + 1}` });
        }
        out.set(`H${n}`, { name: `Hall ${n}`, presses: ps });
    }
    return out as ValueTypeOf<typeof AnchorHalls>;
}

const foldAnchorHalls = e3.record("fold_anchor_halls", AnchorHalls, {
    initial: makeAnchorHalls(ANCHOR_HALLS, ANCHOR_PRESSES),
    indexes: (index) => ({ fold_anchor_halls_by_name: index.on(["name"]) }),
});

const h = planHarness({ ...RAIL_MODULES, "plan/plan-events": planEvents, "plan/fold-anchor": { foldAnchorHalls } });

// jsdom lacks ResizeObserver; the toolbar observes its row and items through it.
/** The observers the page made, to deliver the row's width change through. */
const observers: { cb: ResizeObserverCallback; targets: Set<Element> }[] = [];
class ResizeObserverStub {
    private readonly entry: { cb: ResizeObserverCallback; targets: Set<Element> };
    constructor(cb: ResizeObserverCallback) { this.entry = { cb, targets: new Set() }; observers.push(this.entry); }
    observe(el: Element) { this.entry.targets.add(el); }
    unobserve(el: Element) { this.entry.targets.delete(el); }
    disconnect() { this.entry.targets.clear(); }
}

/** The stubbed layout: the toolbar row's box. */
const row = { px: 0 };

/** Moves the toolbar row's width and tells the row's observer, as the browser does. */
function resize(px: number) {
    row.px = px;
    act(() => {
        for (const o of observers) {
            const at = [...o.targets].find((t) => t.hasAttribute("data-toolbar"));
            if (at !== undefined) o.cb([{ target: at } as ResizeObserverEntry], {} as ResizeObserver);
        }
    });
}

/** Each item's width in each of its forms, widest first (a hidden form has no box). */
const FORM_PX: Record<string, readonly number[]> = {
    "record-slices": [300, 240, 160, 110, 40],
    "record-summary": [200],
    seek: [200, 44],
    groups: [170, 90],
    "time-navigation": [260, 230, 180, 220],
    resolution: [150, 80],
    overlaps: [110, 50],
    tools: [180, 70],
    "tools-link": [90],
    history: [220, 140],
};

/**
 * The level stepper's forms (a Plan whose parents nest two levels deep): whole, its chip between its buttons — wider
 * than the toggle's words; its two buttons — narrower than them; and the toggle's icon. In the theme its whole form is
 * 134–176px by its chip's words, its two buttons 68.75px, the toggle's words 87.375px (`Expand all`) and its icon
 * 32.375px: the proportions here.
 */
const LEVELS_PX: readonly number[] = [290, 130, 90];

/** Each item's width in each of its forms, the fold control the level stepper. */
const NESTED_PX: Record<string, readonly number[]> = { ...FORM_PX, groups: LEVELS_PX };

/** The fold control's width, by what it draws: the stepper whole or its two buttons, else the toggle with its words or its icon alone. */
function groupsPx(el: Element): number {
    if (el.querySelector("[data-plan-fold-levels] [data-plan-segmenu='levels']") !== null) return LEVELS_PX[0]!;
    if (el.querySelector("[data-plan-fold-levels]") !== null) return LEVELS_PX[1]!;
    return el.querySelector("[data-plan-fold-all]")?.textContent === "" ? FORM_PX["groups"]![1]! : FORM_PX["groups"]![0]!;
}

/** Optional override for `record-summary`'s measured width in tests that vary summary length dynamically. */
let summaryWidth: ((el: Element) => number) | undefined;

function widthOf(el: Element): number {
    if (el.hasAttribute("data-toolbar")) return row.px;
    const key = el.getAttribute("data-toolbar-item");
    if (key === null) return 0;
    if (key === "groups") return groupsPx(el);
    if (key === "record-summary" && summaryWidth !== undefined) return summaryWidth(el);
    return FORM_PX[key]?.[Number(el.getAttribute("data-toolbar-form"))] ?? 0;
}

const originalRect = Element.prototype.getBoundingClientRect;
const originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;

const W27 = new Date("2026-06-29T00:00:00Z");
const W28 = new Date("2026-07-06T00:00:00Z");
const W39 = new Date("2026-09-21T00:00:00Z");
const W45 = new Date("2026-11-02T00:00:00Z");

/** The window the toolbar's navigator reads: twelve weeks from W27, by the week. */
const WEEKLY: PlanScale = planScale({ kind: "time", window: { min: W27, max: W39 }, resolution: "week", words: PLAN_WORDS })!;

/** A number axis's window: the eight steps `[1, 9)`. */
const STEPS: PlanScale = planScale({ kind: "number", window: { min: 1, max: 9 }, step: 1, words: PLAN_WORDS })!;

/**
 * The rail over the dated rows (#1344): one source, `dated`, holding the
 * window as an event kind's or a tab's does — its owner and hall fields chips
 * of the rail and its range — the window — the date navigator's, nothing
 * narrowed: two rows in the window — Team A's in W27, Team B's in W28, both in
 * Hall 1, another session's — as the canvas hands them over.
 *
 * @returns The chrome's narrowing parts, its lead the dated rows'
 */
async function railParts(): Promise<ChromeParts> {
    await h.patch(records.planDatedRows, new Map([
        ["r1", { at: W27, owner: "Team A", hall: "Hall 1" }],
        ["r2", { at: W28, owner: "Team B", hall: "Hall 1" }],
    ]));
    const rail = await bindRail(() => Slice.bindRecords("plan.toolbar.ladder", {
        dated: {
            source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at", "plan_dated_rows_by_owner_at", "plan_dated_rows_by_hall_at"] }),
            fields: { owner: { label: "Owner", hints: ["Team A", "Team B"] }, hall: { label: "Hall", hints: ["Hall 1"] }, at: { label: "Dates" } },
            range: "at", search: [], initial: { at: { from: W27, to: W39 } },
        },
    }), ["fields", "summary"]);
    const part = rail.part("dated");
    const holder = { source: "dated", part };
    return { slices: rail.chrome, windowParts: [holder], lead: holder, nouns: { dated: "dated rows" }, affordances: ["fields", "summary"] };
}

/** A key search over a seekable source's String keys — the toolbar mounts it; nothing here searches. */
const SEARCH: NonNullable<PlanChrome["search"]> = {
    resetKey: "r1", requery: 0, keyType: toEastTypeValue(StringType),
    find: async () => ({ found: false, row: 0, count: 0 }), listRange: async () => [], jump: () => {}, clear: () => {},
};

/** An editing session's history bar props — over the session itself, as a test sets its state. */
function historyProps(): HistoryBarProps<PlanEntryRef> & { session: EditSession<PlanEntryRef> } {
    const Run = StructType({ id: StringType, end: IntegerType });
    const session = new EditSession<PlanEntryRef>({
        sourceId: "runs", entryType: Run, draftType: Editing.Types.Draft(Run), idField: "id",
        apply: () => variant("applied", { revision: none }), patch: undefined, refresh: undefined,
    });
    const noop = () => {};
    return { session, words: { ...formatters("en-US"), m: editingMessages }, editing: false, onAction: noop, onIssue: noop };
}

/** Two jobs on Press B2 at once on Tuesday 20 October, and the one pair they make (#1198). */
function onePair(): PlanOverlaps {
    const job = (key: string, from: number, to: number): PlanEventItemValue => ({
        kind: "job", key, title: `${key} title`,
        start: some(asTimeInstant(new Date(Date.UTC(2026, 9, 20, from)))), end: some(asTimeInstant(new Date(Date.UTC(2026, 9, 20, to)))),
        resource: some({ kind: "presses", key: "b2" }), status: none, minutes: 60n, length: 0, due: none,
        state: variant("confirmed", null), quantity: none, lane: none, locked: none, child: none, colors: [],
    });
    return scheduleOverlaps([[job("J-1018", 6, 12), job("J-1019", 10, 13)]]);
}

/** What a canvas's chrome hands the toolbar — nothing but the styles, until a test gives it more. */
type ChromeParts = Partial<Omit<PlanChrome, "styles">>;

/** The names of a Plan's levels whose parents nest two levels deep: its halls, their presses, and the presses' jobs. */
const NESTED_LEVELS: readonly string[] = ["Halls", "Presses", "Jobs"];

/**
 * The Plan's items on the frame's one row, as its frame lays them out — with the overlaps among its events, when a
 * test gives them, what its items ask of the canvas told to `heard`, when a test listens, and the names of its levels,
 * when a test nests its parents.
 */
function Harness({ parts, overlaps, heard, levels }: { parts: ChromeParts; overlaps?: PlanOverlaps; heard?: (event: PlanEvent) => void; levels?: readonly string[] }) {
    const controller = useMemo(() => {
        const value = createPlanController({ grain: parts.grain ?? "resource", collapsed: [] });
        // This layout fixture declares one parent; controller behavior has its own tests.
        value.groupKeys = () => parts.grain === undefined ? [] : [rowKey("group")];
        // Or parents nesting as deep as the levels it names, the first level open: the toolbar's stepper reads no more.
        if (levels !== undefined) {
            value.levelNames = () => levels;
            value.openLevels = () => 1;
        }
        return value;
    }, [parts.grain, levels]);
    const items = <Items parts={parts} {...(overlaps === undefined ? {} : { overlaps })} />;
    return <PlanControllerContext.Provider value={controller}>
        {heard === undefined ? items : <PlanDispatchContext.Provider value={heard}>{items}</PlanDispatchContext.Provider>}
    </PlanControllerContext.Provider>;
}

/** No time known: the navigator's arrows are held to nothing. */
const NOTHING_KNOWN = (): undefined => undefined;

function Items({ parts, overlaps }: { parts: ChromeParts; overlaps?: PlanOverlaps }) {
    const styles = useSlotRecipe({ key: "plan" })() as unknown as Record<string, Record<string, unknown>>;
    const chrome: PlanChrome = {
        words: PLAN_WORDS, styles, storageKey: "plan.toolbar", scale: WEEKLY,
        slices: undefined, windowParts: [], lead: undefined, rowsPart: undefined, eventParts: [], nouns: {}, rowsNoun: "rows", countsGroups: false, windowError: undefined,
        // The date navigator's moves: its own test hears them.
        moveWindow: () => {},
        knownTime: NOTHING_KNOWN,
        affordances: [], resolutions: [], grain: undefined, transport: undefined, search: undefined,
        // How the frame shows the source being read (#1398): the toolbar never reads it.
        cold: undefined, busy: false, pitch: 42,
        diagnostics: { skipped: 0 },
        history: undefined, sessions: [], events: undefined, cells: undefined, linksOver: [], over: NOTHING_OVER, barLegend: undefined, tools: undefined, where: (issue) => issue.entry, footer: [], id: undefined, narrow: false,
        // Whether a command writes now: the toolbar's items write nothing of their own.
        writable: true,
        // The inspector's reads: the toolbar takes none.
        inspect: { row: () => undefined, valueAt: () => undefined, resource: () => undefined, resourceKey: (ref) => ref.key, resourceByKey: () => some(none), entryRows: () => new Map(), resources: () => undefined, events: () => [], refusals: () => [], origin: () => undefined },
        // The overlaps chip's selection (#1198): its own test hears it.
        selectEvents: () => {},
        // Whether the panel's cards drag (#1259, #1196): the toolbar never reads it.
        takesCards: false,
        takesEvents: false,
        patchKinds: new Set(),
        ...parts,
    };
    return <Toolbar items={usePlanToolbarItems(chrome, overlaps)} />;
}

/** A canvas with a root group, the rail over its rows, the resolutions and editing. */
async function everything(): Promise<ChromeParts> {
    return { ...await railParts(), resolutions: ["week", "day"], grain: "group", history: historyProps() };
}

/** Each item's form of its forms, as the toolbar says it folded them, in the row's order. */
function stateOf(container: HTMLElement): Map<string, number> {
    const text = container.querySelector("[data-toolbar]")!.getAttribute("data-toolbar-state")!;
    return new Map(text.split(";").map((part) => {
        const [key, of] = part.split("=");
        return [key!, Number(of!.split("/")[0])] as const;
    }));
}

/** One step of a ladder: each item it folds, to its form — several at once where they fold as one bundle. */
type LadderStep = ReadonlyArray<readonly [string, number]>;

/**
 * The Plan's ladder, step by step: the rail's (each field's chip, the
 * terminal chip, the icon) and its summary, then the Plan's own — the date
 * navigator's label shortens, the resolution folds to its menu, the fold
 * toggle to its icon, the navigator's arrows go, and the three fold into the
 * navigator's View together — the history last.
 */
const LADDER: readonly LadderStep[] = [
    [["record-slices", 1]], [["record-slices", 2]], [["record-slices", 3]], [["record-slices", 4]],
    [["record-summary", 1]], [["time-navigation", 1]], [["resolution", 1]], [["groups", 1]], [["time-navigation", 2]],
    [["groups", 2], ["time-navigation", 3], ["resolution", 2]],
    [["history", 1]],
];

/** A seekable canvas's ladder, its key search in it: the key search's step,
 *  then the history's. */
const SEEK_LADDER: readonly LadderStep[] = [[["seek", 1]], [["history", 1]]];

/** A nested Plan's ladder (its parents two levels deep): the level stepper's whole form gives way first of all, the
 *  rail's steps included, to its two buttons; then the one-level Plan's ladder, step for step, the stepper taking the
 *  toggle's icon where the toggle does and folding into the navigator's View with the others. */
const NESTED_LADDER: readonly LadderStep[] = [
    [["groups", 1]],
    ...LADDER.map((step) => step.map(([key, form]) => [key, key === "groups" ? form + 1 : form] as const)),
];

/** The Plan's ladder with an overlapping pair (#1198, #1344): the overlaps chip
 *  shortens after the date navigator's label does, and folds into its View with
 *  the fold toggle and the resolution, one move. */
const OVERLAPS_LADDER: readonly LadderStep[] = [
    [["record-slices", 1]], [["record-slices", 2]], [["record-slices", 3]], [["record-slices", 4]],
    [["record-summary", 1]], [["time-navigation", 1]], [["overlaps", 1]], [["resolution", 1]], [["groups", 1]], [["time-navigation", 2]],
    [["groups", 2], ["time-navigation", 3], ["resolution", 2], ["overlaps", 2]],
    [["history", 1]],
];

/** Walks a ladder: each configuration on it holds in exactly the row it needs,
 *  and a pixel less takes the next step — and only that one — the overlaps
 *  among the events given, when a test gives them, and the levels it names,
 *  when a test nests the Plan's parents. */
function walk(parts: ChromeParts, start: ReadonlyMap<string, number>, ladder: readonly LadderStep[], { overlaps, levels }: { overlaps?: PlanOverlaps; levels?: readonly string[] } = {}) {
    const px = levels === undefined ? FORM_PX : NESTED_PX;
    let forms = new Map(start);
    row.px = needs(forms, px);
    const ui = render(<ChakraProvider value={system}><Harness parts={parts} {...(overlaps === undefined ? {} : { overlaps })} {...(levels === undefined ? {} : { levels })} /></ChakraProvider>);
    expect(stateOf(ui.container)).toEqual(forms);
    const at = (width: number) => {
        resize(width);
        return stateOf(ui.container);
    };
    for (const step of ladder) {
        const room = needs(forms, px);
        expect(at(room), `${room}px`).toEqual(forms);
        forms = new Map(forms);
        for (const [key, form] of step) forms.set(key, form);
        expect(at(room - 1), `${room - 1}px, the step ${step.map(([key, form]) => `${key}→${form}`).join(" + ")}`).toEqual(forms);
    }
    return ui.container;
}

/** The row a configuration needs: every drawn form's width, each item's as `widths` gives it, and a 10px gap between drawn items. */
function needs(forms: ReadonlyMap<string, number>, widths: Record<string, readonly number[]> = FORM_PX): number {
    const drawn = [...forms].flatMap(([key, form]) => {
        const px = widths[key]![form];
        return px === undefined ? [] : [px];
    });
    return drawn.reduce((a, b) => a + b, 0) + 10 * Math.max(0, drawn.length - 1);
}

/** What the tools' chrome holds for the inspector's Connect to…, which the toolbar never reads. */
const NO_LINKING = { kinds: [], refusal: () => undefined, draw: () => false, templates: new Map<string, string>(), holdTemplate: () => {} } as const;

describe("the Plan's toolbar items (#952, #1193, #1344)", () => {
    beforeAll(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
        Element.prototype.getBoundingClientRect = function (this: Element) {
            const width = widthOf(this);
            return { x: 0, y: 0, left: 0, top: 0, width, height: 30, right: width, bottom: 30, toJSON() { return {}; } } as DOMRect;
        };
    });
    // The row's gap, spied on for each test: the harness restores every mock once a test ends.
    beforeEach(() => {
        const computed = window.getComputedStyle.bind(window);
        vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
            const style = computed(el, pseudo);
            if (!el.hasAttribute("data-toolbar")) return style;
            return new Proxy(style, { get: (target, prop) => (prop === "columnGap" ? "10px" : Reflect.get(target, prop)) });
        });
    });
    afterAll(() => {
        Element.prototype.getBoundingClientRect = originalRect;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
        vi.restoreAllMocks();
    });

    test("they are one row in §7.1's order: the rail's chips, the fold toggle, the date navigator, the resolution; at the end the rail's summary and the history (PB20)", async () => {
        row.px = 4000;
        const parts = await everything();
        const { container } = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
        await settle();
        expect([...stateOf(container).keys()]).toEqual(["record-slices", "record-summary", "groups", "time-navigation", "resolution", "history"]);
        const end = [...container.querySelectorAll("[data-toolbar-item][data-toolbar-end]")].map((el) => el.getAttribute("data-toolbar-item"));
        expect(end).toEqual(["record-summary"]);
        // The rail holds the dated rows' fields; their range is the window, the date navigator's — no chip of the rail.
        const chips = [...container.querySelectorAll("[data-toolbar-item='record-slices'] [data-record-slice-field]")]
            .map((el) => `${el.getAttribute("data-record-slice-source")}.${el.getAttribute("data-record-slice-field")}`);
        expect(chips).toEqual(["dated.owner", "dated.hall"]);
        expect(container.querySelector("[data-toolbar-item='time-navigation'] [data-time-navigation='plan']")).not.toBeNull();
        // The window holds every row: the summary names none; a narrowing that hides some names them, in the Plan's
        // words (#1358), as e3 counts them.
        expect(container.querySelector("[data-toolbar-item='record-summary']")!.textContent).toBe("");
        await act(async () => { parts.lead!.part.choose("owner", [printFor(StringType)("Team A")]); });
        await settle();
        expect(container.querySelector("[data-toolbar-item='record-summary']")!.textContent).toBe("1 of 2 dated rows");
        // A Plan approves and rejects nothing (#1260): no review item, no batch verbs.
        expect(container.querySelector('[data-toolbar-item="review"], [data-review-batch]')).toBeNull();
        // The history item leaves the session's error to the frame's banners.
        const history = historyProps();
        history.session.error = "Refused by the host";
        cleanup();
        const errored = render(<ChakraProvider value={system}><Harness parts={{ history }} /></ChakraProvider>);
        expect(errored.container.querySelector('[data-toolbar-item="history"] [data-slot="history"]')).not.toBeNull();
        expect(errored.container.querySelector('[role="alert"]')).toBeNull();
    });

    test("record-summary invalidates its cached width on slice change so clearing a filter unfolds it back into the toolbar", async () => {
        const parts = await everything();
        // Simulate a short summary initially (120px) and a wider summary while Owner is narrowed (320px).
        summaryWidth = () => (parts.lead!.part.read().where.has("owner") ? 320 : 120);
        try {
            // Pick a row width where record-slices=3 (110, last ladder step before summary), record-summary=0 (120),
            // groups=0 (170), time-navigation=0 (260), resolution=0 (150), history=0 (220) + 5 gaps (50) = 1080 fits,
            // while a 320px summary overflows even after record-slices=4 (40 + 320 + 170 + 260 + 150 + 220 + 50 = 1210 > 1120)
            // and folds record-summary to form 1 (hidden).
            row.px = 1120;
            const { container } = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
            await settle();
            expect(stateOf(container).get("record-summary")).toBe(0);

            // Narrow by Team A: summary widens to 320px and folds out of the row.
            await act(async () => { parts.lead!.part.choose("owner", [printFor(StringType)("Team A")]); });
            await settle();
            expect(stateOf(container).get("record-summary")).toBe(1);

            // Clear all filters: summary shrinks back to 120px and must unfold back to form 0 instead of staying stuck hidden.
            await act(async () => { parts.lead!.part.clearAll(); });
            await settle();
            expect(stateOf(container).get("record-summary")).toBe(0);
        } finally {
            summaryWidth = undefined;
        }
    });

    test("record-summary unfolds when async counts land after folding in pending state", async () => {
        const parts = await everything();
        // Simulate a wide pending skeleton (320px) before counts resolve, and a short resolved summary (120px) once exact counts land.
        summaryWidth = () => {
            const count = parts.lead!.part.count();
            return count.type === "none" ? 320 : 120;
        };
        try {
            row.px = 1120;
            const { container } = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
            await settle();
            expect(stateOf(container).get("record-summary")).toBe(0);

            // Hold the next count query so `choose` renders in pending state (320px) and folds `record-summary` to form 1 (unmounted).
            const hold = h.e3.hold((req) => req.kind === "find" && req.query.get("index") === "plan_dated_rows_by_owner_at");
            await act(async () => { parts.lead!.part.choose("owner", [printFor(StringType)("Team A")]); });
            await hold.holding;
            expect(stateOf(container).get("record-summary")).toBe(1);

            // Release the held count query with no further slice edits: once the exact count resolves (120px),
            // `useRecordSlicesSummaryVersion` bumps `record-summary`'s version and unfolds it back to form 0.
            await act(async () => { hold.release(); });
            await settle();
            expect(stateOf(container).get("record-summary")).toBe(0);
        } finally {
            summaryWidth = undefined;
        }
    });

    test("the date navigator keeps its arrows as its label shortens, and steps its window a screenful; the arrows go only once the resolution and the fold toggle have folded (#1740)", async () => {
        const moved: (readonly [number, number])[] = [];
        const asked: PlanEvent[] = [];
        const parts: ChromeParts = { ...await everything(), moveWindow: (min, max) => { moved.push([min, max]); } };
        // The rail at its icon and its summary folded: the row has room for every form of the Plan's own but the navigator's widest.
        const shortened = new Map([["record-slices", 4], ["record-summary", 1], ["groups", 0], ["time-navigation", 1], ["resolution", 0], ["history", 0]]);
        row.px = needs(shortened);
        const { container } = render(<ChakraProvider value={system}><Harness parts={parts} heard={(event) => { asked.push(event); }} /></ChakraProvider>);
        expect(stateOf(container)).toEqual(shortened);
        const navigator = () => container.querySelector<HTMLElement>("[data-toolbar-item='time-navigation']")!;
        // Its short label, the window's month and year (#1820), between its arrows: each named for the twelve weeks it steps.
        expect(navigator().querySelector("[data-time-label]")!.textContent).toBe("Jun – Sep 2026");
        expect(within(navigator()).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Previous 12 weeks", "Choose plan dates", "Next 12 weeks"]);
        // An arrow asks the canvas for a pan of the window's twelve columns, as a two-finger pan does: the canvas's one
        // step, which stops where the time it knows does. The navigator writes no window of its own for it.
        fireEvent.click(within(navigator()).getByRole("button", { name: "Next 12 weeks" }));
        fireEvent.click(within(navigator()).getByRole("button", { name: "Previous 12 weeks" }));
        expect(asked).toEqual([{ t: "pan", buckets: 12 }, { t: "pan", buckets: -12 }]);
        expect(moved).toEqual([]);
        // The resolution at its menu and the fold toggle at its icon: the arrows are the next to go, the label staying.
        const bare = new Map([...shortened, ["groups", 1], ["time-navigation", 2], ["resolution", 1]]);
        resize(needs(bare));
        expect(stateOf(container)).toEqual(bare);
        expect(within(navigator()).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Choose plan dates"]);
        expect(navigator().querySelector("[data-time-label]")!.textContent).toBe("Jun – Sep 2026");
    });

    test("an arrow with nowhere to go in the time the canvas knows is disabled, and says why; one with fewer weeks left than a screenful still steps; the popover carries no duplicate footer arrows (#1740, #1819)", async () => {
        const asked: PlanEvent[] = [];
        const heard = (event: PlanEvent) => { asked.push(event); };
        const everythingKnown = await everything();
        row.px = 4000;
        const arrows = (container: HTMLElement) => {
            const navigator = within(container.querySelector<HTMLElement>("[data-toolbar-item='time-navigation']")!);
            return { back: navigator.getByRole<HTMLButtonElement>("button", { name: "Previous 12 weeks" }), forward: navigator.getByRole<HTMLButtonElement>("button", { name: "Next 12 weeks" }) };
        };
        // The window is W27 to W39, and the canvas knows W27 to W45: nothing earlier, and six weeks later — fewer than
        // the twelve a step asks for, which the canvas's pan cuts to what is left.
        const some = render(<ChakraProvider value={system}><Harness parts={{ ...everythingKnown, knownTime: () => [W27.getTime(), W45.getTime()] }} heard={heard} /></ChakraProvider>);
        await settle();
        expect(arrows(some.container).back.disabled).toBe(true);
        expect(arrows(some.container).back.getAttribute("title")).toBe("No earlier dates");
        expect(arrows(some.container).forward.disabled).toBe(false);
        expect(arrows(some.container).forward.getAttribute("title")).toBeNull();
        fireEvent.click(arrows(some.container).back);
        expect(asked).toEqual([]);
        fireEvent.click(arrows(some.container).forward);
        expect(asked).toEqual([{ t: "pan", buckets: 12 }]);
        // The popover does not duplicate the toolbar's stride arrows in its footer (#1819).
        await userEvent.setup().click(within(some.container).getByRole("button", { name: "Choose plan dates" }));
        const popover = await screen.findByRole("dialog");
        expect(within(popover).queryByRole("button", { name: "Previous 12 weeks" })).toBeNull();
        expect(within(popover).queryByRole("button", { name: "Next 12 weeks" })).toBeNull();
        cleanup();
        // The window is the whole of what the canvas knows: neither arrow has anywhere to go.
        const whole = render(<ChakraProvider value={system}><Harness parts={{ ...everythingKnown, knownTime: () => [W28.getTime(), W39.getTime() - 1] }} heard={heard} /></ChakraProvider>);
        await settle();
        expect(arrows(whole.container).back.disabled).toBe(true);
        expect(arrows(whole.container).forward.disabled).toBe(true);
        expect(arrows(whole.container).forward.getAttribute("title")).toBe("No later dates");
        cleanup();
        // Nothing known — a record that holds nothing yet — holds the arrows to nothing.
        const none = render(<ChakraProvider value={system}><Harness parts={everythingKnown} heard={heard} /></ChakraProvider>);
        await settle();
        expect(arrows(none.container).back.disabled).toBe(false);
        expect(arrows(none.container).forward.disabled).toBe(false);
    });

    test("a narrowing row folds the rail first, then its summary; the date navigator's label shortens, the resolution and the fold toggle shorten, the navigator's arrows go, the three fold into the navigator's View, and the history folds last (PB21)", async () => {
        const start = new Map([["record-slices", 0], ["record-summary", 0], ["groups", 0], ["time-navigation", 0], ["resolution", 0], ["history", 0]]);
        const c = walk(await everything(), start, LADDER);
        // Folded all the way: the rail's icon, no summary, the navigator's View, and the history's buttons alone.
        expect(c.querySelector("[data-toolbar-item='record-slices'] [data-rail-rung='icon']")).not.toBeNull();
        expect(c.querySelector("[data-toolbar-item='record-summary']")).toBeNull();
        expect(c.querySelector("[data-toolbar-item='groups'], [data-toolbar-item='resolution'], [data-plan-seg='resolution']")).toBeNull();
        expect(c.querySelector("[data-history-form='buttons']")).not.toBeNull();
        const view = c.querySelector<HTMLElement>("[data-toolbar-item='time-navigation'] [data-time-trigger]")!;
        expect(markOf(view)).toBe("fas calendar-week");
        // The View holds the fold toggle and the resolution, a click away.
        await userEvent.setup().click(view);
        const popover = await screen.findByRole("dialog");
        const toggle = popover.querySelector("[data-plan-fold-all]")!;
        expect(toggle.getAttribute("aria-label")).toBe("Expand all");
        expect(markOf(toggle)).toBe("fas angles-down Expand all");
        expect(within(popover).getByRole("radiogroup", { name: "Resolution" }).getAttribute("data-plan-seg")).toBe("compact-resolution");
    });

    test("where parents nest two levels deep, the level stepper's whole form gives way before every other step, the rail's included, to its two buttons; it takes the fold toggle's icon where the toggle does, and folds into the navigator's View with the others, which holds it whole", async () => {
        const start = new Map([["record-slices", 0], ["record-summary", 0], ["groups", 0], ["time-navigation", 0], ["resolution", 0], ["history", 0]]);
        const c = walk(await everything(), start, NESTED_LADDER, { levels: NESTED_LEVELS });
        // Folded all the way: no fold control in the row; the View holds the stepper whole, its chip between its buttons.
        expect(c.querySelector("[data-toolbar-item='groups'], [data-plan-fold-levels], [data-plan-fold-all]")).toBeNull();
        await userEvent.setup().click(c.querySelector<HTMLElement>("[data-toolbar-item='time-navigation'] [data-time-trigger]")!);
        const popover = await screen.findByRole("dialog");
        expect(popover.querySelector("[data-plan-fold-all]")).toBeNull();
        const stepper = popover.querySelector("[data-plan-fold-levels]")!;
        expect([...stepper.querySelectorAll("[data-plan-fold-level]")].map((button) => button.getAttribute("aria-label"))).toEqual(["Fold a level", "Open a level"]);
        expect(stepper.querySelector("[data-plan-segmenu='levels']")!.textContent).toBe("Presses");
    });

    test("the level stepper takes only the room the fold toggle had: at every width each other item stands in the form a one-level Plan's row gives it, or a fuller one; the stepper is whole only where nothing else has folded, and where it shortens past its two buttons it is the toggle's very icon", async () => {
        const parts = await everything();
        const start = new Map([["record-slices", 0], ["record-summary", 0], ["groups", 0], ["time-navigation", 0], ["resolution", 0], ["history", 0]]);
        // Every width either ladder moves at: the row each configuration on it needs, and a pixel less.
        const rows = (ladder: readonly LadderStep[], widths: Record<string, readonly number[]>) => {
            let forms = new Map(start);
            const out = [needs(forms, widths)];
            for (const step of ladder) {
                forms = new Map([...forms, ...step]);
                out.push(needs(forms, widths));
            }
            return out;
        };
        const widths = [...new Set([...rows(LADDER, FORM_PX), ...rows(NESTED_LADDER, NESTED_PX)].flatMap((px) => [px, px - 1]))].sort((a, b) => b - a);
        row.px = widths[0]!;
        const one = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
        const nested = render(<ChakraProvider value={system}><Harness parts={parts} levels={NESTED_LEVELS} /></ChakraProvider>);
        const groups = (container: HTMLElement) => container.querySelector("[data-toolbar-item='groups']")?.innerHTML;
        const stepperForms = new Set<number>();
        for (const px of widths) {
            resize(px);
            const flat = stateOf(one.container);
            const deep = stateOf(nested.container);
            for (const [key, form] of deep) {
                if (key !== "groups") expect(form, `${key} at ${px}px`).toBeLessThanOrEqual(flat.get(key)!);
            }
            if (deep.get("groups") === 0) expect([...deep].filter(([, form]) => form > 0), `${px}px`).toEqual([]);
            if (deep.get("groups") === 2) expect(groups(nested.container), `${px}px`).toBe(groups(one.container));
            stepperForms.add(deep.get("groups")!);
        }
        // Every form of the stepper's was met: whole, its two buttons, the toggle's icon, and in the View.
        expect([...stepperForms].sort()).toEqual([0, 1, 2, 3]);
    });

    test("the rail's summary folds after every step of the rail; its Filters editor keeps the count of what a narrowing hides (#1340, #1358)", async () => {
        // The rail at its icon, the summary folded: the Plan's own items at their widest; an owner chosen.
        const folded = new Map([["record-slices", 4], ["record-summary", 1], ["groups", 0], ["time-navigation", 0], ["resolution", 0], ["history", 0]]);
        row.px = needs(folded);
        const parts = await everything();
        parts.lead!.part.choose("owner", [printFor(StringType)("Team A")]);
        const { container } = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
        expect(stateOf(container)).toEqual(folded);
        await userEvent.setup().click(container.querySelector("[data-toolbar-item='record-slices'] [data-slot='railTrigger']")!);
        const editor = await screen.findByRole("dialog");
        // The count is e3's, of the record's index.
        await settle();
        expect(editor.querySelector("[data-record-slices-summary]")!.textContent).toBe("1 of 2 dated rows");
    });

    test("while a choice narrows the rows, a source holding the window says what its count is within — never `of` its total, which would read as those rows' own (#1710)", async () => {
        // Three dated rows, the third past the window: the window holds two of them, whichever owner's.
        await h.patch(records.planDatedRows, new Map([
            ["r1", { at: W27, owner: "Team A", hall: "Hall 1" }],
            ["r2", { at: W28, owner: "Team B", hall: "Hall 1" }],
            ["r3", { at: W45, owner: "Team B", hall: "Hall 2" }],
        ]));
        // The canvas's rows' source, narrowed by owner and holding no window, beside the source that holds it.
        const rail = await bindRail(() => Slice.bindRecords("plan.toolbar.within", {
            rows: {
                source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at", "plan_dated_rows_by_owner_at"] }),
                fields: { owner: { label: "Owner", hints: ["Team A", "Team B"] } }, search: [],
            },
            dated: {
                source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
                fields: { at: { label: "Dates" } }, range: "at", search: [], initial: { at: { from: W27, to: W39 } },
            },
        }), ["fields", "summary"]);
        const holder = { source: "dated", part: rail.part("dated") };
        const parts: ChromeParts = {
            slices: rail.chrome, windowParts: [holder], lead: holder, rowsPart: rail.part("rows"),
            nouns: { rows: "halls", dated: "events" }, affordances: ["fields", "summary"],
        };
        row.px = 4000;
        const { container } = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
        await settle();
        const counted = (source: string) => container.querySelector(`[data-toolbar-item='record-summary'] [data-record-slice-source='${source}']`)?.textContent;
        // No choice among the rows: every row is listed, so the rows are not named, and the window's count is `of` its source's.
        expect([counted("rows"), counted("dated")]).toEqual([undefined, "2 of 3 events"]);
        // An owner chosen: one row of the three — and the window's two events are every owner's, said as the window's.
        await act(async () => { rail.part("rows").choose("owner", [printFor(StringType)("Team A")]); });
        await settle();
        expect([counted("rows"), counted("dated")]).toEqual(["1 of 3 halls", "2 events in these dates"]);
    });

    test("on a seekable source the key search follows the rail and its summary; it folds to its icon after them, before the history (PB21)", async () => {
        const seekable = { ...await everything(), search: SEARCH };
        row.px = 4000;
        const wide = render(<ChakraProvider value={system}><Harness parts={seekable} /></ChakraProvider>);
        // After the rail's narrowing and before the fold toggle, in §7.1's order; its box with room.
        expect([...stateOf(wide.container).keys()]).toEqual(["record-slices", "record-summary", "seek", "groups", "time-navigation", "resolution", "history"]);
        expect(wide.container.querySelector('[data-toolbar-item="seek"] [data-part="dataset-key-search"]')).not.toBeNull();
        cleanup();
        const c = walk({ search: SEARCH, history: historyProps() }, new Map([["seek", 0], ["history", 0]]), SEEK_LADDER);
        // The key search's icon, named in the Plan's words; no box.
        expect(c.querySelector("[data-toolbar-item='seek'] [data-key-search='icon']")!.getAttribute("aria-label")).toBe("Search Records");
        expect(c.querySelector("[data-part='dataset-key-search']")).toBeNull();
        expect(c.querySelector("[data-history-form='buttons']")).not.toBeNull();
    });

    test("on a time axis the overlaps chip shortens after the date navigator's label does, and folds into its View with the fold toggle and the resolution, one move; the View's chip selects the first pair (#1198, #1344)", async () => {
        const pair = onePair();
        const selected: (readonly string[])[] = [];
        const parts: ChromeParts = { ...await everything(), selectEvents: (keys) => { selected.push(keys); } };
        const start = new Map([["record-slices", 0], ["record-summary", 0], ["groups", 0], ["time-navigation", 0], ["resolution", 0], ["overlaps", 0], ["history", 0]]);
        const c = walk(parts, start, OVERLAPS_LADDER, { overlaps: pair });
        // Folded all the way: no chip in the row; the View holds it, beside the fold toggle and the resolution.
        expect(c.querySelector("[data-toolbar-item='overlaps'], [data-plan-overlaps]")).toBeNull();
        await userEvent.setup().click(c.querySelector<HTMLElement>("[data-toolbar-item='time-navigation'] [data-time-trigger]")!);
        const popover = await screen.findByRole("dialog");
        expect(popover.querySelector("[data-plan-fold-all]")).not.toBeNull();
        const chip = popover.querySelector<HTMLElement>("[data-plan-overlaps]")!;
        expect(chip.textContent).toBe("1 overlap");
        expect(chip.getAttribute("aria-label")).toBe("1 overlap — select the first pair");
        fireEvent.click(chip);
        expect(selected).toEqual([[scheduleEventKey(pair.pairs[0]!.first), scheduleEventKey(pair.pairs[0]!.second)]]);
    });

    test("on a number axis the leading source's range is a chip of the rail, and another source's range follows it, out of the rail; no date navigator", async () => {
        // The orders by their whole days and the vans by theirs, each holding the window `[1, 9)`.
        const rail = await bindRail(() => Slice.bindRecords("plan.toolbar.number", {
            orders: {
                source: Data.bindPaged(records.planDayOrders, { indexes: ["plan_day_orders_by_day"] }),
                fields: { day: { label: "Day" } }, range: "day", initial: { day: { from: 1n, to: 9n } },
            },
            vans: {
                source: Data.bindPaged(records.planDayVans, { indexes: ["plan_day_vans_by_day"] }),
                fields: { day: { label: "Day" } }, range: "day", initial: { day: { from: 1.0, to: 9.0 } },
            },
        }), ["fields"]);
        const orders = rail.part("orders");
        const vans = rail.part("vans");
        row.px = 4000;
        const { container } = render(<ChakraProvider value={system}><Harness parts={{
            scale: STEPS, slices: rail.chrome, windowParts: [{ source: "orders", part: orders }, { source: "vans", part: vans }],
            lead: { source: "orders", part: orders }, affordances: ["fields"],
        }} /></ChakraProvider>);
        await settle();
        const chips = [...container.querySelectorAll("[data-toolbar-item='record-slices'] [data-record-slice-field]")]
            .map((el) => `${el.getAttribute("data-record-slice-source")}.${el.getAttribute("data-record-slice-field")}`);
        expect(chips).toEqual(["orders.day"]);
        expect(container.querySelector("[data-toolbar-item='time-navigation']")).toBeNull();
    });

    test("a slice with no source holding the window keeps the date navigator, which steps the canvas's own; the canvas's rows' dates stay a chip of the rail (#1344)", async () => {
        // The canvas's rows' source, its range naming their dates — which holds no window: the rows never follow the dates.
        const rail = await bindRail(() => Slice.bindRecords("plan.toolbar.own", {
            rows: {
                source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
                fields: { at: { label: "Dates" } }, range: "at",
            },
        }), ["fields"]);
        const asked: PlanEvent[] = [];
        row.px = 4000;
        const { container } = render(<ChakraProvider value={system}><Harness parts={{ slices: rail.chrome, affordances: ["fields"] }}
            heard={(event) => { asked.push(event); }} /></ChakraProvider>);
        await settle();
        const chips = [...container.querySelectorAll("[data-toolbar-item='record-slices'] [data-record-slice-field]")]
            .map((el) => `${el.getAttribute("data-record-slice-source")}.${el.getAttribute("data-record-slice-field")}`);
        expect(chips).toEqual(["rows.at"]);
        // The navigator's Next asks the canvas to step the twelve weeks their own length on: its pan, which moves the
        // canvas's own window (`controller/controller.test.ts`).
        const navigator = container.querySelector<HTMLElement>("[data-toolbar-item='time-navigation']")!;
        fireEvent.click(within(navigator).getByRole("button", { name: "Next 12 weeks" }));
        expect(asked).toEqual([{ t: "pan", buckets: 12 }]);
    });

    test("the overlaps chip shortens to its glyph and its count, its name the whole words; a click selects both events of the first pair (#1198, PB52)", () => {
        const pair = onePair();
        const selected: (readonly string[])[] = [];
        const parts: ChromeParts = { selectEvents: (keys) => { selected.push(keys); } };
        const chip = () => ui.container.querySelector<HTMLElement>("[data-plan-overlaps]")!;
        row.px = 110;
        const ui = render(<ChakraProvider value={system}><Harness parts={parts} overlaps={pair} /></ChakraProvider>);
        expect(stateOf(ui.container).get("overlaps")).toBe(0);
        expect(chip().getAttribute("data-plan-overlaps")).toBe("");
        expect(chip().textContent).toBe("1 overlap");
        resize(109);
        expect(stateOf(ui.container).get("overlaps")).toBe(1);
        expect(chip().getAttribute("data-plan-overlaps")).toBe("short");
        expect(chip().textContent).toBe("1");
        expect(chip().getAttribute("aria-label")).toBe("1 overlap — select the first pair");
        fireEvent.click(chip());
        expect(selected).toEqual([[scheduleEventKey(pair.pairs[0]!.first), scheduleEventKey(pair.pairs[0]!.second)]]);
    });

    test("the tools are one strip, Select and Connect, while a link kind is editable: a pick holds the tool; short of room they keep their icons, named by their names (#1541, U10)", () => {
        const picked: PlanToolsState[] = [];
        const parts: ChromeParts = { tools: { ...NO_LINKING, held: { tool: "select", link: "feed" }, links: [{ key: "feed", name: "Feed" }], pick: (next) => { picked.push(next); } } };
        row.px = 180;
        const ui = render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
        const strip = () => within(ui.container).getByRole("radiogroup", { name: "Tools" });
        const tool = (name: string) => within(strip()).getByRole("radio", { name });
        expect(stateOf(ui.container).get("tools")).toBe(0);
        expect(within(strip()).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["Select", "Connect"]);
        expect(tool("Select").getAttribute("aria-checked")).toBe("true");
        expect(tool("Connect").getAttribute("title")).toBe("Connect — drag from one event to another to draw a feed");
        // One link kind: Connect draws it, and no menu asks which.
        expect(ui.container.querySelector('[data-toolbar-item="tools-link"]')).toBeNull();
        fireEvent.click(tool("Connect"));
        expect(picked).toEqual([{ tool: "connect", link: "feed" }]);
        resize(179);
        expect(stateOf(ui.container).get("tools")).toBe(1);
        expect(tool("Connect").textContent).toBe("");
    });

    test("while several link kinds are editable, a menu beside the tools picks the kind Connect draws, and holds Connect (#1541, U10)", async () => {
        const picked: PlanToolsState[] = [];
        const parts: ChromeParts = {
            tools: {
                ...NO_LINKING,
                held: { tool: "select", link: "feed" },
                links: [{ key: "feed", name: "Feed" }, { key: "runoff", name: "Runoff" }],
                pick: (next) => { picked.push(next); },
            },
        };
        row.px = 4000;
        render(<ChakraProvider value={system}><Harness parts={parts} /></ChakraProvider>);
        const menu = screen.getByRole("button", { name: /Connect draws/ });
        expect(menu.textContent).toContain("Feed");
        await userEvent.setup().click(menu);
        await userEvent.setup().click(await screen.findByRole("menuitem", { name: "Runoff" }));
        expect(picked).toEqual([{ tool: "connect", link: "runoff" }]);
    });

    test("with no editable link kind the toolbar has no tools: the canvas's gestures are Select's", () => {
        row.px = 4000;
        const { container } = render(<ChakraProvider value={system}><Harness parts={{ tools: undefined }} /></ChakraProvider>);
        expect(container.querySelector('[data-toolbar-item="tools"]')).toBeNull();
    });

    test("a canvas with no slice, no group to fold, no overlaps and no editing has no items", () => {
        row.px = 4000;
        const { container } = render(<ChakraProvider value={system}><Harness parts={{}} /></ChakraProvider>);
        expect(container.querySelector("[data-toolbar-item]")).toBeNull();
    });
});

describe("Esc clears the Plan selection from the toolbar too (#1817)", () => {
    test("pressing Esc from a toolbar button — after a period press or on Collapse all — clears what is selected; with nothing selected, Esc propagates", async () => {
        const { container } = await h.mount(planEvents.planPrintWorks);
        await settle();
        const inspectorState = () => slot(container, "end")!.querySelector("[data-plan-inspector]")?.getAttribute("data-plan-inspector");
        // Click a job bar to select it.
        const run = slot(container, "main")!.querySelector<HTMLElement>("[data-run]")!;
        await act(async () => { fireEvent.click(run); });
        await settle();
        expect(inspectorState()).toBe("event");
        // Press a period radio button on the toolbar so focus rests on the toolbar.
        await zoomTo(container, "week");
        const activePeriod = slot(container, "toolbar")!.querySelector<HTMLElement>("[data-plan-seg='resolution'] [aria-checked='true']")!;
        activePeriod.focus();
        expect(document.activeElement).toBe(activePeriod);
        expect(inspectorState()).toBe("event");
        // Esc from the period button clears the selection.
        await act(async () => { fireEvent.keyDown(activePeriod, { key: "Escape" }); });
        await settle();
        expect(inspectorState()).toBe("none");
        expect(slot(container, "main")!.querySelector("[data-plan-row][data-selected]")).toBeNull();
        // With nothing selected, Esc propagates unprevented.
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        activePeriod.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
    });

    test("an open toolbar popover or a focused input keeps its Esc first without clearing the selection", async () => {
        const { container } = await h.mount(planEvents.planPrintWorks);
        await settle();
        const inspectorState = () => slot(container, "end")!.querySelector("[data-plan-inspector]")?.getAttribute("data-plan-inspector");
        const run = slot(container, "main")!.querySelector<HTMLElement>("[data-run]")!;
        await act(async () => { fireEvent.click(run); });
        await settle();
        expect(inspectorState()).toBe("event");
        // Open the date navigator popover: Esc while the popover is open must not clear the selection.
        const trigger = slot(container, "toolbar")!.querySelector<HTMLElement>("[data-time-trigger]")!;
        await act(async () => {
            fireEvent.mouseDown(trigger, { button: 0 });
            fireEvent.click(trigger);
        });
        await settle();
        expect(document.querySelector('[data-time-picker="plan"]')).not.toBeNull();
        await act(async () => { fireEvent.keyDown(trigger, { key: "Escape" }); });
        await settle();
        expect(inspectorState()).toBe("event");
        // Close the popover via its trigger, then verify Esc inside an inspector/library input leaves selection intact.
        await act(async () => { fireEvent.click(trigger); });
        await settle();
        const input = slot(container, "start")!.querySelector<HTMLInputElement>("input") ?? slot(container, "end")!.querySelector<HTMLInputElement>("input");
        if (input !== null) {
            input.focus();
            await act(async () => { fireEvent.keyDown(input, { key: "Escape" }); });
            await settle();
            expect(inspectorState()).toBe("event");
        }
        // Now with focus on a toolbar button and no popover open, Esc clears the selection: the level stepper's, the
        // print works' presses nesting under its halls.
        const fold = slot(container, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-level='in']")!;
        fold.focus();
        await act(async () => { fireEvent.keyDown(fold, { key: "Escape" }); });
        await settle();
        expect(inspectorState()).toBe("none");
    });
});

describe("Expand all shows only when everything is folded (#1817, agreed 29 Nov 2026)", () => {
    test("the print works' presses nest under its halls, so its stepper stands for the toggle: folding one press leaves every level open; its first level folds everything; opening one group opens a level; folding it back folds everything again", async () => {
        const { container } = await h.mount(planEvents.planPrintWorks);
        await settle();
        expect(slot(container, "toolbar")!.querySelector("[data-plan-fold-all]")).toBeNull();
        /** Whether Fold a level and Open a level are off: nothing left to fold, or to open. */
        const ends = () => (["in", "out"] as const).map((way) =>
            slot(container, "toolbar")!.querySelector(`[data-plan-fold-level="${way}"]`)!.getAttribute("aria-disabled") === "true");
        await pickLevel(container, "last");
        expect(ends()).toEqual([false, true]);
        // Fold one press (Press A1): other presses and halls stay open, so every level is open still.
        const a1Caret = slot(container, "main")!.querySelector<HTMLElement>(`${rowAt(entry("presses", "1-presses-a", "a1"))} [data-plan-caret]`)!;
        await act(async () => { fireEvent.click(a1Caret); });
        await settle();
        expect(ends()).toEqual([false, true]);
        // The first level folds everything: nothing is left to fold.
        await pickLevel(container, "first");
        expect(ends()).toEqual([true, false]);
        // Opening one group opens a level.
        const firstGroup = slot(container, "main")!.querySelector<HTMLElement>("[data-plan-group]")!;
        await act(async () => { fireEvent.click(firstGroup); });
        await settle();
        expect(ends()).toEqual([false, false]);
        // Folding that group back by hand makes everything folded again.
        await act(async () => { fireEvent.click(firstGroup); });
        await settle();
        expect(ends()).toEqual([true, false]);
    });
});

describe("Collapse all and Expand all keep the viewer's place (#1817)", () => {
    const groupPx = PLAN_GEOMETRY.default.group;
    const rowPx = PLAN_GEOMETRY.default.row;
    const expandedHallPx = groupPx + ANCHOR_PRESSES * rowPx;
    const hall22Index = 22 - ANCHOR_HALL_START; // Hall 22 is the 13th hall (index 12)
    const hall22Key = rowKeyOf(entry("halls", "H22"));
    const hall22CollapsedY = hall22Index * groupPx;
    const hall22ExpandedY = hall22Index * expandedHallPx;
    const hallSeries = () => [Plan.series.group(AnchorHall, {
        key: "halls", title: "Halls", label: (hall) => hall.name,
        children: Plan.children("presses", [Plan.series.resources(AnchorPress, { key: "presses", title: "Presses", label: (press) => press.name })]),
    })];
    const anchorAxis = () => Plan.axis({ window: { min: W27, max: W39 }, resolution: "week" });

    const pagedFoldPlan = (key: string, boundedHeight?: string) => ({
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const slice = $.let(Slice.bindRecords(key, {
                rows: {
                    source: Data.bindPaged(foldAnchorHalls, { indexes: ["fold_anchor_halls_by_name"] }),
                    fields: { name: { label: "Hall" } },
                },
            }));
            return Plan({
                axis: anchorAxis(),
                slice: { slice },
                paging: { entries: 1 },
                ...(boundedHeight !== undefined ? { style: { height: boundedHeight } } : {}),
                series: hallSeries(),
            });
        }))),
    });

    const inlineFoldPlan = (presses: number) => {
        const inlineData = makeAnchorHalls(ANCHOR_HALLS, presses);
        return {
            fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const data = $.const(inlineData, AnchorHalls);
                return Plan({
                    axis: anchorAxis(),
                    data,
                    series: hallSeries(),
                });
            }))),
        };
    };

    test("unbounded paged grouped Plan: Collapse all from inside Hall 22 keeps Hall 22 first in view, and Expand all keeps Hall 22 first in view", async () => {
        const restore = emulateWindowScroll();
        try {
            const { container } = await h.mount(pagedFoldPlan("plan.toolbar.anchor.paged"), { storageKey: "plan-anchor-paged" });
            await waitFor(() => expect(container.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0));
            await scrollStopped();
            await settle();

            // Scroll into the middle of Hall 22's presses (press 4 of Hall 22).
            const insideHall22 = hall22ExpandedY + groupPx + 4 * rowPx;
            act(() => { window.scrollTo({ top: insideHall22 }); });
            await scrollStopped();
            await settle();
            await waitFor(() => expect(container.querySelector(rowAt(entry("presses", "H22", "P22-04")))).not.toBeNull());

            const fold = () => slot(container, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-all]")!;
            expect(fold().getAttribute("aria-label")).toBe("Collapse all");

            // Collapse all: Hall 22 must stay the first hall in view (at Hall 22's collapsed top, not Halls 24+).
            await act(async () => { fireEvent.click(fold()); });
            await scrollStopped();
            await settle();
            expect(fold().getAttribute("aria-label")).toBe("Expand all");
            expect(container.querySelector(`[data-plan-group=${JSON.stringify(hall22Key)}]`)).not.toBeNull();
            expect(window.scrollY).toBe(hall22CollapsedY);

            // Expand all: Hall 22 must remain the first hall in view (not jump back to Hall 10).
            await act(async () => { fireEvent.click(fold()); });
            await scrollStopped();
            await settle();
            expect(fold().getAttribute("aria-label")).toBe("Collapse all");
            await waitFor(() => expect(container.querySelector(`[data-plan-group=${JSON.stringify(hall22Key)}]`)).not.toBeNull());
            expect(container.querySelector(rowAt(entry("presses", "H22", "P22-00")))).not.toBeNull();
            expect(window.scrollY).toBe(hall22ExpandedY);

            // Collapse all, scroll to Hall 30 while folded, then Expand all: Hall 30 becomes the anchor.
            const hall30Index = 30 - ANCHOR_HALL_START;
            const hall30Key = rowKeyOf(entry("halls", "H30"));
            await act(async () => { fireEvent.click(fold()); });
            await scrollStopped();
            await settle();
            act(() => { window.scrollTo({ top: hall30Index * groupPx }); });
            await scrollStopped();
            await settle();
            await waitFor(() => expect(container.querySelector(`[data-plan-group=${JSON.stringify(hall30Key)}]`)).not.toBeNull());

            await act(async () => { fireEvent.click(fold()); });
            await scrollStopped();
            await settle();
            await waitFor(() => expect(container.querySelector(`[data-plan-group=${JSON.stringify(hall30Key)}]`)).not.toBeNull());
            expect(container.querySelector(rowAt(entry("presses", "H30", "P30-00")))).not.toBeNull();
            expect(window.scrollY).toBe(hall30Index * expandedHallPx);
        } finally {
            restore();
        }
    });

    test("bounded paged grouped Plan: Collapse all and Expand all keep Hall 22 at the top of the frame", async () => {
        const undoFrame = boundFrame(400);
        const undoScroll = frameScrolls();
        try {
            const { container } = await h.mount(pagedFoldPlan("plan.toolbar.anchor.bounded", "400px"), { storageKey: "plan-anchor-bounded" });
            await waitFor(() => expect(container.querySelectorAll("[data-plan-group]").length).toBeGreaterThan(0));
            await scrollStopped();
            await settle();

            const scroller = () => container.querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
            const insideHall22 = hall22ExpandedY + groupPx + 4 * rowPx;
            act(() => { scroller().scrollTo({ top: insideHall22 }); });
            await scrollStopped();
            await settle();
            await waitFor(() => expect(container.querySelector(rowAt(entry("presses", "H22", "P22-04")))).not.toBeNull());

            const fold = () => slot(container, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-all]")!;
            await act(async () => { fireEvent.click(fold()); });
            await scrollStopped();
            await settle();
            expect(fold().getAttribute("aria-label")).toBe("Expand all");
            expect(container.querySelector(`[data-plan-group=${JSON.stringify(hall22Key)}]`)).not.toBeNull();
            expect(scroller().scrollTop).toBe(hall22CollapsedY);

            await act(async () => { fireEvent.click(fold()); });
            await scrollStopped();
            await settle();
            expect(fold().getAttribute("aria-label")).toBe("Collapse all");
            await waitFor(() => expect(container.querySelector(`[data-plan-group=${JSON.stringify(hall22Key)}]`)).not.toBeNull());
            expect(container.querySelector(rowAt(entry("presses", "H22", "P22-00")))).not.toBeNull();
            expect(scroller().scrollTop).toBe(hall22ExpandedY);
        } finally {
            undoScroll();
            undoFrame();
        }
    });

    test("unbounded inline grouped Plans (crossing 400 rows and below 400 rows): Collapse all and Expand all keep Hall 22 first in view", async () => {
        for (const [label, presses] of [["at scale (585 rows)", ANCHOR_PRESSES], ["below scale (315 rows)", 6]] as const) {
            const restore = emulateWindowScroll();
            try {
                const { container, unmount } = await h.mount(inlineFoldPlan(presses), { storageKey: `plan-anchor-inline-${presses}` });
                await settle();
                const hallPx = groupPx + presses * rowPx;
                const expandedY = hall22Index * hallPx;
                act(() => { window.scrollTo({ top: expandedY + groupPx + 2 * rowPx }); });
                await scrollStopped();
                await settle();

                const fold = () => slot(container, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-all]")!;
                await act(async () => { fireEvent.click(fold()); });
                await scrollStopped();
                await settle();
                expect(window.scrollY, `${label}: after Collapse all`).toBe(hall22CollapsedY);

                await act(async () => { fireEvent.click(fold()); });
                await scrollStopped();
                await settle();
                expect(window.scrollY, `${label}: after Expand all`).toBe(expandedY);
                unmount();
            } finally {
                restore();
            }
        }
    });
});
