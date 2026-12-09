/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * An action taken on the ticked rows (east-workspace#1915, item 5), in a
 * browser, on e3, over the press plan (`recordTickedActions`): wherever a
 * Record has an action column its select column shows — with no Delete and no
 * `onTick`, read only too — and never on a phone (B5-1). Ticking presses puts
 * the cases every ticked press is offered in the toolbar, before Add and
 * Delete, in the column's order — a button, a form's verb ending in …, a
 * menu's with its caret — and none with nothing ticked (B5-2, B5-3). A button
 * takes every ticked press as one step of the history, the line counting them
 * and the ticks staying, what its `updates` writes written on each — the
 * moment a day was closed, in a column only the action writes — and the cases
 * then those the presses are offered next; a
 * form asks once, headed by how many presses or by the lone press's name,
 * opening on the value every one of them would open with where they agree and
 * on nothing where they don't, Cancel and Escape taking nothing; a menu's
 * choice goes to every one (B5-4, B5-9). Over the long plan, read a window at
 * a time (`recordTickedActionsLong`), presses ticked and scrolled far away
 * from — no longer among the rows the Record read — are counted with the
 * rest, offered and taken with them as one step, and Save writes each (B5-5).
 * A ticked press that can't act turns every case off, the status line counts
 * it, and the footer names each and why, with a link that unticks exactly
 * those (B5-6, B5-7); presses unable to act, every one, draw no case, nor
 * presses with nothing in common (B5-8). A press that stops while the form is
 * open refuses the answer whole, in the refused tone (B5-10). ⇧ ticks the run
 * from the box last pressed, or unticks it from a ticked box, and the box
 * last pressed keeps the focus ring until the grid's next press, key or the
 * focus leaving (B5-11). Folded, the cases are the first's icon and the
 * toolbar's More, whose form and menu hang open holding the focus (B5-12);
 * Delete is as it was (B5-13).
 */

import { describe, expect, test } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ArrayType, East, StringType, StructType, equalFor, none, printFor, some, variant } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { Record, Sheet } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record-ticked-actions";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
import { frameScrolls, touchFrame } from "../sheet/frame.test-utils.js";
import { atFloor } from "../shared/toolbar-items.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-ticked-actions": ex }, frame: 2000 });

/** The presses, in the record's order. */
const PRESSES = ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-08", "P-09", "P-10"] as const;

/** A press as the record holds it, compared and printed as East does. */
const pressEqual = equalFor(ex.ActedPress);
const printPress = printFor(ex.ActedPress);

/** The long plan's record, as the requests for its pages name it. */
const LONG_PRESSES = `records.${ex.recordTickedActionsLongPresses.name}`;

/** The row each page of the long plan read since some count of its pages begins at, in the record's order. */
const pagesSince = (asked: number) => h.requests("page", LONG_PRESSES).slice(asked).map((request) => Number(request.query.get("offset")));

/**
 * The presses' Record with an action column and nothing else that acts on its ticks: no Add, no Delete and no `onTick`
 * — read only, where a test says so. Its cases are offered as the example's are, and its Hold opens a day for each job
 * the press runs from the Record's day: presses running as many jobs agree on where it opens, and others don't.
 */
const pressesActing = (readOnly: boolean) => East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const held = $.let(Record.bind(ex.recordTickedActionsPresses));
    const LeadType = StructType({ name: StringType });
    const leads = $.let([{ name: "A. Morgan" }, { name: "B. Ellis" }], ArrayType(LeadType));
    return Record({
        record: held,
        title: "Press plan",
        noun: { singular: "press", plural: "presses" },
        registers: { leads: Record.register.members(leads, { kind: "lead", key: (l) => l.name, label: (l) => l.name }) },
        columns: {
            name: Record.column.title(ex.ActedPress, { header: "Press" }),
            day: Record.column.action(ex.ActedPress, ex.PressDay, {
                header: "Day plan",
                cases: {
                    planned: { label: "Reopen", state: "Planned", next: ["closed", "held", "handed"] },
                    closed: { label: "Close day", state: "Closed", next: ["planned"] },
                    held: {
                        label: "Hold", state: "On hold", next: ["planned", "closed"],
                        take: Sheet.action.form({
                            fields: {
                                reason: Sheet.field.select({ label: "Reason", labels: { ink_late: "Ink delivery late", plates_missing: "Plates missing", crew_short: "Crew short" } }),
                                until: Sheet.field.date({ label: "Until", precision: "date" }),
                            },
                            initial: (ctx) => ({ reason: variant("ink_late", null), until: ctx.day.addDays(ctx.row.jobs) }),
                        }),
                    },
                    handed: { label: "Hand over", state: "Handed over", next: ["closed", "held", "handed"], take: Sheet.action.menu({ of: "leads" }) },
                    owned: { label: "Plan upstream", state: "Owned" },
                },
            }),
        },
        edits: { insertRows: false, removeRows: false },
        ...(readOnly ? { readOnly: true } : {}),
        name: "tickedActionsBare",
    });
})));
const acting = pressesActing(false);
const actingReadOnly = pressesActing(true);

/** The Record's rows, in order. */
const rows = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"]')];
/** A row, by its key. */
const rowOf = (c: HTMLElement, id: string) => rows(c).find((row) => row.getAttribute("data-row-id") === id)!;
/** Whether the grid draws a row, by its key. */
const drawn = (c: HTMLElement, id: string) => rows(c).some((row) => row.getAttribute("data-row-id") === id);
/** Whether a row holds a draft. */
const drafted = (c: HTMLElement, id: string) => rowOf(c, id).hasAttribute("data-draft");
/** The frame the rows scroll in. */
const frameOf = (c: HTMLElement) => rows(c)[0]!.closest<HTMLElement>('[data-virtual-rows="bounded"]')!;
/** A row's tick box, where it has one. */
const boxOf = (c: HTMLElement, id: string) => rowOf(c, id).querySelector<HTMLElement>('[role="checkbox"]');
/** The rows ticked, in order. */
const ticked = (c: HTMLElement) => rows(c).filter((row) => row.hasAttribute("data-ticked")).map((row) => row.getAttribute("data-row-id"));
/** The box that keeps the focus ring: the box last pressed, by its row's key. */
const ringed = (c: HTMLElement) => rows(c).filter((row) => row.querySelector('[role="checkbox"][data-focus]') !== null).map((row) => row.getAttribute("data-row-id"));
/** A row's cell under a column. */
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** The case a press's day stands in. */
const dayOf = (c: HTMLElement, id: string) => cellOf(c, id, "day").querySelector('[data-slot="actionState"]')?.getAttribute("data-case") ?? undefined;
/** Each of some presses' days. */
const days = (c: HTMLElement, ...ids: string[]) => ids.map((id) => dayOf(c, id));
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The toolbar. */
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** The group of the cases on the ticked rows, where it is drawn. */
const casesGroup = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>("[data-record-cases]");
/** The cases' buttons, in order. */
const cases = (c: HTMLElement) => [...(casesGroup(c)?.querySelectorAll<HTMLButtonElement>("[data-record-case]") ?? [])];
/** A case's button, by its case. */
const caseOf = (c: HTMLElement, name: string) => casesGroup(c)?.querySelector<HTMLButtonElement>(`[data-record-case="${name}"]`) ?? null;
/** Each case's words, where it is on — else `off: ` and its words. */
const offered = (c: HTMLElement) => cases(c).map((b) => (b.disabled ? `off: ${b.textContent}` : b.textContent));
/** A toolbar action, by its name. */
const action = (c: HTMLElement, name: string) => toolbar(c).querySelector<HTMLButtonElement>(`[data-record-action="${name}"]`);
/** The status line. */
const status = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>('[data-slot="status"]')!;
/** The footer's line, where it says anything. */
const line = (c: HTMLElement) => slot(c, "footer")!.querySelector<HTMLElement>("[data-footer-line][data-loading-line]");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });
/** The open action form, where one is open. */
const form = () => document.querySelector<HTMLElement>("[data-sheet-action-form]");
/** The open form's head. */
const head = () => document.querySelector('[data-slot="actionFormEyebrow"]')?.textContent;
/** The open action menu, where one is open. */
const menu = () => document.querySelector<HTMLElement>("[data-sheet-action-menu]");
/** The open form's Until field. */
const untilOf = () => form()!.querySelector<HTMLElement>('[data-field="until"]')!;
/** The open form's reason, by the words of its radio checked; `undefined` with none checked. */
const reasonOf = () => ["Ink delivery late", "Plates missing", "Crew short"].find((words) => within(form()!).queryByRole("radio", { name: words, checked: true }) !== null);
/** How many date segments a field draws: none while it holds no value, Set standing in their place. */
const segmentsOf = (field: HTMLElement) => field.querySelectorAll('[role="spinbutton"]').length;

/** A box pressed and let go as a browser sends it — ⇧ held, where given — and what it leads to settled. */
async function tick(c: HTMLElement, id: string, shiftKey = false) {
    const box = boxOf(c, id)!;
    fireEvent.mouseDown(box, { button: 0, detail: 1, shiftKey });
    fireEvent.mouseUp(box, { button: 0, detail: 1, shiftKey });
    fireEvent.click(box, { button: 0, detail: 1, shiftKey });
    await settle();
}

/** Presses a control as a pointer does, and lets what it starts settle. */
async function press(el: Element) {
    await act(async () => { fireEvent.mouseDown(el, { button: 0 }); fireEvent.click(el); });
    await settle();
}

/** Picks an item of the open Menu as a pointer does — pressed on it, then its click. */
async function pick(item: Element) {
    await act(async () => { fireEvent.pointerDown(item); });
    await act(async () => { fireEvent.click(item); });
    await settle();
}

/** The rows scrolled to a place, as a person scrolls them, until a row there is read and drawn, and what that leads to settled. */
async function scrollRows(c: HTMLElement, top: number, until: string) {
    await act(async () => { frameOf(c).scrollTo({ top }); });
    await waitFor(() => expect(drawn(c, until)).toBe(true), { timeout: 10_000 });
    await settle();
}

/** Lets a popover's opening frames pass — its focus is placed a frame or so after it opens — and settles. */
async function opened() {
    await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 60); }); });
    await settle();
}

/** The open form's reason: its radio's or its select's option, by its words. */
async function chooseReason(words: string) {
    const radio = within(form()!).queryByRole("radio", { name: words });
    if (radio !== null) {
        await act(async () => { fireEvent.click(radio); });
    } else {
        await act(async () => { fireEvent.click(form()!.querySelector<HTMLElement>("[data-scope=select][data-part=trigger]")!); });
        const list = screen.getAllByRole("listbox").find((l) => l.getAttribute("data-state") === "open")!;
        await act(async () => { fireEvent.click(within(list).getByRole("option", { name: words })); });
    }
    await settle();
}

/** The open form's date typed, day, month and year, a digit at a time, as the date field takes it, and left by Tab. */
async function typeUntil(day: string, month: string, year: string) {
    const segments = [...form()!.querySelectorAll<HTMLElement>('[role="spinbutton"]')];
    await act(async () => {
        for (const [segment, digits] of [[segments[0]!, day], [segments[1]!, month], [segments[2]!, year]] as const) {
            for (const ch of digits) segment.dispatchEvent(new InputEvent("beforeinput", { data: ch, inputType: "insertText", bubbles: true, cancelable: true }));
        }
    });
    fireEvent.keyDown(segments[2]!, { key: "Tab" });
    await settle();
}

describe("an action taken on the ticked rows (east-workspace#1915)", () => {
    test("wherever a Record has an action column its select column shows, with no Delete and no onTick (B5-1)", async () => {
        const { container } = await h.mount({ fn: acting }, { storageKey: "ticked-actions-bare" });
        expect([action(container, "add"), action(container, "delete")]).toEqual([null, null]);
        expect(PRESSES.map((id) => boxOf(container, id) !== null)).toEqual(PRESSES.map(() => true));
        await tick(container, "P-01");
        await tick(container, "P-02");
        expect(offered(container)).toEqual(["Close day", "Hold…", "Hand over"]);
    });

    test("a read-only Record with an action column shows its select column too, its cases off (B5-1)", async () => {
        const { container } = await h.mount({ fn: actingReadOnly }, { storageKey: "ticked-actions-read-only" });
        expect(PRESSES.map((id) => boxOf(container, id) !== null)).toEqual(PRESSES.map(() => true));
        await tick(container, "P-01");
        expect(status(container).textContent).toBe("1 selected of 10 · 1 can't act");
        expect(line(container)?.querySelector("[data-line-text]")?.textContent).toBe("1 can't act · Press 1: read only");
    });

    test("on a phone there is no select column, and no case (B5-1)", async () => {
        const restore = touchFrame(390);
        try {
            const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-phone" });
            expect(rows(container).length).toBeGreaterThan(0);
            expect(PRESSES.map((id) => rowOf(container, id) === undefined || boxOf(container, id) === null)).toEqual(PRESSES.map(() => true));
            expect(casesGroup(container)).toBeNull();
        } finally {
            restore();
        }
    });

    test("the cases every ticked press is offered stand before Add and Delete, in the column's order — a button, a form's verb ending in …, a menu's with its caret — and none with nothing ticked (B5-2, B5-3)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-cases" });
        expect(casesGroup(container)).toBeNull();
        await tick(container, "P-01");
        await tick(container, "P-02");
        expect(status(container).textContent).toBe("2 selected of 10");
        expect(cases(container).map((b) => [b.getAttribute("data-record-case"), b.textContent, b.getAttribute("aria-haspopup"), b.querySelector("[data-record-case-caret]") !== null]))
            .toEqual([["closed", "Close day", null, false], ["held", "Hold…", "dialog", false], ["handed", "Hand over", "menu", true]]);
        expect(casesGroup(container)!.getAttribute("aria-label")).toBe("Day plan · ticked presses");
        for (const name of ["add", "delete"]) {
            expect(casesGroup(container)!.compareDocumentPosition(action(container, name)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        await tick(container, "P-01");
        await tick(container, "P-02");
        expect(casesGroup(container)).toBeNull();
    });

    test("a button takes every ticked press as one step: the line counts them, the ticks stay, the cases are what they are offered next, and Undo and Redo take it back and again (B5-4, B5-9)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-button" });
        for (const id of ["P-01", "P-02", "P-03"]) await tick(container, id);
        await press(caseOf(container, "closed")!);
        expect(days(container, "P-01", "P-02", "P-03", "P-05")).toEqual(["closed", "closed", "closed", "planned"]);
        // What its `updates` writes goes to each: the moment the day was closed, in a column only the action writes, which the day's cell says.
        for (const id of ["P-01", "P-02", "P-03"]) {
            const at = cellOf(container, id, "closedAt").textContent ?? "";
            expect(at).toMatch(/^\d\d:\d\d$/);
            expect(cellOf(container, id, "day").textContent).toContain(at);
        }
        expect(status(container).textContent).toMatch(/^Closed 3 presses/);
        expect(ticked(container)).toEqual(["P-01", "P-02", "P-03"]);
        expect(offered(container)).toEqual(["Reopen"]);
        await press(history(container, editingMessages.undo()));
        expect(days(container, "P-01", "P-02", "P-03")).toEqual(["planned", "planned", "planned"]);
        expect(offered(container)).toEqual(["Close day", "Hold…", "Hand over"]);
        await press(history(container, editingMessages.redo()));
        expect(days(container, "P-01", "P-02", "P-03")).toEqual(["closed", "closed", "closed"]);
        expect(offered(container)).toEqual(["Reopen"]);
    });

    test("a form asks once for every ticked press, headed by how many: Cancel and Escape take nothing, and its answer goes to every one as one step (B5-4)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-form" });
        await tick(container, "P-01");
        await tick(container, "P-02");
        await press(caseOf(container, "held")!);
        await opened();
        expect([form()?.getAttribute("data-case"), head(), caseOf(container, "held")!.getAttribute("aria-expanded")]).toEqual(["held", "Hold · 2 presses", "true"]);
        // Each press would open at a week from the Record's day, for the ink: the form opens on it.
        expect([reasonOf(), segmentsOf(untilOf()), untilOf().querySelector("[data-field-set]")]).toEqual(["Ink delivery late", 3, null]);
        await press(document.querySelector('[data-slot="actionCancel"]')!);
        expect(form()).toBeNull();
        await press(caseOf(container, "held")!);
        await opened();
        fireEvent.keyDown(form()!, { key: "Escape" });
        await settle();
        expect(form()).toBeNull();
        expect(days(container, "P-01", "P-02")).toEqual(["planned", "planned"]);
        // Asked again: every press held for the plates, to the 14th.
        await press(caseOf(container, "held")!);
        await opened();
        await chooseReason("Plates missing");
        await typeUntil("14", "12", "2026");
        await press(document.querySelector('[data-slot="actionTake"]')!);
        expect(form()).toBeNull();
        expect(days(container, "P-01", "P-02", "P-03")).toEqual(["held", "held", "planned"]);
        expect([cellOf(container, "P-01", "day").textContent, cellOf(container, "P-02", "day").textContent].map((t) => t?.includes("plates"))).toEqual([true, true]);
        await press(history(container, editingMessages.undo()));
        expect(days(container, "P-01", "P-02")).toEqual(["planned", "planned"]);
    });

    test("a lone ticked press's form is headed by its name and opens on its value, and ⏎ takes it (B5-4)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-lone" });
        await tick(container, "P-02");
        await press(caseOf(container, "held")!);
        await opened();
        expect(head()).toBe("Hold · Press 2");
        const segment = form()!.querySelector<HTMLElement>('[role="spinbutton"]')!;
        expect(segment.getAttribute("aria-valuetext")).not.toBe("Empty");
        fireEvent.keyDown(segment, { key: "Enter" });
        await settle();
        expect(form()).toBeNull();
        expect(days(container, "P-01", "P-02")).toEqual(["planned", "held"]);
        expect(cellOf(container, "P-02", "day").textContent).toContain("ink delivery");
    });

    test("a form over ticked presses opens on the value every one would open with, where they agree; where they don't, on nothing, each field set afresh (B5-4)", async () => {
        const { container } = await h.mount({ fn: acting }, { storageKey: "ticked-actions-agree" });
        // Press 2 and Press 7 run four jobs each: Hold opens on the one day both would open at, for the ink.
        await tick(container, "P-02");
        await tick(container, "P-07");
        await press(caseOf(container, "held")!);
        await opened();
        expect([head(), reasonOf(), segmentsOf(untilOf()), untilOf().querySelector("[data-field-set]")]).toEqual(["Hold · 2 presses", "Ink delivery late", 3, null]);
        fireEvent.keyDown(form()!, { key: "Escape" });
        await settle();
        // Press 1 runs six and Press 2 four: Hold opens on nothing — no reason chosen, Until not set.
        await tick(container, "P-07");
        await tick(container, "P-01");
        await press(caseOf(container, "held")!);
        await opened();
        const box = within(untilOf()).getByRole<HTMLInputElement>("textbox");
        expect([head(), reasonOf(), segmentsOf(untilOf()), box.value, box.placeholder, box.disabled, untilOf().querySelector("[data-field-set]")?.textContent])
            .toEqual(["Hold · 2 presses", undefined, 0, "", "Not set", true, "Set"]);
        // Each field set afresh: the answer goes to both.
        await press(untilOf().querySelector<HTMLElement>("[data-field-set]")!);
        await chooseReason("Crew short");
        await press(document.querySelector('[data-slot="actionTake"]')!);
        expect([form(), days(container, "P-01", "P-02", "P-07")]).toEqual([null, ["held", "held", "planned"]]);
    });

    test("a menu's choice goes to every ticked press as one step: Hand over gives each the lead chosen (B5-3, B5-4)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-menu" });
        await tick(container, "P-01");
        await tick(container, "P-03");
        await press(caseOf(container, "handed")!);
        expect(caseOf(container, "handed")!.getAttribute("aria-expanded")).toBe("true");
        await pick(within(menu()!).getByRole("menuitem", { name: "J. Ward" }));
        expect(menu()).toBeNull();
        expect(days(container, "P-01", "P-03")).toEqual(["handed", "handed"]);
        expect([cellOf(container, "P-01", "lead").textContent, cellOf(container, "P-03", "lead").textContent]).toEqual(["J. Ward", "J. Ward"]);
        await press(history(container, editingMessages.undo()));
        expect([cellOf(container, "P-01", "lead").textContent, cellOf(container, "P-03", "lead").textContent]).toEqual(["A. Morgan", "C. Patel"]);
        expect(days(container, "P-01", "P-03")).toEqual(["planned", "planned"]);
    });

    test("presses ticked on a long plan and scrolled far away from — no longer among the rows it read — are counted with the rest, offered and taken with them as one step, and Save writes each (B5-5)", async () => {
        const restoreScroll = frameScrolls();
        try {
            const { container } = await h.mount(ex.recordTickedActionsLong, { storageKey: "ticked-actions-long" });
            const stored = await h.read(ex.recordTickedActionsLongPresses);
            await tick(container, "P-0001");
            await tick(container, "P-0002");
            expect(status(container).textContent).toBe("2 selected of 2,400");
            // To the plan's end, two thousand rows down: the first presses are drawn no more, nor among the rows the Record
            // read. It reads one run of windows around its view, and reads the end afresh — no page of the plan's first
            // half read on the way — so the run it holds there is the end's alone.
            const asked = h.requests("page", LONG_PRESSES).length;
            const frame = frameOf(container);
            await scrollRows(container, frame.scrollHeight - frame.clientHeight, "P-2400");
            expect(drawn(container, "P-0001")).toBe(false);
            expect(pagesSince(asked).filter((row) => row < 1_200)).toEqual([]);
            expect(pagesSince(asked).length).toBeGreaterThan(0);
            await tick(container, "P-2400");
            // Counted with the rest, and offered what every one is offered; a form's head counts them too.
            expect(status(container).textContent).toBe("3 selected of 2,400");
            expect(offered(container)).toEqual(["Close day", "Hold…", "Hand over"]);
            await press(caseOf(container, "held")!);
            await opened();
            expect(head()).toBe("Hold · 3 presses");
            fireEvent.keyDown(form()!, { key: "Escape" });
            await settle();
            // Close day takes all three as one step, the line counting them.
            await press(caseOf(container, "closed")!);
            expect(status(container).textContent).toMatch(/^Closed 3 presses/);
            expect([dayOf(container, "P-2400"), offered(container)]).toEqual(["closed", ["Reopen"]]);
            // Back at the top: the first two stand drafted closed and ticked still, the press after them as it was.
            await scrollRows(container, 0, "P-0001");
            expect(days(container, "P-0001", "P-0002", "P-0003")).toEqual(["closed", "closed", "planned"]);
            expect(["P-0001", "P-0002", "P-0003"].map((id) => drafted(container, id))).toEqual([true, true, false]);
            expect(ticked(container)).toEqual(["P-0001", "P-0002"]);
            // One step: Undo takes it back from them, and Redo takes it again.
            await press(history(container, editingMessages.undo()));
            expect(days(container, "P-0001", "P-0002")).toEqual(["planned", "planned"]);
            await press(history(container, editingMessages.redo()));
            expect(days(container, "P-0001", "P-0002")).toEqual(["closed", "closed"]);
            // Save writes each: its day and its status closed, the moment it was closed, and nothing else of it changed.
            fireEvent.click(history(container, editingMessages.apply()));
            await waitFor(() => expect(["P-0001", "P-0002"].map((id) => drafted(container, id))).toEqual([false, false]), { timeout: 10_000 });
            const saved = await h.read(ex.recordTickedActionsLongPresses);
            for (const id of ["P-0001", "P-0002", "P-2400"]) {
                const closed = saved.get(id)!;
                expect(closed.closedAt.type).toBe("some");
                expect(pressEqual({ ...closed, closedAt: none }, { ...stored.get(id)!, status: "closed", day: variant("closed", null) }), printPress(closed)).toBe(true);
            }
            expect(pressEqual(saved.get("P-0003")!, stored.get("P-0003")!), printPress(saved.get("P-0003")!)).toBe(true);
        } finally {
            restoreScroll();
        }
    });

    test("a ticked press that can't act turns every case off: the status line counts it, the footer names each and why, and its link unticks exactly those (B5-6, B5-7)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-cant" });
        for (const id of ["P-01", "P-04", "P-08"]) await tick(container, id);
        expect(offered(container)).toEqual(["off: Close day", "off: Hold…", "off: Hand over"]);
        expect(status(container).textContent).toBe("3 selected of 10 · 2 can't act");
        expect(line(container)?.getAttribute("data-loading-line")).toBe("note");
        expect(line(container)?.querySelector("[data-line-text]")?.textContent).toBe("2 can't act · Press 4: read only · Press 8: waiting on ink");
        const link = line(container)!.querySelector<HTMLElement>("[data-line-link]")!;
        expect(link.getAttribute("aria-label") ?? link.textContent).toBe("Untick these 2");
        await press(link);
        expect(ticked(container)).toEqual(["P-01"]);
        expect(offered(container)).toEqual(["Close day", "Hold…", "Hand over"]);
        expect(status(container).textContent).toBe("1 selected of 10");
        expect(line(container)).toBeNull();
    });

    test("ticked presses that can't act, every one, draw no case; the line counts them (B5-6)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-none-can" });
        await tick(container, "P-04");
        await tick(container, "P-08");
        expect(casesGroup(container)).toBeNull();
        expect(status(container).textContent).toBe("2 selected of 10 · 2 can't act");
        expect(line(container)?.querySelector("[data-line-text]")?.textContent).toBe("2 can't act · Press 4: read only · Press 8: waiting on ink");
    });

    test("ticked presses with nothing in common draw no case, and the status line says so (B5-8)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-nothing" });
        await tick(container, "P-01");
        await tick(container, "P-06");
        expect(casesGroup(container)).toBeNull();
        expect(status(container).textContent).toBe("2 selected of 10 · nothing is offered to every ticked press");
    });

    test("a press that stops while the form is open refuses the answer whole, in the refused tone, and nothing is taken (B5-10)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-refused" });
        await tick(container, "P-02");
        await press(caseOf(container, "held")!);
        await opened();
        // Another session: Press 2 now waits on its plates.
        const presses = await h.read(ex.recordTickedActionsPresses);
        presses.set("P-02", { ...presses.get("P-02")!, waiting: some("plates") });
        await h.patch(ex.recordTickedActionsPresses, presses);
        await h.poll();
        expect(cellOf(container, "P-02", "waiting").textContent).toBe("plates");
        fireEvent.keyDown(form()!.querySelector<HTMLElement>('[role="spinbutton"]')!, { key: "Enter" });
        await settle();
        expect(dayOf(container, "P-02")).toBe("planned");
        expect([status(container).getAttribute("data-tone"), status(container).textContent]).toEqual(["refused", "Hold could not be taken — Press 2: waiting on plates"]);
    });

    test("⇧ ticks the run from the box last pressed, and from a ticked box unticks it; that box keeps the focus ring until the grid's next press, key or the focus leaving (B5-11)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-run" });
        await tick(container, "P-02");
        await tick(container, "P-05", true);
        expect(ticked(container)).toEqual(["P-02", "P-03", "P-04", "P-05"]);
        expect(ringed(container)).toEqual(["P-05"]);
        await tick(container, "P-03", true);
        expect(ticked(container)).toEqual(["P-02"]);
        expect(ringed(container)).toEqual(["P-03"]);
        // A key in the grid takes the ring away; a press of a box puts it back, and a press of a cell takes it away.
        fireEvent.keyDown(grid(container), { key: "ArrowDown" });
        await settle();
        expect(ringed(container)).toEqual([]);
        await tick(container, "P-07");
        expect(ringed(container)).toEqual(["P-07"]);
        fireEvent.mouseDown(cellOf(container, "P-09", "hall"), { button: 0 });
        await settle();
        expect(ringed(container)).toEqual([]);
        // The focus leaving the grid takes it away too.
        await tick(container, "P-07");
        expect(ringed(container)).toEqual(["P-07"]);
        fireEvent.focusOut(grid(container), { relatedTarget: action(container, "add") });
        await settle();
        expect(ringed(container)).toEqual([]);
        expect(ticked(container)).toEqual(["P-02"]);
    });

    test("folded, the cases are the first's icon and the toolbar's More, whose form and menu hang open holding the focus (B5-12)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-folded" });
        await tick(container, "P-01");
        await tick(container, "P-02");
        await atFloor();
        expect(cases(container).map((b) => [b.getAttribute("data-record-case"), b.textContent, b.getAttribute("aria-label")])).toEqual([["closed", "", "Close day"]]);
        const more = casesGroup(container)!.querySelector<HTMLElement>("[data-record-cases-more]")!;
        await press(more);
        expect([...document.querySelectorAll("[data-toolbar-more-item]")].map((item) => [item.getAttribute("data-toolbar-more-item"), item.textContent])).toEqual([["held", "Hold…"], ["handed", "Hand over"]]);
        await pick(document.querySelector('[data-toolbar-more-item="held"]')!);
        await opened();
        expect([form()?.getAttribute("data-case"), head()]).toEqual(["held", "Hold · 2 presses"]);
        expect(form()!.contains(document.activeElement)).toBe(true);
        fireEvent.keyDown(form()!, { key: "Escape" });
        await settle();
        expect(form()).toBeNull();
        await press(casesGroup(container)!.querySelector<HTMLElement>("[data-record-cases-more]")!);
        await pick(document.querySelector('[data-toolbar-more-item="handed"]')!);
        await opened();
        expect(menu()).not.toBeNull();
        expect(menu()!.contains(document.activeElement)).toBe(true);
        await pick(within(menu()!).getByRole("menuitem", { name: "B. Ellis" }));
        expect(days(container, "P-01", "P-02")).toEqual(["handed", "handed"]);
    });

    test("Delete is as it was: it deletes every ticked press (B5-13)", async () => {
        const { container } = await h.mount(ex.recordTickedActions, { storageKey: "ticked-actions-delete" });
        await tick(container, "P-09");
        await tick(container, "P-10");
        await press(action(container, "delete")!);
        expect(rows(container).map((row) => row.getAttribute("data-row-id"))).toEqual(PRESSES.slice(0, 8));
        expect(casesGroup(container)).toBeNull();
    });
});
