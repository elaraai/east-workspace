/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Sheet>`'s editing, undo and Save (#1185, #1216, `Sheet Builder Spec.md`
 * SB25–SB30), over the Sheet's records on e3 itself (`harness.test-utils.tsx`,
 * #1376): each gesture one transaction, undone and redone from the history
 * item and from the keys anywhere in the frame, never while typing in a field;
 * Save one commit through the record's patch door, the history item naming
 * each state on the way; a conflict and a refusal keeping the drafts; a write
 * with no answer asked about by the page itself; the drafts retiring once
 * the rows read back — whatever another write did beside them — and going out
 * of date when the record moves under them; and each week its own drafts.
 */

import { test, expect } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East, SortedMap, StringType, compareFor, some, type ValueTypeOf } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { flushAutosaves } from "@elaraai/east-ui-components/internal";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Record, Sheet } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet";
import { patchRecord } from "../../e3-web.test-utils.js";
import { lost, lostFromTheSave, pageNetwork } from "../../record/page-network.test-utils.js";
import { offering } from "../../shared/schedule/keys.test-utils.js";
import { act, sheetHarness, settle, slot } from "./harness.test-utils.js";
import { conflictCards, reloadPage } from "../../e3-web-mount.test-utils.js";

const h = sheetHarness();
const JOBS = ex.sheetJobs;
const PLANS = ex.sheetWeekPlans;
/** The jobs' record, as its dataset's requests name it. */
const JOBS_DATASET = `records.${JOBS.name}`;
type Jobs = ValueTypeOf<typeof JOBS.type>;
type Job = ValueTypeOf<typeof ex.SheetJob>;

/** The jobs, given both panes: a library of the columns, with its search, and the inspector. */
const panedJobs = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(ex.sheetJobs, ["patch"]));
        return Sheet({ record: jobs, columns: { task: Sheet.column.text(ex.SheetJob, { header: "Task" }) },
            library: [Sheet.library.columns()], inspector: true, name: "panes" });
    }))),
};

/** The edge bander's jobs, whose patch door refuses jobs that band both edges: the bander is booked that week. */
const bookedJobs = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(ex.sheetBookedJobs, ["patch"]));
        return Sheet({ record: jobs, columns: { task: Sheet.column.text(ex.SheetJob, { header: "Task" }) }, name: "booked" });
    }))),
};
/** The same jobs with Autosave on. */
const bookedByItself = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(ex.sheetBookedJobs, ["patch"]));
        return Sheet({ record: jobs, columns: { task: Sheet.column.text(ex.SheetJob, { header: "Task" }) }, autosave: true, name: "bookedByItself" });
    }))),
};

/** The jobs as e3 holds them now. */
const readJobs = () => h.read(JOBS);
/** The plans as e3 holds them now. */
const readPlans = () => h.read(PLANS);

/** A record's commits, newest first, by the mutation that made each. */
async function commits(record: { readonly name: string }): Promise<string[]> {
    return (await h.history(record)).commits.map((c) => c.mutation);
}

/** The jobs given, with a job's fields changed: what another planner's write commits. */
function jobWith(jobs: Jobs, key: string, change: Partial<Job>): Jobs {
    const next = new SortedMap([...jobs], compareFor(StringType));
    next.set(key, { ...jobs.get(key)!, ...change });
    return next;
}

/** Another planner's write to the jobs: a job's fields changed through the record's patch door, as e3 holds them now. */
async function writeJob(key: string, change: Partial<Job>) {
    await h.patch(JOBS, jobWith(await readJobs(), key, change));
}

/** The rows' cells under a column — the rows the record holds and the new ones, never the blank tail. */
const cells = (container: HTMLElement, key: string) =>
    [...slot(container, "main")!.querySelectorAll(`[data-slot="row"]:not([data-blank]) [data-key="${key}"]`)];
const tasks = (container: HTMLElement) => cells(container, "task").map((cell) => cell.textContent);
/** The rows whose drafts differ from what the record holds. */
const drafted = (container: HTMLElement) => slot(container, "main")!.querySelectorAll('[data-slot="row"][data-draft]').length;
const card = (container: HTMLElement) => slot(container, "main")!.querySelector<HTMLElement>("[data-sheet-card]")!;
const toolbar = (container: HTMLElement) => within(slot(container, "toolbar")!);
/** The history item's status line, if it shows one. */
const statusLine = (container: HTMLElement) => slot(container, "toolbar")!.querySelector('[data-slot="history"] [role="status"]')?.textContent;
const banners = (container: HTMLElement) => [...(slot(container, "banners")?.querySelectorAll("[data-session-banner]") ?? [])]
    .map((el) => el.getAttribute("data-session-banner"));
const disabled = (button: HTMLElement) => (button as HTMLButtonElement).disabled;

/** Types a cell's new text in the row's editor, committed with ⏎. */
async function typeInto(cell: Element, text: string) {
    fireEvent.doubleClick(cell);
    await settle();
    const input = document.querySelector('[data-slot="editorInput"]')!;
    fireEvent.input(input, { target: { value: text } });
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
}

/** Opens a date cell's editor, steps its day on by `days` from the keyboard, and commits it. */
async function stepDay(cell: Element, days: number) {
    fireEvent.doubleClick(cell);
    await settle();
    const day = within(document.querySelector<HTMLElement>('[data-slot="editor"][data-kind="date"]')!).getAllByRole("spinbutton")[0]!;
    await act(async () => { day.focus(); });
    for (let i = 0; i < days; i++) fireEvent.keyDown(day, { key: "ArrowUp" });
    await settle();
    fireEvent.keyDown(day, { key: "Enter" });
    await settle();
}

/** Clicks a button, as a pointer does. */
function click(button: Element) {
    fireEvent.mouseDown(button, { button: 0 });
    fireEvent.click(button);
}

/** Presses a button and lets what it starts settle. */
async function press(button: Element) {
    await act(async () => { click(button); });
    await settle();
}

/** A key with ⌘ held, pressed on an element. */
async function command(el: Element, key: string, shift = false) {
    fireEvent.keyDown(el, { key, metaKey: true, shiftKey: shift });
    await settle();
}

test("each gesture is one transaction — typing, a paste across rows, an insert, a removal — undone and redone a step at a time from the history item (SB25)", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    const before = ["Panel cutting", "Edge banding", "CNC routing", "Spray finish"];
    expect(tasks(container)).toEqual(before);
    // Typing one cell.
    await typeInto(cells(container, "task")[0]!, "Panel cutting, oak");
    // A paste across two rows.
    fireEvent.mouseDown(cells(container, "task")[2]!, { button: 0 });
    await act(async () => { fireEvent.paste(card(container), { clipboardData: { getData: () => "CNC routing, oak\nSpray finish, matt" } }); });
    await settle();
    // A new job, typed on the blank tail, under a key minted where a UUID is — offered here, so it sorts after the record's.
    offering(["J-0005"]);
    await typeInto(slot(container, "main")!.querySelector('[data-slot="row"][data-blank] [data-key="task"]')!, "Sanding");
    // J-0002 picked by its number and deleted.
    fireEvent.mouseDown(cells(container, "task")[1]!.closest('[data-slot="row"]')!.querySelector('[data-slot="gutter"]')!, { button: 0 });
    fireEvent.keyDown(card(container), { key: "Backspace" });
    await settle();
    const after = ["Panel cutting, oak", "CNC routing, oak", "Spray finish, matt", "Sanding"];
    expect(tasks(container)).toEqual(after);
    // Each Undo takes back one gesture, whole.
    const undo = toolbar(container).getByRole("button", { name: "Undo" });
    await press(undo);
    expect(tasks(container)).toEqual(["Panel cutting, oak", "Edge banding", "CNC routing, oak", "Spray finish, matt", "Sanding"]);
    await press(undo);
    expect(tasks(container)).toEqual(["Panel cutting, oak", "Edge banding", "CNC routing, oak", "Spray finish, matt"]);
    await press(undo);
    expect(tasks(container)).toEqual(["Panel cutting, oak", "Edge banding", "CNC routing", "Spray finish"]);
    await press(undo);
    expect(tasks(container)).toEqual(before);
    expect(disabled(undo)).toBe(true);
    // Redo replays them, a gesture at a time; the record holds none of it.
    const redo = toolbar(container).getByRole("button", { name: "Redo" });
    for (let i = 0; i < 4; i++) await press(redo);
    expect(tasks(container)).toEqual(after);
    expect(disabled(redo)).toBe(true);
    expect([...(await readJobs()).values()].map((job) => job.task)).toEqual(before);
});

test("⌘Z undoes and ⇧⌘Z or ⌘Y redoes from anywhere in the frame — the grid a step at a time, a pane's tab — never while typing in the library's search (SB26)", async () => {
    const { container } = await h.mount(panedJobs);
    await typeInto(cells(container, "task")[0]!, "Panel cutting, oak");
    await typeInto(cells(container, "task")[1]!, "Edge banding, oak");
    // In the grid: its own keys, one step — the frame does not take the same key again.
    card(container).focus();
    await command(card(container), "z");
    expect(tasks(container).slice(0, 2)).toEqual(["Panel cutting, oak", "Edge banding"]);
    // Typing in the library's search: the field's own undo, and the drafts stay.
    const search = slot(container, "start")!.querySelector("input")!;
    search.focus();
    await command(search, "z");
    expect(tasks(container).slice(0, 2)).toEqual(["Panel cutting, oak", "Edge banding"]);
    // On the inspector's tab: the frame's — undone.
    const details = slot(container, "end")!.querySelector('[role="tab"]')!;
    await command(details, "z");
    expect(tasks(container).slice(0, 2)).toEqual(["Panel cutting", "Edge banding"]);
    // ⇧⌘Z there, then Ctrl+Y on the library's tab, redo.
    await command(details, "Z", true);
    expect(tasks(container).slice(0, 2)).toEqual(["Panel cutting, oak", "Edge banding"]);
    fireEvent.keyDown(slot(container, "start")!.querySelector('[role="tab"]')!, { key: "y", ctrlKey: true });
    await settle();
    expect(tasks(container).slice(0, 2)).toEqual(["Panel cutting, oak", "Edge banding, oak"]);
});

test("Save is one commit through the record's patch door: the history item says saving, then confirming, and the drafts retire once the rows read back as it left them (SB26, SB27, SB29)", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    const deployed = await commits(JOBS);
    const save = toolbar(container).getByRole("button", { name: "Save" });
    // Nothing to save yet.
    expect(disabled(save)).toBe(true);
    await typeInto(cells(container, "task")[0]!, "Panel cutting, oak");
    expect(disabled(save)).toBe(false);
    expect(drafted(container)).toBe(1);
    // The write held on its way to e3: Saving.
    const writing = h.e3.hold((request) => request.kind === "mutate" && request.record === JOBS.name);
    await press(save);
    expect(statusLine(container)).toBe("Saving…");
    // It commits, the record's read back held on its way: Saved, confirming — the draft stays until the row reads back.
    const readBack = h.e3.hold((request) => request.kind === "read" && request.dataset === JOBS_DATASET);
    await act(async () => { writing.release(); });
    await readBack.holding;
    await settle();
    expect((await readJobs()).get("J-0001")!.task).toBe("Panel cutting, oak");
    expect(await commits(JOBS)).toEqual(["patch", ...deployed]);
    expect(statusLine(container)).toBe("Saved — reading it back…");
    expect(drafted(container)).toBe(1);
    // The rows read back: the drafts retire, and the history item says nothing.
    await act(async () => { readBack.release(); });
    await settle();
    expect(statusLine(container)).toBeUndefined();
    expect(drafted(container)).toBe(0);
    expect(tasks(container)[0]).toBe("Panel cutting, oak");
    expect(disabled(save)).toBe(true);
});

test("a Save another write overtakes on the same cell is a conflict: the draft stands over the record's new value, and Save waits until it is settled (SB28, SB29)", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    await typeInto(cells(container, "task")[0]!, "Panel cutting, maple");
    // Another write moves the same job just as Save goes: the Save's patch reaches e3 after it.
    await h.race(JOBS, () => click(toolbar(container).getByRole("button", { name: "Save" })),
        (jobs) => jobWith(jobs, "J-0001", { task: "Panel cutting, walnut" }));
    await settle();
    // Carried over to the record's new value: the task, another write's too, is a conflict; the draft's value stands.
    expect(statusLine(container)).toBeUndefined();
    expect(tasks(container)[0]).toBe("Panel cutting, maple");
    expect(drafted(container)).toBe(1);
    // Save waits aria-disabled while a conflict does, never disabled: it keeps the focus, and its tooltip says why.
    expect(toolbar(container).getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
    expect((await readJobs()).get("J-0001")!.task).toBe("Panel cutting, walnut");
});

test("sheetConflicts: a Qty typed here, then Someone else saves, is one conflict on its cell, named by the row; the Start only they changed is carried in beside it", async () => {
    const { container } = await h.mount(ex.sheetConflicts);
    const started = cells(container, "start")[0]!.textContent;
    await typeInto(cells(container, "qty")[0]!, "50");
    await press(within(container).getByRole("button", { name: "Someone else saves" }));
    const [card, ...more] = await conflictCards(container);
    expect(more).toEqual([]);
    expect(card!.item).toBe("Panel cutting");
    expect([card!.yours, card!.theirs?.split(",").slice(0, 2).join(",")]).toEqual(["Yours, 50", "Theirs, 60"]);
    // The cell wears the ring; the job's start, which only they changed, reads theirs and holds no conflict.
    expect([cells(container, "qty")[0]!.hasAttribute("data-conflict"), cells(container, "start")[0]!.hasAttribute("data-conflict")]).toEqual([true, false]);
    expect(cells(container, "start")[0]!.textContent).not.toBe(started);
    expect(toolbar(container).getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
});

test("sheetConflicts: a Start typed here, then Someone else saves, is a conflict whose choices read each date as its column writes it", async () => {
    const { container } = await h.mount(ex.sheetConflicts);
    await stepDay(cells(container, "start")[0]!, 8);
    expect(cells(container, "start")[0]!.textContent).toBe("20 Oct 26");
    await press(within(container).getByRole("button", { name: "Someone else saves" }));
    const [card, ...more] = await conflictCards(container);
    expect(more).toEqual([]);
    expect([card!.item, card!.yours, card!.theirs]).toEqual([
        "Panel cutting", "Yours, 20 Oct 26", "Theirs, 13 Oct 26, Changed since you started editing · was 12 Oct 26",
    ]);
});

test("sheetConflicts: Go to from a conflict's card notes it in the footer, its column by its header, and the note goes once the conflict is chosen", async () => {
    const { container } = await h.mount(ex.sheetConflicts);
    await typeInto(cells(container, "qty")[0]!, "50");
    await press(within(container).getByRole("button", { name: "Someone else saves" }));
    const note = () => container.querySelector('[data-slot="footerMessage"]')?.textContent ?? "";
    const [card] = await conflictCards(container);
    await press(card!.goTo());
    expect(note()).toBe(`Qty: ${editingMessages.issueConflict()}`);
    const [shown] = await conflictCards(container);
    await press(shown!.radio("source"));
    expect(note()).toBe("");
});

test("sheetConflicts: a Qty typed here, then Someone else removes Panel cutting, is a conflict of the whole job — it stands as drafted, ringed whole, the card reading what was typed against Removed — and their removal taken, the job leaves with nothing left to save", async () => {
    const { container } = await h.mount(ex.sheetConflicts);
    await typeInto(cells(container, "qty")[0]!, "70");
    await press(within(container).getByRole("button", { name: "Someone else removes Panel cutting" }));
    const [conflict, ...more] = await conflictCards(container);
    expect(more).toEqual([]);
    expect([conflict!.item, conflict!.yours, conflict!.theirs]).toEqual(["Panel cutting", "Yours, Qty: 70", "Theirs, Removed, Changed since you started editing · was Qty: 48"]);
    // The job stands as drafted, its row ringed whole, until a person chooses.
    const row = cells(container, "qty")[0]!.closest('[data-slot="row"]')!;
    expect([tasks(container)[0], cells(container, "qty")[0]!.textContent, row.hasAttribute("data-conflict")]).toEqual(["Panel cutting", "70", true]);
    expect(toolbar(container).getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
    await press(conflict!.radio("source"));
    await waitFor(() => expect(tasks(container)).toEqual(["Edge banding", "CNC routing", "Spray finish"]));
    expect(drafted(container)).toBe(0);
    expect((await h.read(ex.sheetConflictJobs)).has("J-0001")).toBe(false);
});

test("sheetConflicts: a job typed here on the blank row takes the key Someone else adds a job under; theirs heard, it goes on under the next key, the footer saying so — nothing to choose, and Save keeps both", async () => {
    const { container } = await h.mount(ex.sheetConflicts);
    await typeInto(slot(container, "main")!.querySelector('[data-slot="row"][data-blank] [data-key="task"]')!, "Sanding");
    await press(within(container).getByRole("button", { name: "Someone else adds a job" }));
    const note = () => container.querySelector('[data-slot="footerMessage"]')?.textContent ?? "";
    await waitFor(() => expect(note()).toBe("J-0005 was taken by another save — the new row is J-0006"));
    expect(container.querySelector("[data-conflicts]")).toBeNull();
    expect(tasks(container)).toEqual(["Panel cutting", "Edge banding", "CNC routing", "Spray finish", "Assembly", "Sanding"]);
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(drafted(container)).toBe(0));
    const jobs = await h.read(ex.sheetConflictJobs);
    expect([jobs.get("J-0005")!.task, jobs.get("J-0006")!.task]).toEqual(["Assembly", "Sanding"]);
});

test("a refusal keeps every draft, with its banner and the reason; a revised draft may be saved again (SB28)", async () => {
    // The edge bander is booked that week: its jobs' patch door refuses a job that bands both edges.
    const { container } = await h.mount(bookedJobs);
    await typeInto(cells(container, "task")[1]!, "Edge banding, both edges");
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    expect(banners(container)).toEqual(["rejected"]);
    const refused = slot(container, "banners")!.querySelector('[data-session-banner="rejected"]')!;
    expect(refused.textContent).toContain(editingMessages.bannerRejected());
    expect(refused.textContent).toContain("The write failed: ");
    expect(refused.textContent).toContain("the edge bander is booked that week");
    expect(statusLine(container)).toBe(editingMessages.historyStatus({ status: "rejected" }));
    expect(tasks(container)[1]).toBe("Edge banding, both edges");
    expect(drafted(container)).toBe(1);
    // The same request is never sent again: Save waits for a revision.
    expect(disabled(toolbar(container).getByRole("button", { name: "Save" }))).toBe(true);
    await typeInto(cells(container, "task")[1]!, "Edge banding, one edge");
    expect(banners(container)).toEqual([]);
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    expect((await h.read(ex.sheetBookedJobs)).get("J-0002")!.task).toBe("Edge banding, one edge");
    expect(drafted(container)).toBe(0);
});

test("with Autosave on, a refused change says why it isn't saved as long as it isn't: also once somebody else has saved another job, and after a reload. It is sent once by each page, and goes by itself once it is changed", async () => {
    const booked = ex.sheetBookedJobs, net = pageNetwork(h);
    const first = (await h.mount(bookedByItself)).container;
    const says = (container: HTMLElement) => slot(container, "banners")?.querySelector('[data-session-banner="rejected"]')?.textContent;
    const sent = () => net.sent.filter((going) => going.saves > 0).length;
    /** Whatever an automatic Save has to send goes now, and not after its pause. */
    const due = async () => { await act(async () => { flushAutosaves(); }); await settle(); };
    await typeInto(cells(first, "task")[1]!, "Edge banding, both edges");
    await waitFor(() => expect(says(first)).toContain("the edge bander is booked that week"), { timeout: 15_000 });
    // Somebody else saves another job, which the page reads
    await h.patch(booked, jobWith(await h.read(booked), "J-0003", { task: "CNC routing, blue" }));
    await waitFor(() => expect(tasks(first)).toEqual(["Panel cutting", "Edge banding, both edges", "CNC routing, blue", "Spray finish"]), { timeout: 15_000 });
    await due();
    expect([says(first)?.includes("the edge bander is booked that week"), drafted(first), sent()]).toEqual([true, 1, 1]);
    // The jobs have moved since, so Save may be pressed
    expect(disabled(toolbar(first).getByRole("button", { name: "Save" }))).toBe(false);
    for (const loads of [1, 2]) {
        net.reload();
        const { container } = await h.mount(bookedByItself);
        await waitFor(() => expect(says(container), `loaded ${loads}`).toContain("the edge bander is booked that week"), { timeout: 15_000 });
        await due();
        expect([tasks(container)[1], drafted(container), sent()], `loaded ${loads}`).toEqual(["Edge banding, both edges", 1, 1 + loads]);
        if (loads === 1) continue;
        await typeInto(cells(container, "task")[1]!, "Edge banding, one edge");
        expect(banners(container)).toEqual([]);
        await waitFor(async () => expect((await h.read(booked)).get("J-0002")!.task).toBe("Edge banding, one edge"), { timeout: 15_000 });
        await waitFor(() => expect([drafted(container), banners(container)]).toEqual([0, []]), { timeout: 15_000 });
    }
}, 90_000);

test("a write with no answer is asked about by the page itself: after ten seconds the banner says to keep the page open, with no Retry, the editing goes on, and it never writes twice (SB28)", async () => {
    const net = pageNetwork(h);
    const { container } = await h.mount(ex.sheetBasic);
    await typeInto(cells(container, "task")[2]!, "CNC routing, both faces");
    const deployed = await commits(JOBS);
    // The write reaches e3, and its answer is lost on its way back with the connection.
    net.fate = lostFromTheSave("all");
    await act(async () => { click(toolbar(container).getByRole("button", { name: "Save" })); });
    await waitFor(() => expect(banners(container)).toEqual(["noAnswer"]), { timeout: 20_000 });
    expect(slot(container, "banners")!.textContent).toContain(editingMessages.bannerNoAnswer());
    expect(statusLine(container)).toBe(editingMessages.historyStatus({ status: "applying" }));
    expect(toolbar(container).queryByRole("button", { name: editingMessages.retryRequest() })).toBeNull();
    // The write stands unanswered, and the editing goes on: Undo is there for the change it sent.
    expect(disabled(toolbar(container).getByRole("button", { name: "Undo" }))).toBe(false);
    net.fate = (_going, go) => go();
    await waitFor(() => expect(banners(container)).toEqual([]), { timeout: 15_000 });
    await settle();
    // Sent once, and asked about after that.
    expect(h.requests("mutate", JOBS.name)).toHaveLength(1);
    expect(await commits(JOBS)).toEqual(["patch", ...deployed]);
    expect(banners(container)).toEqual([]);
    expect(statusLine(container)).toBeUndefined();
    expect(drafted(container)).toBe(0);
    expect((await readJobs()).get("J-0003")!.task).toBe("CNC routing, both faces");
});

test("the record moving under pending drafts carries them over: another write's change of another job stands beside them, and Save keeps both (SB29)", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    await typeInto(cells(container, "task")[0]!, "Panel cutting, maple");
    // Another write, to another job.
    await writeJob("J-0003", { task: "CNC routing, ash" });
    expect(banners(container)).toEqual([]);
    expect(statusLine(container)).toBeUndefined();
    // The draft, over the record as it is now.
    expect(tasks(container)).toEqual(["Panel cutting, maple", "Edge banding", "CNC routing, ash", "Spray finish"]);
    expect(drafted(container)).toBe(1);
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    const jobs = await readJobs();
    expect([jobs.get("J-0001")!.task, jobs.get("J-0003")!.task]).toEqual(["Panel cutting, maple", "CNC routing, ash"]);
    expect(drafted(container)).toBe(0);
});

test("another write to another field of a drafted job is carried into the draft: the row draws both, and Save keeps both (SB29)", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    await typeInto(cells(container, "task")[0]!, "Panel cutting, maple");
    // Another write sets the same job's quantity.
    await writeJob("J-0001", { qty: some(52.0) });
    expect(banners(container)).toEqual([]);
    // The drafted row, as the record would show the draft carried over: its task, and the other write's quantity.
    expect(tasks(container)[0]).toBe("Panel cutting, maple");
    expect(cells(container, "qty")[0]!.textContent).toBe("52");
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    const job = (await readJobs()).get("J-0001")!;
    expect([job.task, job.qty]).toEqual(["Panel cutting, maple", some(52.0)]);
});

test("a commit to a record read whole confirms once its own rows read back, whatever another write did meanwhile — to another row, or to another field of its own (#1185, SB29)", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    const deployed = await commits(JOBS);
    await typeInto(cells(container, "task")[0]!, "Panel cutting, oak");
    // Right after this commit, before the sheet reads it back, another planner writes J-0003's task and J-0001's quantity.
    const readBack = h.e3.hold((request) => request.kind === "read" && request.dataset === JOBS_DATASET);
    await act(async () => { click(toolbar(container).getByRole("button", { name: "Save" })); });
    await readBack.holding;
    await patchRecord(h.e3, h.workspace, JOBS, jobWith(await readJobs(), "J-0003", { task: "CNC routing, ash" }));
    await patchRecord(h.e3, h.workspace, JOBS, jobWith(await readJobs(), "J-0001", { qty: some(52.0) }));
    await act(async () => { readBack.release(); });
    await settle();
    // Confirmed: no status line, no draft, the record as the three writes left it.
    expect(statusLine(container)).toBeUndefined();
    expect(banners(container)).toEqual([]);
    expect(drafted(container)).toBe(0);
    expect(tasks(container)).toEqual(["Panel cutting, oak", "Edge banding", "CNC routing, ash", "Spray finish"]);
    expect(cells(container, "qty")[0]!.textContent).toBe("52");
    expect(await commits(JOBS)).toEqual(["patch", "patch", "patch", ...deployed]);
    // The next edit of J-0001 begins from the record's version: its Save commits, keeping the other planner's quantity.
    await typeInto(cells(container, "task")[0]!, "Panel cutting, oak veneer");
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    expect(banners(container)).toEqual([]);
    expect((await readJobs()).get("J-0001")).toEqual({ task: "Panel cutting, oak veneer", start: some(new Date("2026-10-12T00:00:00Z")), qty: some(52.0) });
    expect(drafted(container)).toBe(0);
});

test("each week keeps its own drafts across a switch of the entry, and a remount finds them, until Save or Discard (SB17, SB30)", async () => {
    const view = await h.mount(ex.sheetWeeks);
    expect(tasks(view.container)).toEqual(["Cut the kitchen carcasses", "Band the carcass edges", "Route the door panels"]);
    await typeInto(cells(view.container, "task")[0]!, "Cut the oak carcasses");
    // Another week: its own rows, no draft of the first's.
    fireEvent.click(view.getByText("2026-W43"));
    await settle();
    expect(tasks(view.container)).toEqual(["Assemble the wardrobes", "Spray the vanity doors"]);
    expect(drafted(view.container)).toBe(0);
    await typeInto(cells(view.container, "task")[0]!, "Assemble the ash wardrobes");
    // Back: the first week's draft, as it was left.
    fireEvent.click(view.getByText("2026-W42"));
    await settle();
    expect(tasks(view.container)[0]).toBe("Cut the oak carcasses");
    expect(drafted(view.container)).toBe(1);
    // Its Save commits its own rows alone.
    await press(toolbar(view.container).getByRole("button", { name: "Save" }));
    expect((await readPlans()).get("2026-W42")!.rows[0]!.task).toBe("Cut the oak carcasses");
    expect((await readPlans()).get("2026-W43")!.rows[0]!.task).toBe("Assemble the wardrobes");
    // The other week's draft outlives the switch and a remount.
    fireEvent.click(view.getByText("2026-W43"));
    await settle();
    view.unmount();
    const again = await h.mount(ex.sheetWeeks);
    expect(tasks(again.container)[0]).toBe("Assemble the ash wardrobes");
    expect(drafted(again.container)).toBe(1);
    await press(toolbar(again.container).getByRole("button", { name: "Discard" }));
    expect(tasks(again.container)[0]).toBe("Assemble the wardrobes");
    expect(drafted(again.container)).toBe(0);
});

test("a reload keeps the drafts in this tab: the task typed and the job added are drawn as they were, still to save, and Save saves them", async () => {
    const first = await h.mount(ex.sheetBasic);
    await typeInto(cells(first.container, "task")[0]!, "Panel cutting, maple");
    // The job added, under a key minted where a UUID is — offered here, so it sorts after the four.
    offering(["J-0005"]);
    await typeInto(slot(first.container, "main")!.querySelector('[data-slot="row"][data-blank] [data-key="task"]')!, "Sanding");
    expect(drafted(first.container)).toBe(2);
    reloadPage();
    const { container } = await h.mount(ex.sheetBasic);
    await waitFor(() => expect(tasks(container)).toEqual(["Panel cutting, maple", "Edge banding", "CNC routing", "Spray finish", "Sanding"]));
    expect([drafted(container), banners(container)]).toEqual([2, []]);
    // The history starts at the drafts the reload kept: nothing to undo, everything to save.
    expect(disabled(toolbar(container).getByRole("button", { name: "Undo" }))).toBe(true);
    await press(toolbar(container).getByRole("button", { name: "Save" }));
    const saved = await readJobs();
    expect(saved.get("J-0001")!.task).toBe("Panel cutting, maple");
    expect([...saved.values()].map((job) => job.task)).toContain("Sanding");
    expect(drafted(container)).toBe(0);
});

test("a change saved after an earlier Save of it that is not known stays saved: the page loaded again before the Save is read back shows it, with nothing left to save", async () => {
    const booked = ex.sheetBookedJobs;
    const net = pageNetwork(h);
    const first = await h.mount(bookedJobs);
    // Two jobs changed in one Save, and both put back while it is on its way. It is lost there, and access to the record
    // is taken away before the page can ask about it: it is not known, with nothing left to say it of.
    await typeInto(cells(first.container, "task")[2]!, "CNC routing, both faces");
    await typeInto(cells(first.container, "task")[1]!, "Edge banding, one edge");
    let lose = () => {}; const losing = new Promise<void>((ok) => { lose = ok; });
    let gone = false;
    net.fate = async (going, go) => {
        if (going.saves > 0) { await losing; gone = true; return lost(); }
        return gone ? Response.json({ error: { type: "forbidden", message: "You do not have access to this repository" } }, { status: 403 }) : go();
    };
    await press(toolbar(first.container).getByRole("button", { name: "Save" }));
    for (let i = 0; i < 2; i++) await press(toolbar(first.container).getByRole("button", { name: "Undo" }));
    expect(drafted(first.container)).toBe(0);
    await act(async () => { lose(); });
    await waitFor(() => expect([statusLine(first.container), net.sent.some((going) => going.asks > 0)]).toEqual([undefined, true]), { timeout: 15_000 });
    net.fate = (_going, go) => go();
    await h.poll();
    // One of them changed again, the next Save is taken, and the page loaded again while the record's read back is on its way.
    await typeInto(cells(first.container, "task")[2]!, "CNC routing, both faces");
    const readBack = h.e3.hold((request) => request.kind === "read" && request.dataset === `records.${booked.name}`);
    await act(async () => { click(toolbar(first.container).getByRole("button", { name: "Save" })); });
    await readBack.holding;
    await settle();
    expect(statusLine(first.container)).toBe("Saved — reading it back…");
    net.reload();
    readBack.release();
    const { container } = await h.mount(bookedJobs);
    await waitFor(() => expect(tasks(container).slice(1, 3)).toEqual(["Edge banding", "CNC routing, both faces"]));
    expect([drafted(container), banners(container)]).toEqual([0, []]);
    expect((await h.read(booked)).get("J-0003")!.task).toBe("CNC routing, both faces");
});

test("a reload keeps a cell's text that could not be read as it was typed: drawn so, and its issue still holding Save", async () => {
    const first = await h.mount(ex.sheetBasic);
    await typeInto(cells(first.container, "qty")[0]!, "twelve");
    expect(disabled(toolbar(first.container).getByRole("button", { name: "Save" }))).toBe(true);
    // The cell as it is drawn: the text, and its issue said beside it.
    const drawn = cells(first.container, "qty")[0]!.textContent;
    expect(drawn).toContain("twelve");
    reloadPage();
    const { container } = await h.mount(ex.sheetBasic);
    await waitFor(() => expect(cells(container, "qty")[0]!.textContent).toBe(drawn));
    expect(drafted(container)).toBe(1);
    expect(disabled(toolbar(container).getByRole("button", { name: "Save" }))).toBe(true);
    expect(toolbar(container).getByRole("button", { name: "1 issue" })).toBeTruthy();
});

test("drafts are the workspace's they were made in: the same sheet over another workspace in the tab holds none of them, before a reload or after, and the first's come back to it", async () => {
    const first = await h.mount(ex.sheetBasic);
    await typeInto(cells(first.container, "task")[0]!, "Panel cutting, maple");
    expect(drafted(first.container)).toBe(1);
    first.unmount();
    // The same sheet in the same tab, over another workspace holding the same records: none of the first's drafts.
    const other = await h.e3.workspace();
    const second = await h.mount(ex.sheetBasic, { workspace: other });
    expect([drafted(second.container), tasks(second.container)[0]]).toEqual([0, "Panel cutting"]);
    second.unmount();
    // Reloaded over it: still none.
    reloadPage();
    const third = await h.mount(ex.sheetBasic, { workspace: other });
    expect(drafted(third.container)).toBe(0);
    third.unmount();
    // Reloaded over the first: its draft comes back.
    reloadPage();
    const fourth = await h.mount(ex.sheetBasic);
    await waitFor(() => expect(drafted(fourth.container)).toBe(1));
    expect(tasks(fourth.container)[0]).toBe("Panel cutting, maple");
});

test("a reload over another session's change to the same task brings the draft back as a conflict to choose", async () => {
    const first = await h.mount(ex.sheetBasic);
    await typeInto(cells(first.container, "task")[0]!, "Panel cutting, maple");
    reloadPage();
    // While the tab reloads, another session saves the same task.
    await writeJob("J-0001", { task: "Panel cutting, walnut" });
    const { container } = await h.mount(ex.sheetBasic);
    await waitFor(() => expect(banners(container)).toEqual(["conflicts"]));
    expect(tasks(container)[0]).toBe("Panel cutting, maple");
    // Save waits aria-disabled while a conflict does, never disabled: it keeps the focus, and its tooltip says why.
    expect(toolbar(container).getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
    const [card, ...more] = await conflictCards(container);
    expect(more).toEqual([]);
    expect([card!.item, card!.yours, card!.theirs]).toEqual([
        "Panel cutting, maple", "Yours, Panel cutting, maple", "Theirs, Panel cutting, walnut, Changed since you started editing · was Panel cutting",
    ]);
});

test("a conflict's card names its row as the sheet shows it — by its task — never by its key", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    await typeInto(cells(container, "qty")[0]!, "60");
    // Another write sets the same job's quantity otherwise.
    await writeJob("J-0001", { qty: some(52.0) });
    await waitFor(() => expect(banners(container)).toEqual(["conflicts"]));
    const [card, ...more] = await conflictCards(container);
    expect(more).toEqual([]);
    expect(card!.item).toBe("Panel cutting");
});

test("a job removed here that another session changed is a conflict whose card names the job by its task — never its key, though the sheet draws it no more — and reads what they changed as each column writes it; the footer's note of the removal goes once the other side is taken", async () => {
    const { container } = await h.mount(ex.sheetBasic);
    // J-0001 picked by its number and deleted.
    fireEvent.mouseDown(cells(container, "task")[0]!.closest('[data-slot="row"]')!.querySelector('[data-slot="gutter"]')!, { button: 0 });
    fireEvent.keyDown(card(container), { key: "Backspace" });
    await settle();
    expect(tasks(container)).toEqual(["Edge banding", "CNC routing", "Spray finish"]);
    const note = () => container.querySelector('[data-slot="footerMessage"]')?.textContent ?? "";
    const deleted = note();
    expect(deleted).toContain("Deleted 1");
    // Another planner moves the job a day on, and sets its quantity.
    await writeJob("J-0001", { start: some(new Date("2026-10-13T00:00:00Z")), qty: some(60.0) });
    await waitFor(() => expect(banners(container)).toEqual(["conflicts"]));
    expect(tasks(container)).toEqual(["Edge banding", "CNC routing", "Spray finish"]);
    const [conflict, ...more] = await conflictCards(container);
    expect(more).toEqual([]);
    expect([conflict!.item, conflict!.yours, conflict!.theirs]).toEqual([
        "Panel cutting", "Yours, Removed", "Theirs, Start: 13 Oct 26 · Qty: 60, Changed since you started editing · was Start: 12 Oct 26 · Qty: 48",
    ]);
    // The note of the removal stands while the removal does; their job taken, it is back and the note is gone.
    expect(note()).toBe(deleted);
    await press(conflict!.radio("source"));
    await waitFor(() => expect(tasks(container)).toEqual(["Panel cutting", "Edge banding", "CNC routing", "Spray finish"]));
    expect(note()).toBe("");
    expect(drafted(container)).toBe(0);
});
