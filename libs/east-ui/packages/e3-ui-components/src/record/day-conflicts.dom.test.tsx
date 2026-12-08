/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A conflict ringed on a cell from data (east-workspace#1915, B3), over a
 * crew's planned hours on e3 itself (`recordDayPicker`), each test a workspace
 * of its own. The plan holds its hours by day — a list of a day, a machine and
 * the hours — so a conflict stands at an item of the list, which names neither
 * the machine's column nor the day that shows it. The Record's own reads say
 * both: the cells from data that read otherwise once the other side is taken
 * wear the ring at the Record's day, and at any other day no cell does. The
 * card's Go to on a conflict that stands at another day asks the page for that
 * day, and the cell is ringed once the Record reads it there. Folded, the
 * group's stand-in wears the conflict at its day; hidden, the rail's chip says
 * it; and Go to unfolds the group, or shows the column, as it does for any
 * other place. A ringed cell says the conflict on hover, in the words the
 * Issues list says one in. The conflict's card says where it is as the grid does: the
 * line, the machine and the day as the picker writes it — ending `not shown`
 * at another day, its link naming the day to go to — where a column outside
 * the family keeps the label it had.
 *
 * On the page made to raise it by hand (`recordDayConflicts`), the example's
 * button saves another person's change — an hour more on every crew member's
 * Monday — through the crew's own door: typed at Monday first, it is that
 * conflict; typed at another day, it combines with theirs, nothing to choose.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArrayType, DateTimeType, StringType, decodeBeast2For, equalFor, printFor } from "@elaraai/east";
import { StateRuntime, editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-day";
import { conflictCards } from "../e3-web-mount.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-day": ex }, frame: 2000 });
const dayEqual = equalFor(DateTimeType);
const keyEqual = equalFor(StringType);
const decodeDay = decodeBeast2For(DateTimeType);
const printDay = printFor(DateTimeType);

/** The Monday the example's page opens on, at UTC midnight. */
const MONDAY = new Date("2026-11-30T00:00:00Z");
/** The day after it. */
const TUESDAY = new Date("2026-12-01T00:00:00Z");

/** The frame's toolbar. */
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** The day picker's item in the toolbar. */
const picker = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>('[data-toolbar-item="record-day"]')!;
/** What the picker's trigger reads: the day shown. */
const shown = (c: HTMLElement) => picker(c).querySelector("[data-time-trigger] [data-time-label]")?.textContent;
/** One of the picker's arrows. */
const arrow = (c: HTMLElement, name: "Previous day" | "Next day") => within(picker(c)).getByRole<HTMLButtonElement>("button", { name });
/** A crew member's row, by their key. */
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
/** A crew member's cell, by their key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** The columns whose cells wear the conflict's ring on a crew member's row, by their keys, in the grid's order. */
const ringed = (c: HTMLElement, id: string) => [...rowOf(c, id).querySelectorAll<HTMLElement>('[data-slot="cell"][data-conflict]')].map((at) => at.getAttribute("data-key"));
/** The hours a machine's cell holds on a crew member's row, as its figure reads; `""` for none. */
const hours = (c: HTMLElement, id: string, machine: string) => cell(c, id, `planned:${machine}`).querySelector("[data-num]")?.textContent ?? "";
/** What a crew member's cell says on hover. */
const says = (c: HTMLElement, id: string, key: string) => cell(c, id, key).getAttribute("title");
/** The cell the ring is on. */
const active = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-slot="cell"][data-active]');
/** Where the ring is: its row's key and its cell's. */
const ring = (c: HTMLElement) => [active(c)?.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active(c)?.getAttribute("data-key")];
/** A group's label in the grid's group row: what folds it. */
const label = (c: HTMLElement, group: string) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="groupLabel"]')].find((at) => at.textContent === group)!;
/** A crew member's cell standing in for a folded group, by the group's id — its first column's key; `null` while the group is open. */
const stand = (c: HTMLElement, id: string, group: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-fold="${group}"]`);
/** Whether a stand-in wears the conflict's ring, and its title. */
const standSays = (at: Element | null) => [at?.hasAttribute("data-conflict"), at?.getAttribute("title")];
/** The Columns pane: the frame's start pane. */
const pane = (c: HTMLElement) => slot(c, "start")!;
/** A column's row of the pane, by its header. */
const columnRow = (c: HTMLElement, header: string) =>
    [...pane(c).querySelectorAll<HTMLElement>("[data-record-columns-list] [data-record-columns-row]")].find((row) => row.textContent === header)!;
/** A row's eye. */
const eyeOf = (row: Element) => row.querySelector<HTMLElement>("[data-record-columns-eye]")!;
/** The rail's chip while columns are hidden; `null` while none is. */
const chip = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>("[data-record-columns-chip]");
/** What the chip says: its words — its flag apart — its flag, and its name. */
const chipSays = (c: HTMLElement) => {
    const at = chip(c);
    return at === null ? null : [at.firstElementChild!.textContent, at.querySelector("[data-chip-flag]")?.textContent, at.getAttribute("aria-label")];
};
/** The grid's columns, by their headers, in order. */
const headers = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="headerCell"]')].map((at) => at.getAttribute("title"));
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Whether the picker's trigger carries the dot of an unsaved change at a day not shown. */
const pending = (c: HTMLElement) => picker(c).querySelector("[data-time-pending]") !== null;
/**
 * What the conflicts popover's first card says of where its conflict is: its label as written (its voice sets it in
 * capitals), the part of it said in the warning's ink, and its link's words.
 */
const cardSays = () => {
    const card = document.querySelector<HTMLElement>("[data-conflict-card]");
    const said = card?.querySelector("[data-conflict-label]");
    return [said?.textContent, said?.querySelector("[data-not-shown]")?.textContent, card?.querySelector("[data-conflict-go]")?.textContent];
};
/** The conflicts page's button, which saves another person's change: an hour more on every crew member's Monday. */
const someoneElse = (c: HTMLElement) => within(c).getByRole<HTMLButtonElement>("button", { name: "Someone else saves" });
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });
const PlanType = ArrayType(ex.Planned);
const planEqual = equalFor(PlanType);
const printPlan = printFor(PlanType);
/** A crew member's plan on the conflicts page, as e3 holds it now. */
const heldPlan = async (id: string) => (await h.read(ex.recordDayConflictCrew)).get(id)!.planned;

/** A press on a control, and what it leads to settled. */
async function press(node: Element) {
    await act(async () => { fireEvent.click(node); });
    await settle();
}

/** A press on a part of the grid or a pane, the primary button, and what it leads to settled. */
async function pick(node: Element) {
    fireEvent.mouseDown(node, { button: 0 });
    fireEvent.click(node);
    await settle();
}

/** That the page keeps a day: what its State holds, as `onDayChange` wrote it. */
function expectPageDay(at: Date) {
    const bytes = StateRuntime.getStore().read("record_day_picker_day");
    expect(bytes, "the page's day was never written").toBeDefined();
    const day = decodeDay(bytes!);
    expect(dayEqual(day, at), printDay(day)).toBe(true);
}

/** A crew member's hours on a machine, typed into its cell and committed with ⇥. */
async function typeHours(c: HTMLElement, id: string, machine: string, text: string) {
    const key = `planned:${machine}`;
    const at = cell(c, id, key);
    fireEvent.mouseDown(at, { button: 0 });
    fireEvent.click(at);
    await settle();
    fireEvent.keyDown(grid(c), { key: text[0]! });
    await settle();
    const input = await waitFor(() => {
        const open = cell(c, id, key).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

/** A crew member's name typed in Details, where the Record edits a title: their name's cell picked, its field's text replaced, ⏎ to commit. */
async function rename(c: HTMLElement, id: string, text: string) {
    await pick(cell(c, id, "name"));
    const field = await waitFor(() => {
        const open = slot(c, "end")?.querySelector<HTMLInputElement>('[data-field="name"] input') ?? null;
        expect(open).not.toBeNull();
        return open!;
    });
    const user = userEvent.setup();
    await user.clear(field);
    await user.type(field, `${text}{Enter}`);
    await settle();
}

/**
 * Another session's save of a crew member's hours on a machine on a day: the plan as e3 holds it, that entry's hours
 * changed, committed through the crew's patch door.
 */
async function theySet(id: string, machine: string, day: Date, to: number) {
    const crew = await h.read(ex.recordDayCrew);
    const member = crew.get(id)!;
    crew.set(id, { ...member, planned: member.planned.map((entry) => (keyEqual(entry.machine, machine) && dayEqual(entry.day, day) ? { ...entry, hours: to } : entry)) });
    await h.patch(ex.recordDayCrew, crew);
}

/** Another session's save of a crew member's name, committed through the crew's patch door. */
async function theyName(id: string, to: string) {
    const crew = await h.read(ex.recordDayCrew);
    crew.set(id, { ...crew.get(id)!, name: to });
    await h.patch(ex.recordDayCrew, crew);
}

/** A. Morgan's Monday hours on Press A changed here to 9 and by another session to 7: a conflict at an item of their plan. */
async function conflictOnMonday(c: HTMLElement) {
    await typeHours(c, "C-001", "M-10", "9");
    await theySet("C-001", "M-10", MONDAY, 7.0);
    await waitFor(() => expect(c.querySelector("[data-conflicts]")).not.toBeNull());
    await settle();
}

/** Presses Save and waits until nothing is left to save. */
async function save(c: HTMLElement) {
    await press(history(c, editingMessages.apply()));
    await waitFor(() => expect(history(c, editingMessages.discard()).disabled).toBe(true), { timeout: 5_000 });
    await settle();
}

describe("a conflict ringed on a cell from data (east-workspace#1915, B3)", () => {
    test("a conflict inside a field that holds its values by day rings the cell from data it changes at the Record's day, and no other; at another day it rings no cell, and back at its day the cell again (B3-1, B3-2)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-conflicts-ring" });
        await conflictOnMonday(c);
        // Monday, the day both changed: Press A's cell alone, the draft standing in it; the row's edge wears nothing.
        expect([shown(c), hours(c, "C-001", "M-10"), ringed(c, "C-001"), rowOf(c, "C-001").hasAttribute("data-conflict")])
            .toEqual(["Mon, Nov 30, 2026", "9", ["planned:M-10"], false]);
        expect([ringed(c, "C-002"), ringed(c, "C-003")]).toEqual([[], []]);
        // The ringed cell says why on hover, as the Issues list words a conflict; the cell beside it, drafted by neither, does not.
        expect([says(c, "C-001", "planned:M-10"), says(c, "C-001", "planned:M-11") === editingMessages.issueConflict()])
            .toEqual([editingMessages.issueConflict(), false]);
        // Tuesday: Press A reads Tuesday's 8, which neither changed — no cell is ringed, the row still drafted, and the cell
        // says nothing of a conflict.
        await press(arrow(c, "Next day"));
        expect([shown(c), hours(c, "C-001", "M-10"), ringed(c, "C-001"), rowOf(c, "C-001").hasAttribute("data-draft")])
            .toEqual(["Tue, Dec 1, 2026", "8", [], true]);
        expect(says(c, "C-001", "planned:M-10") === editingMessages.issueConflict()).toBe(false);
        // Back at Monday the cell is ringed again.
        await press(arrow(c, "Previous day"));
        expect([shown(c), ringed(c, "C-001")]).toEqual(["Mon, Nov 30, 2026", ["planned:M-10"]]);
    });

    test("Go to on a conflict that stands at a day not shown asks the page for its day; there the cell is ringed and holds the ring — and at its own day Go to goes to the cell, the day where it is (B3-5)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-conflicts-goto" });
        await conflictOnMonday(c);
        await press(arrow(c, "Next day"));
        expect([shown(c), ringed(c, "C-001")]).toEqual(["Tue, Dec 1, 2026", []]);
        const [card] = await conflictCards(c);
        await press(card!.goTo());
        await waitFor(() => expect(ring(c)).toEqual(["C-001", "planned:M-10"]));
        expectPageDay(MONDAY);
        expect([shown(c), ringed(c, "C-001"), hours(c, "C-001", "M-10")]).toEqual(["Mon, Nov 30, 2026", ["planned:M-10"], "9"]);
        // At its own day: the ring taken elsewhere, Go to brings it back to the cell and moves no day.
        await pick(cell(c, "C-002", "name"));
        expect(ring(c)).toEqual(["C-002", "name"]);
        const [again] = await conflictCards(c);
        await press(again!.goTo());
        await waitFor(() => expect(ring(c)).toEqual(["C-001", "planned:M-10"]));
        expect(shown(c)).toBe("Mon, Nov 30, 2026");
    });

    test("under a folded group the stand-in's cell wears the conflict at its day and none at another; Go to from another day moves the day, unfolds the group and rings the cell (B3-7, B3-8)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-conflicts-fold" });
        await conflictOnMonday(c);
        await pick(label(c, "Assembly"));
        // Monday: A. Morgan's stand-in for Assembly wears it; B. Ellis's wears nothing.
        expect([standSays(stand(c, "C-001", "planned:M-10")), standSays(stand(c, "C-002", "planned:M-10"))[0]])
            .toEqual([[true, "Assembly · 1 unsaved · 1 conflict"], false]);
        // Tuesday: no cell behind it reads the conflict, so it wears none.
        await press(arrow(c, "Next day"));
        expect(standSays(stand(c, "C-001", "planned:M-10"))[0]).toBe(false);
        // Go to: Monday again, the group unfolded, the cell ringed.
        const [card] = await conflictCards(c);
        await press(card!.goTo());
        await waitFor(() => expect(ring(c)).toEqual(["C-001", "planned:M-10"]));
        expect([shown(c), stand(c, "C-001", "planned:M-10"), ringed(c, "C-001")]).toEqual(["Mon, Nov 30, 2026", null, ["planned:M-10"]]);
    });

    test("in a hidden column the rail's chip says the conflict at its day and none at another; Go to shows the column and rings the cell (B3-7, B3-8)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-conflicts-hidden" });
        await conflictOnMonday(c);
        await pick(within(pane(c)).getByRole("button", { name: "Expand Columns" }));
        await pick(eyeOf(columnRow(c, "Press A")));
        await pick(within(pane(c)).getByRole("button", { name: "Collapse Columns" }));
        expect([headers(c).includes("Press A"), chipSays(c)]).toEqual([false, ["1 hidden", "·1 conflict", "1 column hidden, 1 conflict, open the Columns pane"]]);
        // Tuesday: the hidden column reads none of it.
        await press(arrow(c, "Next day"));
        expect(chipSays(c)).toEqual(["1 hidden", undefined, "1 column hidden, open the Columns pane"]);
        // Go to: Monday again, the column shown, the cell ringed, no column hidden.
        const [card] = await conflictCards(c);
        await press(card!.goTo());
        await waitFor(() => expect(ring(c)).toEqual(["C-001", "planned:M-10"]));
        expect([shown(c), headers(c).includes("Press A"), chip(c), ringed(c, "C-001")]).toEqual(["Mon, Nov 30, 2026", true, null, ["planned:M-10"]]);
    });

    test("the card says where the conflict is as the grid does — the line, the machine, the day as the picker writes it; at another day the label ends `not shown`, the link names the day and the picker carries its dot; Go to there puts both back (B3-3, B3-4, B3-5, B3-6)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-conflicts-card" });
        await conflictOnMonday(c);
        // Monday, the day shown: the group's label, the column's, the day — no field's stored name, no key — and Go to.
        const [card] = await conflictCards(c);
        expect(cardSays()).toEqual(["Assembly · Press A · Mon, Nov 30, 2026", undefined, "Go to"]);
        // The row's name alone — no step of the plan's list after it — and both sides as they read.
        expect([card!.item, card!.yours, card!.theirs]).toEqual(["A. Morgan", "Yours, 9", "Theirs, 7, Changed since you started editing · was 6"]);
        // Tuesday: the conflict stands at Monday still, which the label says, then that it is not shown; the link names the day.
        await press(arrow(c, "Next day"));
        await conflictCards(c);
        expect(cardSays()).toEqual(["Assembly · Press A · Mon, Nov 30, 2026 · not shown", "not shown", "Go to Nov 30"]);
        expect([shown(c), pending(c), ringed(c, "C-001")]).toEqual(["Tue, Dec 1, 2026", true, []]);
        // Go to: Monday again, the cell ringed, the label and the link as at its own day.
        const [there] = await conflictCards(c);
        await press(there!.goTo());
        await waitFor(() => expect(ring(c)).toEqual(["C-001", "planned:M-10"]));
        await conflictCards(c);
        expect([shown(c), ...cardSays()]).toEqual(["Mon, Nov 30, 2026", "Assembly · Press A · Mon, Nov 30, 2026", undefined, "Go to"]);
    });

    test("with no day picker the card names the place and its day, and its link stays Go to (B3 decisions)", async () => {
        const { container: c } = await h.mount(ex.recordPlannedHours, { storageKey: "record-day-conflicts-no-picker" });
        await conflictOnMonday(c);
        await conflictCards(c);
        expect([toolbar(c).querySelector('[data-toolbar-item="record-day"]'), ringed(c, "C-001"), ...cardSays()])
            .toEqual([null, ["planned:M-10"], "Assembly · Press A · Mon, Nov 30, 2026", undefined, "Go to"]);
    });

    test("a conflict in a column outside the family keeps its label and its Go to at every day, and rings its cell at each (B3 decisions, B3-6)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-conflicts-plain" });
        await rename(c, "C-002", "B. Ellison");
        await theyName("C-002", "Bea Ellis");
        await waitFor(() => expect(c.querySelector("[data-conflicts]")).not.toBeNull());
        await settle();
        await conflictCards(c);
        expect([ringed(c, "C-002"), ...cardSays()]).toEqual([["name"], "Name", undefined, "Go to"]);
        // A ringed cell outside the family says the conflict on hover too.
        expect(says(c, "C-002", "name")).toBe(editingMessages.issueConflict());
        await press(arrow(c, "Next day"));
        await conflictCards(c);
        expect([shown(c), ringed(c, "C-002"), ...cardSays()]).toEqual(["Tue, Dec 1, 2026", ["name"], "Name", undefined, "Go to"]);
    });

    test("on the page made to raise it by hand: A. Morgan's Monday hours on Press A typed, then Someone else saves — an hour more on every member's Monday, through the crew's own door — rings that cell at Monday, saying why, while Press B, changed by them alone, reads theirs; the card says both sides and where; at Tuesday no cell is ringed, the label ends `not shown`, and Go to goes back (B3-1 to B3-6)", async () => {
        const { container: c } = await h.mount(ex.recordDayConflicts, { storageKey: "record-day-conflicts-example" });
        await typeHours(c, "C-001", "M-10", "9");
        await press(someoneElse(c));
        await waitFor(() => expect(c.querySelector("[data-conflicts]")).not.toBeNull());
        await settle();
        // Their save is e3's: an hour more on each Monday entry, A. Morgan's and B. Ellis's; Tuesday's as it was.
        const [morgan, ellis] = [await heldPlan("C-001"), await heldPlan("C-002")];
        expect([
            planEqual(morgan, [{ day: MONDAY, machine: "M-10", hours: 7.0 }, { day: MONDAY, machine: "M-11", hours: 3.0 }, { day: TUESDAY, machine: "M-10", hours: 8.0 }]),
            planEqual(ellis, [{ day: MONDAY, machine: "M-20", hours: 8.5 }]),
        ], `${printPlan(morgan)} ${printPlan(ellis)}`).toEqual([true, true]);
        // Monday: Press A's cell alone ringed, the draft standing in it, and it says why; Press B reads theirs.
        expect([shown(c), hours(c, "C-001", "M-10"), ringed(c, "C-001"), says(c, "C-001", "planned:M-10"), hours(c, "C-001", "M-11")])
            .toEqual(["Mon, Nov 30, 2026", "9", ["planned:M-10"], editingMessages.issueConflict(), "3"]);
        expect([hours(c, "C-002", "M-20"), ringed(c, "C-002"), ringed(c, "C-003")]).toEqual(["8.5", [], []]);
        const [card, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        expect([card!.item, card!.yours, card!.theirs, ...cardSays()])
            .toEqual(["A. Morgan", "Yours, 9", "Theirs, 7, Changed since you started editing · was 6", "Assembly · Press A · Mon, Nov 30, 2026", undefined, "Go to"]);
        // Tuesday: no cell ringed; the label ends `not shown` and the link names the day, which Go to goes back to.
        await press(arrow(c, "Next day"));
        await conflictCards(c);
        expect([shown(c), ringed(c, "C-001"), ...cardSays()])
            .toEqual(["Tue, Dec 1, 2026", [], "Assembly · Press A · Mon, Nov 30, 2026 · not shown", "not shown", "Go to Nov 30"]);
        const [there] = await conflictCards(c);
        await press(there!.goTo());
        await waitFor(() => expect(ring(c)).toEqual(["C-001", "planned:M-10"]));
        expect([shown(c), ringed(c, "C-001")]).toEqual(["Mon, Nov 30, 2026", ["planned:M-10"]]);
    });

    test("on the page made to raise it by hand, an edit at another day combines with Someone else saves: nothing to choose, Monday reading theirs while Tuesday keeps yours, and Save writes both", async () => {
        const { container: c } = await h.mount(ex.recordDayConflicts, { storageKey: "record-day-conflicts-example-combined" });
        await press(arrow(c, "Next day"));
        await typeHours(c, "C-001", "M-10", "10");
        await press(someoneElse(c));
        // Monday reads their save beside the change waiting at Tuesday: nothing is ringed, nothing to choose.
        await press(arrow(c, "Previous day"));
        await waitFor(() => expect(hours(c, "C-001", "M-10")).toBe("7"));
        expect([c.querySelector("[data-conflicts]"), ringed(c, "C-001"), hours(c, "C-001", "M-11"), pending(c)]).toEqual([null, [], "3", true]);
        await press(arrow(c, "Next day"));
        expect([shown(c), hours(c, "C-001", "M-10")]).toEqual(["Tue, Dec 1, 2026", "10"]);
        await save(c);
        const morgan = await heldPlan("C-001");
        expect(planEqual(morgan, [{ day: MONDAY, machine: "M-10", hours: 7.0 }, { day: MONDAY, machine: "M-11", hours: 3.0 }, { day: TUESDAY, machine: "M-10", hours: 10.0 }]), printPlan(morgan)).toBe(true);
    });
});
