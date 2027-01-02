/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A Save whose answer never comes, on e3 itself (#1599, #2176). A page numbers
 * its Saves of a record, and the record remembers the last number of each of
 * the last sixty-four pages that saved. So the page asks it by itself what
 * became of a Save that got no answer, until it hears: one that landed is
 * saved, whatever was written since, and never applied twice. Nobody presses
 * anything, and nothing is asked:
 *
 * - A member added here, saved, the answer lost; another page's write. They
 *   are in the crew once.
 * - A level stepped here, saved, the answer lost, and stepped back by Undo;
 *   another page's write. The Undo is a change still to save, and the next
 *   Save puts the level back.
 * - A level stepped here, saved, the answer lost; another session's write to
 *   the same level. The level is the other session's, the Save having landed
 *   first, and nothing is left to save.
 *
 * - What the Save wrote put back exactly by another session — the level
 *   stepped back down, the new member removed again — reads, where the page
 *   has its answer, as it did before the Save. The crew are read whole here:
 *   the Save is read back at what the page holds of them once it has read them
 *   since that answer (`record-runtime.ts`' `settledOf`), the row as e3 holds
 *   it — never waited on for a read that would show the Save: none ever would.
 *   (Over the crew read a window at a time: `remote-edits.dom.test.tsx`. With
 *   the Save answered at once: `put-back.dom.test.tsx`.)
 *
 * Sixteen other pages that save meanwhile change nothing of it: a record once
 * remembered its last sixteen requests alone, and refused the one before them
 * when it was sent again. Where the record really can't tell any more, more
 * than sixty-four pages on, the Save is not known, and its person's Retry looks
 * first: `page-line.dom.test.tsx`.
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
import { lostFromTheSave, otherPagesSave, pageNetwork, type PageNetwork } from "./page-network.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record": ex }, frame: 2000 });

/** The Record's rows, in order. */
const rows = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"]')];
/** The members the grid draws, by their keys. */
const ids = (c: HTMLElement) => rows(c).map((row) => row.getAttribute("data-row-id"));
/** A member's row, by their key. */
const rowOf = (c: HTMLElement, id: string) => rows(c).find((row) => row.getAttribute("data-row-id") === id)!;
/** A row's cell under a column. */
const cellOf = (row: HTMLElement, key: string) => row.querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** What a member's forklift cell says. */
const level = (c: HTMLElement, id: string) => cellOf(rowOf(c, id), "forklift").textContent;
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });
/** The Record's own Add. */
const add = (c: HTMLElement) => toolbar(c).querySelector<HTMLButtonElement>('[data-record-action="add"]')!;
/** The crew as e3 holds them now. */
const crew = () => h.read(ex.recordConflictCrew);
/** How many commits e3 holds of them. */
const commits = async () => (await h.history(ex.recordConflictCrew)).commits.length;

/** The Record, over a network that loses what the test says. */
async function mountCrew(storageKey: string): Promise<{ readonly net: PageNetwork; readonly c: HTMLElement }> {
    const net = pageNetwork(h);
    return { net, c: (await h.mount(ex.recordConflicts, { storageKey })).container };
}

/**
 * A press on an element, the primary button, let go where it was pressed — on a cell's value where the cell holds one,
 * which a press there steps (east-workspace#1915) — and what it leads to settled.
 */
async function press(el: Element): Promise<void> {
    const at = el.querySelector("[data-step-value]") ?? el;
    fireEvent.mouseDown(at, { button: 0 });
    fireEvent.mouseUp(at, { button: 0 });
    fireEvent.click(at);
    await settle();
}

/** A member's name typed, as a person types it: the ring on the name, its editor opened by the first key, Tab to commit. */
async function name(c: HTMLElement, id: string, text: string): Promise<void> {
    await press(cellOf(rowOf(c, id), "name"));
    fireEvent.keyDown(grid(c), { key: text[0]! });
    await settle();
    const input = await waitFor(() => {
        const open = cellOf(rowOf(c, id), "name").querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

/**
 * Save, with e3's answer to it lost on its way back, and everything that the page then asks of it: the write commits, and
 * the session goes on saving, with no Retry to press.
 */
async function saveWithNoAnswer(c: HTMLElement, net: PageNetwork): Promise<void> {
    const before = await commits();
    net.fate = lostFromTheSave("saves");
    await press(history(c, editingMessages.apply()));
    await waitFor(async () => expect(await commits()).toBe(before + 1), { timeout: 15_000 });
    await settle();
    expect([within(toolbar(c)).queryByRole("button", { name: editingMessages.retryRequest() }), history(c, editingMessages.apply()).getAttribute("aria-busy")]).toEqual([null, "true"]);
}

/** Another session's write: the crew as it leaves them, from the crew as e3 holds them now. */
async function theirs(change: (members: Awaited<ReturnType<typeof crew>>) => void): Promise<void> {
    const members = await crew();
    change(members);
    await h.patch(ex.recordConflictCrew, members);
}

/** Saves of other pages of this crew, each of a page of its own. */
const othersSave = (mutation: "elsewhere" | "removes", n: number) => otherPagesSave(h, ex.recordConflictCrew.name, mutation, n);

/** Nothing is lost any more, and nobody presses anything: the page hears by itself that its Save is in, and has read it back. */
async function heardByItself(c: HTMLElement, net: PageNetwork): Promise<void> {
    net.fate = (_going, go) => go();
    await waitFor(() => expect(history(c, editingMessages.apply()).getAttribute("aria-busy"), "no Save is out").toBe(null), { timeout: 10_000 });
    await settle();
    expect([
        within(toolbar(c)).queryByRole("button", { name: editingMessages.retryRequest() }),
        within(toolbar(c)).queryByRole("button", { name: editingMessages.retryRefresh() }),
        c.querySelector("[data-session-banner]"),
        c.querySelector("[data-conflicts]"),
    ]).toEqual([null, null, null, null]);
    expect(net.sent.filter((going) => going.saves > 0).length, "sent once").toBe(1);
}

/** And the Record is at rest, with nothing left to save. */
async function toRest(c: HTMLElement, net: PageNetwork): Promise<void> {
    await heardByItself(c, net);
    expect(history(c, editingMessages.discard()).disabled, "nothing is left to save").toBe(true);
}

/** Who saves while the Save has no answer: one other page, and as many as a record once remembered requests. */
const others = [["another page removes A. Morgan", 1], ["sixteen other pages save, the first of them removing A. Morgan", 16]] as const;

test.each(others)("recordConflicts: a member added here is saved and no answer comes; %s — the page finds out by itself, and the member is in the crew once, under the key they were added under, with nothing asked and nothing left to save", async (_who, n) => {
    const { net, c } = await mountCrew("record-unanswered-added");
    await press(add(c));
    await name(c, "C-004", "E. Novak");
    await saveWithNoAnswer(c, net);
    // It landed: e3 holds the member, and the Record does not know.
    expect((await crew()).get("C-004")).toEqual({ name: "E. Novak", inducted: false, forklift: "0" });
    await othersSave("removes", n);
    const before = await commits();
    await toRest(c, net);
    expect(ids(c)).toEqual(["C-002", "C-003", "C-004"]);
    const held = await crew();
    expect([[...held.keys()], held.get("C-004")]).toEqual([["C-002", "C-003", "C-004"], { name: "E. Novak", inducted: false, forklift: "0" }]);
    // Asked about, never applied again: the question committed nothing.
    expect(await commits()).toBe(before);
}, 60_000);

test.each(others)("recordConflicts: a level stepped here is saved and no answer comes, then stepped back by Undo; %s — the page finds out by itself: the Undo is a change still to save, nothing is asked, and Save puts the level back", async (_who, n) => {
    const { net, c } = await mountCrew("record-unanswered-undone");
    const began = (await crew()).get("C-002")!.forklift;
    await press(cellOf(rowOf(c, "C-002"), "forklift"));
    await saveWithNoAnswer(c, net);
    const landed = (await crew()).get("C-002")!.forklift;
    expect(landed).not.toBe(began);
    await press(history(c, "Undo"));
    await othersSave("removes", n);
    await heardByItself(c, net);
    // The level is there as the Save left it, so the Undo is a change from that.
    expect([history(c, editingMessages.apply()).disabled, (await crew()).get("C-002")!.forklift], "the Undo is there to save").toEqual([false, landed]);
    await press(history(c, editingMessages.apply()));
    await waitFor(() => expect(history(c, editingMessages.discard()).disabled, "nothing is left to save").toBe(true), { timeout: 10_000 });
    expect((await crew()).get("C-002")!.forklift).toBe(began);
}, 60_000);

test("recordConflicts: a level stepped here is saved and no answer comes; another session sets the same level — the page finds out by itself: nothing is asked, the level is the other session's, and nothing is left to save", async () => {
    const { net, c } = await mountCrew("record-unanswered-overwritten");
    // What a Competent member's cell says: A. Morgan's.
    const competent = level(c, "C-001");
    await press(cellOf(rowOf(c, "C-002"), "forklift"));
    await saveWithNoAnswer(c, net);
    const landed = (await crew()).get("C-002")!.forklift;
    expect(landed).not.toBe("2");
    // Another session, having read the level the Save left, sets it to Competent.
    await theirs((members) => { members.set("C-002", { ...members.get("C-002")!, forklift: "2" }); });
    await toRest(c, net);
    expect([level(c, "C-002"), (await crew()).get("C-002")!.forklift]).toEqual([competent, "2"]);
}, 60_000);

test("recordConflicts: a level stepped here is saved and no answer comes; another page steps it back down to where it began — the Save is read back once the page has read the crew since e3's answer, the level as it was before the Save: never left saving, nothing asked, nothing left to save", async () => {
    const { net, c } = await mountCrew("record-unanswered-put-back");
    const [began, said] = [(await crew()).get("C-002")!.forklift, level(c, "C-002")];
    await press(cellOf(rowOf(c, "C-002"), "forklift"));
    await saveWithNoAnswer(c, net);
    expect((await crew()).get("C-002")!.forklift).not.toBe(began);
    // Every level a step down: B. Ellis's is back where it began, exactly.
    await othersSave("elsewhere", 1);
    expect((await crew()).get("C-002")!.forklift).toBe(began);
    await toRest(c, net);
    expect([level(c, "C-002"), (await crew()).get("C-002")!.forklift]).toEqual([said, began]);
}, 60_000);

test("recordConflicts: a member added here is saved and no answer comes; another session removes them again — the Save is read back with the member gone, as e3 holds the crew: never left saving, and never added again", async () => {
    const { net, c } = await mountCrew("record-unanswered-removed-again");
    await press(add(c));
    await name(c, "C-004", "E. Novak");
    await saveWithNoAnswer(c, net);
    expect((await crew()).has("C-004")).toBe(true);
    await theirs((members) => { members.delete("C-004"); });
    const before = await commits();
    await toRest(c, net);
    expect([ids(c), [...(await crew()).keys()]]).toEqual([["C-001", "C-002", "C-003"], ["C-001", "C-002", "C-003"]]);
    expect(await commits()).toBe(before);
}, 60_000);
