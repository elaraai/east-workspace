/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Plan follows its rail (#1344) over the print works' records: one
 * `Slice.bindRecords`, a source per event kind it narrows — the jobs and the
 * shifts, each through its interval index — per templates record, and the
 * customers an author's tab names. The works' rows — each group a strip, its
 * presses and crews beneath it, the resources the event kinds land on (#1541)
 * — are read whole, and no source narrows them: the bulk edit's Chooser offers
 * every press the canvas holds. The window is every event
 * source's range: the toolbar's navigation writes them all, a range written to
 * the leading one is written to the others, and a period pressed writes its
 * preset to each.
 * Each source narrows every place its records appear: the jobs' choices their
 * events and their backlog, the Backlog tab counting `N of M` and its Clear
 * filters keeping the window; a templates record's the Events
 * tab; the customers' the tab that names them — each tab counting what it
 * shows and saying so, with Clear filters, when the rail leaves it none. A Save
 * that moves a job out of its kind's narrowing says so in the footer, and the
 * jobs are never read whole. A source's methods share one descriptor (#1352),
 * and a window read through the interval indexes asks each kind's key searches
 * in one request (#1351), each landing re-rendering the readers alone, never
 * the frame. That no function holds the
 * whole slice is e3-ui's one guard over every builder's examples (#1356). A
 * filter change builds nothing again: the Plan's body runs no more, and no
 * payload is decoded (#1354). The Backlog never blinks (#1398, ruled 25 Oct
 * 2026): a narrowing keeps its cards and its count as one, retained while
 * either is read again, and swaps them whole once both have landed. Drafts
 * whose rows the window leaves out ask e3 nothing, however many more of them
 * there are than the windows the paging runtime keeps (#1409, R24; #1599): a
 * draft of an event the window does not hold is told from a new event's by the
 * row its session began from.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
    DateTimeType, East, Expr, IRType, OptionType, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, isRef, none, printFor, some, variant,
    type StructType, type ValueTypeOf,
} from "@elaraai/east";
import { EAST_IR_SYMBOL } from "@elaraai/east/internal";
import { RecordSliceBindType, RecordSliceStateType, Slice, type RecordSliceChoiceType } from "@elaraai/east-ui/internal";
import { editingMessages, getRegisteredPlatformImplementations } from "@elaraai/east-ui-components";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-events";
import { rowKeyOf, type PlanRowId } from "../model.js";
import { act, el, entry, planHarness, programOf, rowAt, settle, slot, tabs } from "./harness.test-utils.js";
import { setPlanFrameRenderProbe } from "./index.js";
import { countBuilds } from "../../shared/builds.test-utils.js";
import type { E3Request } from "../../e3-web.test-utils.js";
import { MAX_RETAINED_WINDOWS } from "../../platform/paged-runtime.js";

const h = planHarness();
// A select scrolls its open listbox to the chosen option; jsdom does not scroll.
Element.prototype.scrollTo ??= function scrollTo() { /* jsdom lays nothing out */ };

/** The rail's key: the example's, each source's state kept under `${KEY}.${source}`. */
const KEY = "ex.planPrintWorks";
/** Where a decoded or compiled East function keeps its captured values: the runtime's registered symbol. */
const CAPTURES = Symbol.for("east.captures");
const compareString = compareFor(StringType);
const text = printFor(StringType);
const time = printFor(DateTimeType);
const maybeTime = printFor(OptionType(DateTimeType));
const stockOf = printFor(ex.PrintJob.fields.stock);
const decodeState = decodeBeast2For(RecordSliceStateType);
const encodeState = encodeBeast2For(RecordSliceStateType);

type Job = ValueTypeOf<typeof ex.PrintJob>;
/** A source's state, as the store keeps it. */
type State = ValueTypeOf<typeof RecordSliceStateType>;
/** A source's narrowing: each field's choice, as the rail writes it. */
type Where = State["where"];
/** One field's choice. */
type Choice = ValueTypeOf<RecordSliceChoiceType>;

/** The print works' four weeks, and the days a test moves its window to. */
const FIRST = new Date("2026-10-05T00:00:00Z");
const LAST = new Date("2026-11-02T00:00:00Z");
const day = (date: string) => new Date(`2026-${date}T00:00:00Z`);

// ── The rail, as the store keeps it ──────────────────────────────────────────

/** A source's state, as the store keeps it. */
const state = (source: string): State => decodeState(getStore().read(`${KEY}.${source}`)!);
/** A source's narrowing. */
const narrowing = (source: string): Where => state(source).where;
/** A narrowing of the choices given, in field order. */
const where = (...choices: readonly (readonly [string, Choice])[]): Where => new SortedMap(choices.map(([field, choice]) => [field, choice] as const), compareString);
/** A choice of a field's values, each as East prints it. */
const values = (...chosen: readonly string[]): Choice => variant("values", [...chosen]);
/** A source's window: its half-open range on its start field, as the rail writes it — an optional field's ends as Options. */
const range = (from: Date, to: Date, optional: boolean): Choice => variant("range", optional
    ? { from: maybeTime(some(from)), to: maybeTime(some(to)) }
    : { from: time(from), to: time(to) });

/** A source's narrowing written whole, as the rail writes it; then the reads and the renders settle. */
async function narrow(source: string, next: Where) {
    await act(async () => { getStore().write(`${KEY}.${source}`, encodeState({ ...state(source), preset: none, where: next })); });
    await settle();
}

// ── The frame's regions, the canvas's rows and the library's tabs ────────────

/** Clicks a control, as a pointer does, and lets what it starts settle. */
async function press(node: Element | null | undefined) {
    expect(node).toBeTruthy();
    await act(async () => {
        fireEvent.mouseDown(node!, { button: 0 });
        fireEvent.click(node!);
    });
    await settle();
}

/** Clicks an event's element, Shift adding it to the selection. */
async function pick(node: Element | null | undefined, add = false) {
    expect(node).toBeTruthy();
    await act(async () => { fireEvent.click(node!, { shiftKey: add }); });
    await settle();
}

const toolbar = (c: HTMLElement) => within(slot(c, "toolbar")!);
/** Each hall's group of presses and of crews, by the hall's name: the works' groups, by their keys (#1541). */
const PRESSES = { "Hall A": "1-presses-a", "Hall B": "2-presses-b" } as const;
const CREWS = { "Hall A": "3-crews-a", "Hall B": "4-crews-b" } as const;
type Hall = keyof typeof PRESSES;
/** A press's own row, which its jobs' bars land on, by its hall and its key. */
const pressRow = (hall: Hall, key: string) => entry("presses", PRESSES[hall], key);
/** A crew's own row, which its shifts' chips land on, by its hall and its key. */
const crewRow = (hall: Hall, key: string) => entry("crews", CREWS[hall], key);
/** A job's bar on a press's row. */
const bar = (c: HTMLElement, key: string, hall: Hall, press: string) => c.querySelector<HTMLElement>(`${rowAt(pressRow(hall, press))} ${el("data-run", "job", key)}`);
/** A shift's chip on a crew's row. */
const chip = (c: HTMLElement, key: string, hall: Hall, crew: string) => c.querySelector<HTMLElement>(`${rowAt(crewRow(hall, crew))} ${el("data-chip", "shift", key)}`);
/** Whether the canvas draws a row. */
const draws = (c: HTMLElement, id: PlanRowId) => slot(c, "main")!.querySelector(rowAt(id)) !== null;
/** Pans the canvas a day on, as `]` does: the window's next day, where the date navigator's Next steps its whole length. */
async function panOn(c: HTMLElement) {
    await act(async () => { fireEvent.keyDown(c.querySelector(rowAt(pressRow("Hall A", "a1")))!, { key: "]" }); });
    await settle();
}
/** Whether the canvas draws a group's strip, by the group's key. */
const drawsStrip = (c: HTMLElement, group: string) =>
    slot(c, "main")!.querySelector(`[data-plan-group=${JSON.stringify(rowKeyOf(entry("groups", group)))}]`) !== null;

/** The library pane. */
const pane = (c: HTMLElement) => slot(c, "start")!;
/** Opens a library tab, by its name. */
async function openTab(c: HTMLElement, name: string) {
    const tab = [...pane(c).querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith(`${name} `));
    if (tab === undefined) throw new Error(`no library tab ${name}`);
    fireEvent.click(tab);
    await settle();
}
/** The open tab's panel. */
const panel = (c: HTMLElement) => pane(c).querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
/** A card's body: its name and the line under it — the card's block that is not its icon tile. */
const bodyOf = (card: HTMLElement) => [...card.children].find((part) => part.tagName === "DIV" && part.querySelector(":scope > svg") === null)!;
/** The open tab's cards' names, in order. */
const cardNames = (c: HTMLElement) => [...panel(c).querySelectorAll<HTMLElement>("[data-library-item]")].map((card) => bodyOf(card).children[0]!.textContent);
/** The open tab's narrowed empty state, when the rail left it none of what a source narrows: its title and the line under it. */
const narrowedOut = (c: HTMLElement) => {
    const said = panel(c).querySelector<HTMLElement>("[data-library-empty][data-narrowed]");
    if (said === null) return null;
    const title = within(said).getByRole("heading");
    return [title.textContent, title.nextElementSibling?.textContent ?? null];
};
/** Presses the open tab's narrowed empty state's Clear filters. */
const clearFilters = (c: HTMLElement) => press(within(panel(c).querySelector<HTMLElement>("[data-library-empty][data-narrowed]")!).getByRole("button", { name: "Clear filters" }));

/** Opens a form's select, reads what it offers, and closes it again. */
async function offered(field: HTMLElement) {
    const trigger = field.querySelector<HTMLElement>("[data-scope=select][data-part=trigger]")!;
    await press(trigger);
    const choices = within(screen.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent ?? "");
    await press(trigger);
    return choices;
}
/** Picks a form's choice by its words: a radio of a radio group (up to four cases, #1473), else its select's option. */
async function choose(field: HTMLElement, label: string) {
    const item = [...field.querySelectorAll<HTMLElement>("[data-field-choice=radio] [data-scope=radio-group][data-part=item]")].find((i) => i.textContent === label);
    if (item !== undefined) {
        await press(item.querySelector("input"));
        return;
    }
    await press(field.querySelector<HTMLElement>("[data-scope=select][data-part=trigger]"));
    await press(within(screen.getByRole("listbox")).getAllByRole("option").find((option) => option.textContent === label));
}

/** The jobs as e3 holds them now, read as another planner would: no request of the Plan's. */
const storedJobs = async () => (await h.read(ex.planPrintJobs)) as ReadonlyMap<string, Job>;
/**
 * A job on the last Sunday of November: the dates the works knows of run on to it, so the toolbar's step and a pan go
 * on past the four weeks the canvas opens on — each stops where the dates do (#1740). On board, so the dates still run
 * on to it where a test narrows the jobs to that stock: the dates a Plan knows are those of the jobs its rail shows.
 */
const LATE_JOB = ["J-9001", {
    title: "Year planner", start: some(new Date("2026-11-29T06:00:00Z")), end: some(new Date("2026-11-29T10:00:00Z")), press: some("a1"),
    state: variant("confirmed", null), sheets: 32000.0, customer: "Alder & Finch", stock: variant("board", null), due: none,
}] as const satisfies readonly [string, Job];
/** Another planner adds {@link LATE_JOB}, before the Plan mounts. */
async function jobLateInNovember() {
    await h.commit(ex.planPrintJobs, new Map([...(ex.planPrintJobs.default as ReadonlyMap<string, Job>), LATE_JOB]));
}
/** The jobs' record as e3 names it: what a whole read of it is counted by. */
const JOBS = `records.${ex.planPrintJobs.name}`;

// ============================================================================
// One window (#1344)
// ============================================================================

describe("the Plan's one window (#1344)", () => {
    test("every event source's range holds the window: the toolbar's navigation writes both, a range written to the leading one is followed, and a period pressed writes its preset to each — no range is a chip of the rail", async () => {
        await jobLateInNovember();
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        // The axis's four weeks, in the jobs' optional start and the shifts' start alike.
        expect(narrowing("job").get("start")).toEqual(range(FIRST, LAST, true));
        expect(narrowing("shift").get("start")).toEqual(range(FIRST, LAST, false));
        // Its own length on: both move, to the twenty-eight days after.
        await press(toolbar(container).getByRole("button", { name: "Next 28 days" }));
        expect(narrowing("job").get("start")).toEqual(range(day("11-02"), day("11-30"), true));
        expect(narrowing("shift").get("start")).toEqual(range(day("11-02"), day("11-30"), false));
        // The range editor writes the leading source's range — here, as the rail writes it; the shifts follow, and
        // the canvas draws those days: the magazine run on the 12th and Crew 1's late shift on the 13th, and neither
        // the first week's jobs nor its shifts.
        await narrow("job", where(["start", range(day("10-12"), day("10-19"), true)]));
        expect(narrowing("shift").get("start")).toEqual(range(day("10-12"), day("10-19"), false));
        expect(bar(container, "J-1014", "Hall B", "b1")).not.toBeNull();
        expect(chip(container, "SH-03", "Hall A", "c1")).not.toBeNull();
        expect(bar(container, "J-1001", "Hall A", "a1")).toBeNull();
        expect(chip(container, "SH-01", "Hall A", "c1")).toBeNull();
        // The window is the navigation's: no source's range is a chip; the date picker's Range panel edits the leading source's.
        expect(slot(container, "toolbar")!.querySelector('[data-record-slice-field="start"]')).toBeNull();
        await press(toolbar(container).getByRole("button", { name: "Choose plan dates" }));
        await press(within(screen.getByRole("dialog")).getByRole("radio", { name: "Range" }));
        expect(screen.getByRole("dialog").querySelector('[data-record-slice-editor="start"][data-record-slice-source="job"]')).not.toBeNull();
        await act(async () => { fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); });
        await settle();
        // A period pressed is its preset (#1740), written to each source holding the window: whole weeks, inside the
        // dates the works knows of (ruled 29 Nov 2026) — from the 5th, where the window the app gave starts, to the end
        // of the week the last job is in, fewer than fill the plot at the preset width: all of them. Nothing of the
        // period is written: the columns take it from the range.
        await press(toolbar(container).getByText("WEEK"));
        expect(narrowing("job").get("start")).toEqual(range(FIRST, day("11-30"), true));
        expect(narrowing("shift").get("start")).toEqual(range(FIRST, day("11-30"), false));
        expect([state("job").resolution, state("shift").resolution]).toEqual([none, none]);
    });
});

// ============================================================================
// Each source narrows every place its records appear (#1344)
// ============================================================================

describe("each source narrows every place its records appear (#1344)", () => {
    test("the jobs' source narrows their events alone: a stock chosen leaves the other stocks' jobs out, and every shift in", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        const start = narrowing("job").get("start")!;
        await narrow("job", where(["start", start], ["stock", values(stockOf(variant("board", null)))]));
        // The menu cards and the box sleeves are on board; the spring catalogue is coated.
        expect(bar(container, "J-1005", "Hall A", "a1")).not.toBeNull();
        expect(bar(container, "J-1022", "Hall B", "b3")).not.toBeNull();
        expect(bar(container, "J-1001", "Hall A", "a1")).toBeNull();
        // The shifts' source narrows nothing: Crew 1's first shift stays.
        expect(chip(container, "SH-01", "Hall A", "c1")).not.toBeNull();
        // The window stands beside the choice.
        expect(narrowing("job").get("start")).toEqual(start);
    });

    test("the works' rows are read whole, and no source narrows them: a stock chosen leaves every press and crew and each hall's strips, and the bulk edit's Chooser offers every press the canvas holds (#1541)", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        await pick(bar(container, "J-1005", "Hall A", "a1"));
        await pick(bar(container, "J-1022", "Hall B", "b3"), true);
        // The jobs on board stock chosen — the menu cards and the box sleeves are: their presses, and every other, stay.
        const start = narrowing("job").get("start")!;
        await narrow("job", where(["start", start], ["stock", values(stockOf(variant("board", null)))]));
        expect([pressRow("Hall A", "a2"), pressRow("Hall B", "b1"), crewRow("Hall B", "c3")].every((id) => draws(container, id))).toBe(true);
        expect(["1-presses-a", "2-presses-b", "3-crews-a", "4-crews-b"].every((group) => drawsStrip(container, group))).toBe(true);
        // The two jobs selected land on the presses: the Chooser offers each press the canvas holds, by its row's name,
        // after Unassigned, which takes the jobs off every press.
        const resource = slot(container, "end")!.querySelector<HTMLElement>('[data-inspector-bulk] [data-field="resource"]')!;
        expect(await offered(resource)).toEqual(["Unassigned", "Press A1", "Press A2", "Press A3", "Press B1", "Press B2", "Press B3"]);
    });

    test("the customers' tab follows their source, its count `6 of 16`; one the rail empties says so, and its Clear filters clears that source alone", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        expect(tabs(pane(container))).toEqual(["Events 12", "Backlog 8", "Series 16", "Customers 16"]);
        await narrow("customers", where(["district", values(text("Old Town"))]));
        expect(tabs(pane(container))).toEqual(["Events 12", "Backlog 8", "Series 16", "Customers 6 of 16"]);
        await openTab(container, "Customers");
        expect(cardNames(container)).toEqual(["Alder & Finch", "Copperleaf Cafe", "Granite Hall", "Heathfield Theatre", "Larkspur Home", "Orchard Street Market"]);
        await narrow("customers", where(["district", values(text("Nowhere"))]));
        expect(tabs(pane(container))[3]).toBe("Customers 0 of 16");
        expect(narrowedOut(container)).toEqual(["No customers match the filters", "Change or clear the filters to see more customers."]);
        // The jobs keep their window.
        const window = narrowing("job").get("start");
        await clearFilters(container);
        expect(narrowing("customers").size).toBe(0);
        expect(narrowing("job").get("start")).toEqual(window);
        expect(tabs(pane(container))[3]).toBe("Customers 16");
    });

    test("a templates record's source narrows the Events tab: one it empties says so above the other kinds' templates, and its Clear filters clears it alone", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        await narrow("jobTemplates", where(["group", values(text("Nothing"))]));
        expect(tabs(pane(container))[0]).toBe("Events 8 of 12");
        await openTab(container, "Events");
        expect(narrowedOut(container)).toEqual(["No templates match the filters", "Change or clear the filters to see more templates."]);
        expect(cardNames(container)).toEqual(["Plate change", "Service", "Early shift", "Late shift", "Night shift", "Job plates", "Fold sections", "Morning delivery"]);
        await narrow("shiftTemplates", where(["group", values(text("Nothing"))]));
        expect(tabs(pane(container))[0]).toBe("Events 5 of 12");
        await clearFilters(container);
        // Both lists the rail emptied, cleared; the others never narrowed.
        expect([narrowing("jobTemplates").size, narrowing("shiftTemplates").size]).toEqual([0, 0]);
        expect(tabs(pane(container))[0]).toBe("Events 12");
    });

    test("the backlog is the jobs' own narrowing: it counts what their choices hide, and its Clear filters keeps the window", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        const start = narrowing("job").get("start")!;
        await narrow("job", where(["start", start], ["stock", values(stockOf(variant("board", null)))]));
        expect(tabs(pane(container))[1]).toBe("Backlog 1 of 8");
        await openTab(container, "Backlog");
        expect(cardNames(container)).toEqual(["Spare covers"]);
        // The spare covers scheduled, by another planner: no board job waits.
        const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, Job>);
        jobs.set("J-1029", { ...jobs.get("J-1029")!, start: some(new Date("2026-10-20T06:00:00Z")), end: some(new Date("2026-10-20T08:00:00Z")), press: some("a1") });
        await h.commit(ex.planPrintJobs, jobs);
        expect(tabs(pane(container))[1]).toBe("Backlog 0 of 7");
        expect(narrowedOut(container)).toEqual(["No backlog events match the filters", "Change or clear the filters to see more backlog events."]);
        expect(bar(container, "J-1029", "Hall A", "a1")).not.toBeNull();
        await clearFilters(container);
        expect([...narrowing("job").keys()]).toEqual(["start"]);
        expect(narrowing("job").get("start")).toEqual(start);
        expect(tabs(pane(container))[1]).toBe("Backlog 7");
    });

    test("a Save that moves a job out of its kind's narrowing says so in the footer, and the jobs are never read whole", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        const start = narrowing("job").get("start")!;
        await narrow("job", where(["start", start], ["stock", values(stockOf(variant("coated", null)))]));
        // The magazine run, coated, printed on uncoated stock instead — not the holiday catalogue, whose stored sheets are
        // over a press run's most, so a change to it waits on them.
        await pick(bar(container, "J-1014", "Hall B", "b1"));
        await choose(slot(container, "end")!.querySelector<HTMLElement>("[data-inspector-fields='form'] [data-field='stock']")!, "Uncoated");
        await press(toolbar(container).getByRole("button", { name: editingMessages.apply() }));
        await waitFor(() => expect(slot(container, "footer")!.querySelector("[data-record-save-notice]")?.textContent).toBe("1 print job event left this view"));
        expect((await storedJobs()).get("J-1014")!.stock).toEqual(variant("uncoated", null));
        expect(bar(container, "J-1014", "Hall B", "b1")).toBeNull();
        expect(h.requests("read", JOBS)).toEqual([]);
    });
});

// ============================================================================
// A source's methods share one descriptor (#1352)
// ============================================================================

describe("a source's methods share one descriptor (#1352)", () => {
    test("a source's methods share one descriptor: a payload writes it once, and a decode makes the one every method reads (#1352)", () => {
        const make = East.function([], undefined, () => Slice.bindRecords(`${KEY}.descriptor`, {
            job: { source: Data.bindPaged(ex.planPrintJobs, { indexes: ["plan_print_jobs_by_stock_time"] }), fields: { stock: { label: "Stock" } } },
        }));
        const Slices = Expr.type(make).output;
        const platform = getRegisteredPlatformImplementations();
        const made = East.compile(make, platform)();
        const decoded = decodeBeast2For(Slices, { platform })(encodeBeast2For(Slices)(made)) as typeof made;
        type Part = typeof made.sources.job;
        /** Every method of a source, its narrowed data's among them. */
        const methods = (part: Part): unknown[] => [
            ...Object.entries(RecordSliceBindType.fields).filter(([, type]) => type.type === "Function").map(([name]) => (part as Record<string, unknown>)[name]),
            part.pageWhere, part.data.page, part.data.total, part.data.revision, part.data.refresh, part.data.query,
            ...(part.data.seek.type === "some" ? [part.data.seek.value] : []),
        ];
        /** What a function captures, by name. */
        const capturesOf = (fn: unknown) => (fn as Record<symbol, Record<string, variant<"value" | "boxed", unknown>>>)[CAPTURES]!;
        /** The descriptors a source's methods capture. */
        const descriptors = (part: Part) => new Set(methods(part).flatMap((fn) => Object.values(capturesOf(fn)).map((held) => held.value).filter(isRef)));
        expect(methods(decoded.sources.job).length).toBeGreaterThan(20);
        expect(descriptors(made.sources.job).size).toBe(1);
        expect(descriptors(decoded.sources.job).size, "one descriptor, decoded once, read by every method").toBe(1);
        // Written once: the source is its descriptor and its methods' bodies, under four descriptors' worth of bytes, where a
        // descriptor for each method was some twenty-five. The descriptor's type is the one its methods' IR declares.
        const first = methods(made.sources.job)[0];
        const ir = (first as Record<symbol, unknown>)[EAST_IR_SYMBOL] as ValueTypeOf<typeof IRType>;
        if (ir.type !== "Function") throw new Error("a source's method is a function");
        const held = ir.value.captures.find((variable) => isRef(capturesOf(first)[variable.value.name]!.value))!;
        const descriptorBytes = encodeBeast2For(held.value.type, { codec: "none" })(capturesOf(first)[held.value.name]!.value).length;
        const sourceBytes = encodeBeast2For((Slices.fields.sources as StructType).fields.job!, { codec: "none" })(made.sources.job).length;
        expect(sourceBytes).toBeLessThan(4 * descriptorBytes);
    });
});

// ============================================================================
// A window read through interval indexes re-renders its readers, never the frame (#1344)
// ============================================================================

describe("a window read through interval indexes re-renders its readers, never the frame (#1344)", () => {
    /** A kind's window: the start range and the carry-in ranges at each span — some fifty-five searches. */
    const isWindow = (count: number) => count > 50;
    /**
     * Each batch of key searches through the jobs' and the shifts' interval
     * indexes — what a window's searches are asked in (#1351) — held on its way
     * to e3 until it is let land: the jobs' windows' batches, which the frame
     * waits on, apart from the rest.
     */
    function holdIntervalSearches() {
        const intervals = new Set<string>(["plan_print_jobs_by_time", "plan_print_jobs_by_stock_time", "plan_print_shifts_by_time"]);
        const searching = (request: E3Request) => request.kind === "find" && request.method === "POST" && intervals.has(request.query.get("index") ?? "");
        // The jobs' windows first: a request is held by the first hold that matches it.
        const jobs = h.e3.hold((request) => searching(request) && request.query.get("index") === "plan_print_jobs_by_time" && isWindow(request.searches.length));
        const others = h.e3.hold(searching);
        /** Each batch asked so far: the index it searches, the lower bound of its first search's last field, and how many searches it asks. */
        const asked = () => h.requests().filter(searching).map((request) => {
            const first = request.searches[0];
            return [request.query.get("index"), first !== undefined && "from" in first ? first.from?.at(-1) : undefined, request.searches.length] as const;
        });
        /** Lets every held batch but the jobs' windows' land, one at a time. */
        const landAllButTheJobs = async () => { while (others.held > 0) { await act(async () => { others.releaseOne(); }); await settle(); } };
        return {
            get held() { return jobs.held + others.held; },
            asked,
            /** The batches of the window from a day: each kind's, by the index it searches, and how many searches it asks. */
            windowFrom: (start: Date) => asked().filter(([, from]) => from === maybeTime(some(start)) || from === time(start)).map(([index, , count]) => [index, count] as const),
            landAllButTheJobs,
            /** Lets every held batch land, the jobs' windows' last. */
            async landAll() {
                await landAllButTheJobs();
                while (jobs.held > 0) { await act(async () => { jobs.releaseOne(); }); await settle(); }
                await landAllButTheJobs();
            },
        };
    }

    test("a kind's window asks its key searches in one request (#1351), and what lands while another kind's window is in flight renders no frame, which renders once they all have — on the first window, and on the next with a job selected", async () => {
        await jobLateInNovember();
        const searches = holdIntervalSearches();
        let renders = 0;
        setPlanFrameRenderProbe(() => { renders += 1; });
        try {
            const { container } = await h.mount(ex.planPrintWorks);
            await settle();
            // The jobs' window and the shifts', each in one request, in flight with what else the kinds search.
            const first = searches.windowFrom(FIRST);
            expect(first.map(([index]) => index)).toEqual(["plan_print_jobs_by_time", "plan_print_shifts_by_time"]);
            expect(first.every(([, count]) => isWindow(count))).toBe(true);
            expect(searches.held).toBe(searches.asked().length);
            renders = 0;
            await searches.landAllButTheJobs();
            expect(renders).toBe(0);
            await searches.landAll();
            expect(renders).toBeGreaterThan(0);
            expect(bar(container, "J-1001", "Hall A", "a1")).not.toBeNull();
            // With a job selected, the next window's searches — a day on — render nothing until they have all landed either.
            await pick(bar(container, "J-1001", "Hall A", "a1"));
            await panOn(container);
            const next = searches.windowFrom(day("10-06"));
            expect(next.map(([index]) => index)).toEqual(["plan_print_jobs_by_time", "plan_print_shifts_by_time"]);
            expect(next.every(([, count]) => isWindow(count))).toBe(true);
            expect(searches.held).toBeGreaterThan(1);
            renders = 0;
            await searches.landAllButTheJobs();
            expect(renders).toBe(0);
            await searches.landAll();
            expect(renders).toBeGreaterThan(0);
            expect(bar(container, "J-1006", "Hall A", "a2")).not.toBeNull();
        } finally {
            setPlanFrameRenderProbe(undefined);
        }
    });
});

// ============================================================================
// A filter change rebuilds no builder (#1354)
// ============================================================================

describe("a filter change rebuilds no builder (#1354)", () => {
    test("a choice on the rail, and the window's navigation, build the Plan no more: the rows, the events, the tabs and their counts follow over the payload it mounted with", async () => {
        await jobLateInNovember();
        const builds = countBuilds("Plan", programOf(ex.planPrintWorks));
        try {
            const { container } = await h.mount(ex.planPrintWorks, { program: builds.program });
            await settle();
            const mounted = [builds.runs, builds.decodes];
            expect(Math.min(...mounted)).toBeGreaterThan(0);
            // A tab's source: its count follows. (A choice of the rows' own source builds nothing either: the halls'
            // presses, `plan-series-halls.dom.test.tsx`.)
            await narrow("customers", where(["district", values(text("Old Town"))]));
            expect(tabs(pane(container))[3]).toBe("Customers 6 of 16");
            // An event kind's source: the coated jobs go, and the backlog counts what the choice hides.
            const start = narrowing("job").get("start")!;
            await narrow("job", where(["start", start], ["stock", values(stockOf(variant("board", null)))]));
            expect(bar(container, "J-1005", "Hall A", "a1")).not.toBeNull();
            expect(bar(container, "J-1001", "Hall A", "a1")).toBeNull();
            expect(tabs(pane(container))[1]).toBe("Backlog 1 of 8");
            // The window, written into every event source's range: its own length on, to the board job late in November.
            await press(toolbar(container).getByRole("button", { name: "Next 28 days" }));
            expect(narrowing("shift").get("start")).toEqual(range(day("11-02"), day("11-30"), false));
            expect([builds.runs, builds.decodes], "no choice and no navigation runs the body again or decodes a payload").toEqual(mounted);
        } finally {
            builds.restore();
        }
    });
});

// ============================================================================
// The Backlog never blinks (#1398, ruled 25 Oct 2026)
// ============================================================================

/** The jobs' key searches through their indexes: what a narrowing's count, and its cards' and its window's reads, ask first. */
const searchesJobs = (request: E3Request) => request.kind === "find" && request.dataset === JOBS;
/** The jobs' pages and rows, by their indexes or their keys: what the cards and the window read once their searches land. */
const readsJobRows = (request: E3Request) => (request.kind === "page" || request.kind === "rows" || request.kind === "runs") && request.dataset === JOBS;
/**
 * The Backlog as it reads: its tab's name and count, its cards' names in order, and whether its pane is busy and its
 * cards retained (CL8) — `true true` while they stand in for a read, `- -` as read.
 */
function backlogShown(c: HTMLElement): string {
    const tab = [...pane(c).querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Backlog"))!;
    const body = pane(c).querySelector<HTMLElement>('[data-plan-library="backlog"]')!;
    const cards = [...body.querySelectorAll<HTMLElement>("[data-library-item]")].map((card) => bodyOf(card).children[0]!.textContent);
    return `${tab.textContent} · ${cards.join(", ")} · ${body.getAttribute("aria-busy") ?? "-"} ${body.getAttribute("aria-disabled") ?? "-"}`;
}
/** Every state the Backlog is drawn in from now until `stop`, as each change to the pane leaves it — none twice running. */
function watchBacklog(c: HTMLElement): { seen: string[]; stop: () => void } {
    const seen: string[] = [];
    const note = () => {
        const now = backlogShown(c);
        if (seen.at(-1) !== now) seen.push(now);
    };
    const observer = new MutationObserver(note);
    observer.observe(pane(c), { subtree: true, childList: true, characterData: true, attributes: true });
    note();
    return { seen, stop: () => observer.disconnect() };
}

/** Every state the Backlog's tab is drawn in from now until `stop`, anywhere on the page: what a mount draws from its first commit. */
function watchBacklogTab(): { seen: string[]; stop: () => void } {
    const seen: string[] = [];
    const note = () => {
        const now = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Backlog"))?.textContent;
        if (now !== undefined && seen.at(-1) !== now) seen.push(now);
    };
    const observer = new MutationObserver(note);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    return { seen, stop: () => { note(); observer.disconnect(); } };
}

describe("the Backlog never blinks (#1398, ruled 25 Oct 2026)", () => {
    test("a cold load with a narrowing restored draws the Backlog's tab counting \"…\" until what the narrowing hides is counted — never a bare \"Backlog\" — then `1 of 8` (#1424, CL13)", async () => {
        // A reload: the jobs' narrowing — the board stock — restored before the Plan mounts.
        getStore().write(`${KEY}.job`, encodeState({ where: where(["stock", values(stockOf(variant("board", null)))]), preset: none, resolution: none }));
        const states = watchBacklogTab();
        // What the narrowing hides is counted last: every unscheduled job's count — one search of the jobs' time index,
        // no stock chosen — held on its way to e3 until the cards and their count have landed.
        const whole = h.e3.hold((request) => request.kind === "find" && request.dataset === JOBS
            && request.query.get("index") === "plan_print_jobs_by_time" && request.searches.length === 1);
        try {
            const { container } = await h.mount(ex.planPrintWorks);
            await settle();
            expect(whole.held).toBeGreaterThan(0);
            await act(async () => { whole.release(); });
            await settle();
            expect(tabs(pane(container))[1]).toBe("Backlog 1 of 8");
        } finally {
            states.stop();
        }
        expect(states.seen).toEqual(["Backlog …", "Backlog 1 of 8"]);
    });

    test("a narrowing keeps the Backlog's cards and its count as one, retained while either is read again — its count landing before its cards — and swaps them whole once both have: never a count dropped, never a count over another read's cards", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        const start = narrowing("job").get("start")!;
        await narrow("job", where(["start", start], ["stock", values(stockOf(variant("board", null)))]));
        await openTab(container, "Backlog");
        const board = "Backlog 1 of 8 · Spare covers · - -";
        expect(backlogShown(container)).toBe(board);
        const states = watchBacklog(container);
        try {
            // The coated jobs chosen in the board's place, every read of the jobs held: their searches, then their rows.
            const searches = h.e3.hold(searchesJobs);
            const rows = h.e3.hold(readsJobRows);
            await narrow("job", where(["start", start], ["stock", values(stockOf(variant("coated", null)))]));
            expect(searches.held).toBeGreaterThan(0);
            const held = "Backlog 1 of 8 · Spare covers · true true";
            expect(backlogShown(container), "the count and the cards read again").toBe(held);
            // The searches land: what the choice hides is counted, while the cards' rows are still on their way.
            await act(async () => { searches.release(); });
            await settle();
            expect(rows.held).toBeGreaterThan(0);
            expect(backlogShown(container), "the count landed, the cards not").toBe(held);
            await act(async () => { rows.release(); });
            await settle();
            // The coated jobs waiting, soonest due first.
            const coated = "Backlog 4 of 8 · Guide reprint, Winter brochure, Wall calendars, Prospectus · - -";
            expect(backlogShown(container), "both landed").toBe(coated);
            // From the board's jobs to the coated, through the board's held: nothing between.
            expect(states.seen).toEqual([board, held, coated]);
        } finally {
            states.stop();
        }
    });
});

// ============================================================================
// Drafts the window leaves out ask e3 nothing (#1409, R24; #1599)
// ============================================================================

/** A job's row read by its key: the key sought among the record's own entries. */
const jobByKey = (request: E3Request) => request.kind === "find" && request.dataset === JOBS && request.query.get("index") === null
    && request.searches.some((search) => "key" in search);
/** A job's row read on its own: a one-row page of the record's own entries, at the row its key was found at. */
const jobRowPage = (request: E3Request) => request.kind === "page" && request.dataset === JOBS && request.query.get("index") === null
    && request.query.get("limit") === "1";
/** A paged read of any of the works' records: a search, a page, its rows or its runs, a placement or a membership. */
const pagedRead = (request: E3Request) => ["find", "page", "rows", "runs", "place", "within"].includes(request.kind);

describe("drafts the window leaves out ask e3 nothing (#1409, R24; #1599)", () => {
    test("more drafts than the windows the paging runtime keeps, each of whose rows a step of the dates leaves out, read no row by its key — each is told from a new event's by the row its session began from — and the reads settle", async () => {
        // Another planner adds proof runs on the window's first day, more than the runtime keeps windows, a press apiece in turn.
        const presses = [["Hall A", "a1"], ["Hall A", "a2"], ["Hall A", "a3"], ["Hall B", "b1"], ["Hall B", "b2"], ["Hall B", "b3"]] as const satisfies readonly (readonly [Hall, string])[];
        const added = Array.from({ length: MAX_RETAINED_WINDOWS + 6 }, (_, i) => ({ key: `J-2${String(i).padStart(3, "0")}`, on: presses[i % presses.length]! }));
        // And a job late in November, so the dates' step has the four weeks after to go on to.
        const jobs = new Map([...(ex.planPrintJobs.default as ReadonlyMap<string, Job>), LATE_JOB]);
        for (const [i, { key, on }] of added.entries()) {
            const start = new Date(FIRST.getTime() + i * 45 * 60_000);
            jobs.set(key, {
                title: `Proof run ${i + 1}`, start: some(start), end: some(new Date(start.getTime() + 30 * 60_000)), press: some(on[1]),
                state: variant("confirmed", null), sheets: 4000.0, customer: "Alder & Finch", stock: variant("coated", null), due: none,
            });
        }
        await h.commit(ex.planPrintJobs, jobs);
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        // Each picked, Shift adding it to the selection, and all deleted at once: a draft apiece, its row in the window.
        for (const [i, { key, on }] of added.entries()) await pick(bar(container, key, on[0], on[1]), i > 0);
        const first = added[0]!;
        await act(async () => { fireEvent.keyDown(bar(container, first.key, first.on[0], first.on[1])!, { key: "Delete" }); });
        await settle();
        expect(added.every(({ key, on }) => bar(container, key, on[0], on[1]) === null)).toBe(true);
        // The window's own length on: it leaves the first day, and every draft's row with it. The window's read once sought each such
        // draft's key, to tell an event the record holds from a new one — a search and a one-row page apiece, at every step
        // of the dates; the reader that keeps the window's rows tells them by the row each draft's session began from, and
        // asks nothing. Every paged read is held on its way to e3 and let land a round at a time, so a read asked again is
        // counted, never run on.
        const reads = h.e3.hold(pagedRead);
        const from = h.requests().length;
        await press(toolbar(container).getByRole("button", { name: "Next 28 days" }));
        expect(narrowing("job").get("start"), "the step moved the dates").toEqual(range(day("11-02"), day("11-30"), true));
        for (let round = 0; round < 16 && reads.held > 0; round++) {
            await act(async () => { for (let n = reads.held; n > 0; n--) reads.releaseOne(); });
            await settle();
        }
        expect(reads.held, "the reads settle: none asked again").toBe(0);
        const since = h.requests().slice(from);
        const sought = since.filter(jobByKey).flatMap((request) => request.searches.flatMap((search) => ("key" in search ? [search.key] : [])));
        expect(sought, "no draft's key is sought").toEqual([]);
        expect(since.filter(jobRowPage).length, "no draft's row is read on its own").toBe(0);
        // And none of them draws: each is a job the record holds, deleted in a draft, on a day the window no longer reads.
        expect(added.every(({ key, on }) => bar(container, key, on[0], on[1]) === null)).toBe(true);
        expect(slot(container, "footer")!.querySelector('[data-plan-count="pending"]')?.textContent).toBe(`${added.length} pending`);
    });
});
