/** @jsxImportSource @elaraai/east-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * What a person sees of a page's Saves of a record (east-workspace#2176, #2168), on a mounted page over e3 itself: a
 * builder's Save, and buttons, with the connection, the sign-in and the answers lost as the test says.
 */

import { expect, test, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ArrayType, East, NullType, StringType, VariantType, example, variant } from "@elaraai/east";
import { Box, Button, HStack, Match, Reactive, Stat, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import { editingMessages } from "@elaraai/east-ui-components";
import { flushAutosaves } from "@elaraai/east-ui-components/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record";
import * as bound from "@elaraai/e3-ui/examples/bind/record/record";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
import { lost, lostFromTheSave, otherPagesSave, pageNetwork, type PageNetwork } from "./page-network.test-utils.js";
import { pageLine } from "../platform/record-lines.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record": ex, "bind/record/record": bound }, frame: 2000 });
const NO_ANSWER = "No answer yet. Keep this page open.", LOOK = "Look at the record, and press again only if it isn't there.";

// ---- a builder's Save --------------------------------------------------------------------------------------------

const rows = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"]')];
const ids = (c: HTMLElement) => rows(c).map((row) => row.getAttribute("data-row-id"));
const cell = (c: HTMLElement, id: string, key: string) => rows(c).find((row) => row.getAttribute("data-row-id") === id)!.querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const button = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).queryByRole<HTMLButtonElement>("button", { name });
const save = (c: HTMLElement) => button(c, editingMessages.apply())!;
const banner = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-session-banner]");
const crew = () => h.read(ex.recordConflictCrew);
const commits = async () => (await h.history(ex.recordConflictCrew)).commits.filter((commit) => commit.mutation === "patch").length;

async function press(el: Element): Promise<void> {
    const at = el.querySelector("[data-step-value]") ?? el;
    fireEvent.mouseDown(at, { button: 0 }); fireEvent.mouseUp(at, { button: 0 }); fireEvent.click(at);
    await settle();
}
/** B. Ellis's level stepped: one change to save. */
const step = (c: HTMLElement) => press(cell(c, "C-002", "forklift"));
/** A member added, and their name typed. */
async function novak(c: HTMLElement): Promise<void> {
    await press(slot(c, "toolbar")!.querySelector('[data-record-action="add"]')!);
    await press(cell(c, "C-004", "name"));
    fireEvent.keyDown(c.querySelector('[data-record] [role="grid"]')!, { key: "E" });
    await settle();
    const input = await waitFor(() => {
        const open = cell(c, "C-004", "name").querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: "E. Novak" } }); await settle();
    fireEvent.keyDown(input, { key: "Tab" }); await settle();
}
/** Nothing left to save, no Save out, no banner. */
const atRest = (c: HTMLElement) => waitFor(() => expect([button(c, editingMessages.discard())!.disabled, save(c)?.getAttribute("aria-busy"), banner(c)?.textContent]).toEqual([true, null, undefined]), { timeout: 20_000 });
/** What the page says where a Save is not in: its banner, that its changes are there, that Save is on, and its bar's words. */
const notSaved = (c: HTMLElement) => ({ banner: banner(c)?.textContent, drafts: !button(c, editingMessages.discard())!.disabled, save: !save(c).disabled, flagged: slot(c, "toolbar")!.textContent?.includes("flagged") });
const mountCrew = async (net: PageNetwork) => { void net; return (await h.mount(ex.recordConflicts, { storageKey: "page-line" })).container; };

test("no connection as Save is pressed: it says so, the change stays and Save stays on; with the connection back, a press saves it once", async () => {
    const net = pageNetwork(h), c = await mountCrew(net), before = await commits();
    await step(c);
    net.fate = async () => lost();
    await press(save(c));
    // No Autosave sends it once the connection is back: its person does
    await waitFor(() => expect(banner(c)?.textContent).toBe("Not savedNo connection. Your changes are still here: press Save."), { timeout: 15_000 });
    expect(notSaved(c)).toMatchObject({ drafts: true, save: true, flagged: false });
    net.fate = (_going, go) => go();
    await press(save(c));
    await atRest(c);
    expect(await commits() - before).toBe(1);
}, 60_000);

test("nobody is signed in: it says so, the change stays and Save stays on; signed in again, a press saves it once", async () => {
    const net = pageNetwork(h), c = await mountCrew(net), before = await commits();
    await step(c);
    net.fate = async () => new Response(null, { status: 401 });
    await press(save(c));
    await waitFor(() => expect(banner(c)?.textContent).toBe("Not savedYou are signed out. Your changes are still here: press Save."), { timeout: 15_000 });
    expect(notSaved(c)).toMatchObject({ drafts: true, save: true, flagged: false });
    net.fate = (_going, go) => go();
    await press(save(c));
    await atRest(c);
    expect(await commits() - before).toBe(1);
}, 60_000);

test("a Save is in, its answer lost with the connection: after ten seconds the banner says to keep the page open, with nothing to press; with the connection back the page finds out by itself", async () => {
    const net = pageNetwork(h), c = await mountCrew(net), before = await commits();
    await step(c);
    net.fate = lostFromTheSave("all");
    await press(save(c));
    await waitFor(() => expect(banner(c)?.textContent).toContain(NO_ANSWER), { timeout: 20_000 });
    expect([banner(c)!.querySelector("button"), button(c, editingMessages.retryRequest()), save(c).getAttribute("aria-busy")]).toEqual([null, null, "true"]);
    net.fate = (_going, go) => go();
    await atRest(c);
    expect([await commits() - before, net.sent.filter((going) => going.saves > 0).length]).toEqual([1, 1]);
}, 60_000);

test("a Save is in, its answer lost, twenty others save, and the page is loaded again: the builder asks for it by its id, and it is in once", async () => {
    const net = pageNetwork(h), c = await mountCrew(net), before = await commits();
    await novak(c);
    net.fate = lostFromTheSave("all");
    await press(save(c));
    await waitFor(async () => expect((await crew()).get("C-004")?.name).toBe("E. Novak"), { timeout: 10_000 });
    await otherPagesSave(h, ex.recordConflictCrew.name, "removes", 20);
    net.fate = (_going, go) => go();
    net.reload();
    const again = await mountCrew(net);
    await atRest(again);
    expect([await commits() - before, net.sent.filter((going) => going.saves > 0).length, [...(await crew()).keys()], ids(again)]).toEqual([1, 1, ["C-002", "C-003", "C-004"], ["C-002", "C-003", "C-004"]]);
}, 90_000);

test("a new member's Save is in, its answer lost, and sixty-six other pages save: it is not known, which the builder takes for a Save without an answer; Retry compares, and the member is there once", async () => {
    const net = pageNetwork(h), c = await mountCrew(net), before = await commits();
    await novak(c);
    net.fate = lostFromTheSave("saves");
    await press(save(c));
    await waitFor(async () => expect((await crew()).get("C-004")?.name).toBe("E. Novak"), { timeout: 10_000 });
    await otherPagesSave(h, ex.recordConflictCrew.name, "removes", 66);
    net.fate = (_going, go) => go();
    await waitFor(() => expect(banner(c)?.getAttribute("data-session-banner")).toBe("unknown"), { timeout: 20_000 });
    expect(banner(c)!.textContent).toContain("Not known whether this was saved");
    await press(button(c, editingMessages.retryRequest())!);
    await atRest(c);
    expect([await commits() - before, ids(c), [...(await crew()).keys()]]).toEqual([1, ["C-002", "C-003", "C-004"], ["C-002", "C-003", "C-004"]]);
}, 90_000);

const NO_ACCESS = "You do not have access to this repository", NOT_KNOWN = "Not known whether this was saved. Retry checks the record first.";
/** The host's no to somebody who may not open the record, in its own words. */
const noAccess = async () => Response.json({ error: { type: "forbidden", message: NO_ACCESS } }, { status: 403 });
/** The same crew a window at a time: the page follows their record's hash, and never reads it whole. */
const windowedCrew = example({
    keywords: ["Record", "Data.bindPaged", "window"],
    description: "The crew of the conflicts example, read a window at a time",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const members = $.let(Record.bind(ex.recordConflictCrew, ["patch"]));
            const page = $.let(Data.bindPaged(ex.recordConflictCrew));
            const levels = $.let(["0", "1", "2"], ArrayType(StringType));
            return (
                <Box height="360px">
                    <Record
                        record={members}
                        window={page}
                        title="Crew"
                        noun={{ singular: "crew member", plural: "crew members" }}
                        edits={{ insertRows: false }}
                        registers={{ levels: Record.register.members(levels, { kind: "level", key: l => l, label: l => l }) }}
                        columns={{
                            name: Record.column.title(ex.Crew, { header: "Name" }),
                            forklift: Record.column.cycle(ex.Crew, "levels", { header: "Forklift" }),
                        }}
                        name="windowedCrew"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
const ways = [["whole", ex.recordConflicts], ["a window at a time", windowedCrew]] as const;
/** The crew with Autosave on. */
const savedByItself = example({
    keywords: ["Record", "autosave"],
    description: "The crew of the conflicts example, each change saved by itself",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const members = $.let(Record.bind(ex.recordConflictCrew, ["patch"]));
            const levels = $.let(["0", "1", "2"], ArrayType(StringType));
            return (
                <Record
                    record={members}
                    title="Crew"
                    autosave={true}
                    edits={{ insertRows: false }}
                    registers={{ levels: Record.register.members(levels, { kind: "level", key: l => l, label: l => l }) }}
                    columns={{
                        name: Record.column.title(ex.Crew, { header: "Name" }),
                        forklift: Record.column.cycle(ex.Crew, "levels", { header: "Forklift" }),
                    }}
                    name="savedByItself"
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});
const mountWay = async (way: typeof ways[number][1] | typeof savedByItself) => {
    const c = (await h.mount(way, { storageKey: "page-line" })).container;
    await waitFor(() => expect(ids(c)).toEqual(["C-001", "C-002", "C-003"]));
    return c;
};

test.each(ways)("a Save is lost on its way, and access to the record, read %s, is taken away: it is not known, and Retry says at once that there is no access, in the host's words; with access back Retry saves the change, once", async (_way, crewRead) => {
    const net = pageNetwork(h), c = await mountWay(crewRead), before = await commits();
    await step(c);
    let gone = false;
    net.fate = async (going, go) => {
        if (gone) return noAccess();
        if (going.saves === 0) return go();
        gone = true;
        return lost();
    };
    await press(save(c));
    await waitFor(() => expect(banner(c)?.textContent).toContain(NOT_KNOWN), { timeout: 15_000 });
    expect(banner(c)!.textContent).not.toContain(NO_ACCESS);
    for (const pressed of ["first", "again"]) {
        await press(button(c, editingMessages.retryRequest())!);
        await waitFor(() => expect(banner(c)?.textContent, pressed).toContain(`${NOT_KNOWN}${NO_ACCESS}`), { timeout: 5_000 });
        expect([button(c, editingMessages.discard())!.disabled, button(c, editingMessages.retryRequest())!.disabled], pressed).toEqual([false, false]);
    }
    gone = false;
    net.fate = (_going, go) => go();
    await waitFor(() => expect(banner(c)?.textContent).not.toContain(NO_ACCESS), { timeout: 15_000 });
    expect([banner(c)?.textContent?.includes(NOT_KNOWN), await commits() - before]).toEqual([true, 0]);
    await press(button(c, editingMessages.retryRequest())!);
    await atRest(c);
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 90_000);

const leave = () => act(async () => { window.dispatchEvent(new Event("pagehide")); });
const noAccessYet = `Not saved${NO_ACCESS}. Your changes are still here: press Save.`;

test.each(ways)("access to the record, read %s, is taken away before Save is pressed: nobody refused the change, so nothing is flagged and Save stays on, and it says why in the host's words and to press Save, also in the page that is loaded next; with access back a press saves it, once", async (_way, crewRead) => {
    const net = pageNetwork(h), before = await commits();
    let c = await mountWay(crewRead);
    await step(c);
    net.fate = noAccess;
    for (const pressed of ["first", "again"]) {
        await press(save(c));
        await waitFor(() => expect(notSaved(c), pressed).toEqual({ banner: noAccessYet, drafts: true, save: true, flagged: false }), { timeout: 15_000 });
    }
    net.fate = (_going, go) => go();
    await leave();
    net.reload();
    c = await mountWay(crewRead);
    await waitFor(() => expect(notSaved(c)).toEqual({ banner: noAccessYet, drafts: true, save: true, flagged: false }), { timeout: 15_000 });
    expect(await commits() - before).toBe(0);
    await press(save(c));
    await atRest(c);
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 90_000);

test("with Autosave on, access to the record is taken away before a change is saved: it says to press Save, and sends nothing by itself once access is back; loaded again, the page saves it by itself, once", async () => {
    const net = pageNetwork(h), before = await commits();
    let c = await mountWay(savedByItself);
    await step(c);
    net.fate = noAccess;
    await waitFor(() => expect(banner(c)?.textContent).toBe(noAccessYet), { timeout: 15_000 });
    net.fate = (_going, go) => go();
    const sent = net.sent.length;
    await act(async () => { flushAutosaves(); await new Promise((ok) => setTimeout(ok, 3_000)); });
    expect([net.sent.slice(sent).filter((going) => going.saves > 0), notSaved(c)]).toEqual([[], { banner: noAccessYet, drafts: true, save: true, flagged: false }]);
    await leave();
    net.reload();
    c = await mountWay(savedByItself);
    await atRest(c);
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 90_000);

test("the page is loaded again while a Save is on its way that never arrives, a minute and a half after it went: it isn't waited for anew. The page says that it is not saved, and to press Save, and a press saves it, once", async () => {
    const net = pageNetwork(h), before = await commits(), today = Date.now;
    net.fate = (going, go) => (going.saves > 0 ? new Promise(() => undefined) : go());
    const first = await mountCrew(net);
    await step(first);
    await press(save(first));
    await leave();
    const later = vi.spyOn(Date, "now").mockImplementation(() => today.call(Date) + 90_000);
    try {
        net.reload();
        const c = await mountCrew(net);
        await waitFor(() => expect(notSaved(c)).toEqual({ banner: "Not savedYour changes are still here: press Save.", drafts: true, save: true, flagged: false }), { timeout: 15_000 });
        net.fate = (_going, go) => go();
        await press(save(c));
        await atRest(c);
    } finally { later.mockRestore(); }
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 90_000);

test("a Save is in, and access to the record is taken away before it is read back: it says that it is saved, and why it is not read back; with access back the page is at rest", async () => {
    const net = pageNetwork(h), c = await mountCrew(net), before = await commits();
    await step(c);
    let gone = false;
    net.fate = async (going, go) => {
        if (gone) return noAccess();
        gone = going.saves > 0;
        return go();
    };
    await press(save(c));
    await waitFor(() => expect(banner(c)?.getAttribute("data-session-banner")).toBe("confirm"), { timeout: 15_000 });
    expect(banner(c)!.textContent).toContain(NO_ACCESS);
    gone = false;
    net.fate = (_going, go) => go();
    await atRest(c);
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 90_000);

test.each(["its first Save", "after another"])("Autosave is on, and the page is left right after a change, %s: its last request carries the change, and the next page shows it saved, once", async (which) => {
    const net = pageNetwork(h), c = await mountWay(savedByItself), before = await commits();
    const saves = () => net.sent.filter((going) => going.saves > 0).length;
    if (which === "after another") {
        await press(cell(c, "C-001", "forklift"));
        await waitFor(async () => expect(await commits() - before).toBe(1), { timeout: 10_000 });
        await atRest(c);
    }
    const sent = saves();
    await step(c);
    expect(saves(), "its pause isn't over").toBe(sent);
    // A browser finishes what promises set going between two that hear it, which an event of a test's own does not
    await act(async () => { flushAutosaves(); for (let i = 0; i < 100; i++) await Promise.resolve(); });
    await leave();
    net.reload();
    await waitFor(async () => expect((await crew()).get("C-002")?.forklift, "in before the next page is there").toBe("1"), { timeout: 10_000 });
    const again = await mountWay(savedByItself);
    await atRest(again);
    expect(await commits() - before).toBe(which === "after another" ? 2 : 1);
}, 60_000);

test("a script takes the page away as an automatic Save is on its way to the record's line: it was never sent, and the next page says that it is not saved; pressed there, it is in, once", async () => {
    const net = pageNetwork(h), c = await mountWay(savedByItself), before = await commits();
    await step(c);
    // An event of a test's own runs no step of a promise between two that hear it: so it is where a script removes the page's frame
    await leave();
    net.reload();
    const again = await mountWay(savedByItself);
    await waitFor(() => expect(banner(again)?.textContent).toBe("Not savedThe page was left before this was sent. Your changes are still here: press Save."), { timeout: 15_000 });
    expect([await commits() - before, cell(again, "C-002", "forklift").textContent]).toEqual([0, "1"]);
    await press(save(again));
    await atRest(again);
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 60_000);

/** What the tab keeps, and putting it back. */
const tab = () => new Map(Object.keys(sessionStorage).map((key) => [key, sessionStorage.getItem(key)!]));
const putBack = (kept: ReadonlyMap<string, string>) => { sessionStorage.clear(); for (const [key, text] of kept) sessionStorage.setItem(key, text); };

test("Back while a Save of the page between is on its way: the page before, left with a change unsaved, writes nothing over what that one keeps; loaded again, and once more, the Save is in once and nothing comes back", async () => {
    const net = pageNetwork(h), before = await commits(), empty = tab();
    let arrive = () => {}; const late = new Promise<void>((ok) => { arrive = ok; });
    net.fate = async (going, go) => { if (going.saves > 0) await late; return go(); };
    // What the page between leaves in the tab: A. Morgan set from 2 to 0, the Save on its way
    const between = await mountCrew(net);
    await press(cell(between, "C-001", "forklift"));
    await press(save(between));
    await leave();
    const kept = tab();
    net.reload(); putBack(empty);
    // The page before it, which was left first, and which Back shows until it is loaded again
    const old = await mountCrew(net);
    await step(old);
    await leave();
    putBack(kept);
    arrive();
    await waitFor(async () => expect((await crew()).get("C-001")?.forklift).toBe("0"), { timeout: 10_000 });
    // It reads the newest, and something in it changes
    await waitFor(() => expect(cell(old, "C-001", "forklift").textContent).toContain("0"), { timeout: 10_000 });
    await step(old);
    expect(tab()).toEqual(kept);
    for (const load of ["loaded again", "and once more"]) {
        net.reload();
        const c = await mountCrew(net);
        await atRest(c);
        const levels = ["C-001", "C-002"].map((id) => cell(c, id, "forklift").textContent);
        expect([levels, (await crew()).get("C-001")?.forklift, await commits() - before], load).toEqual([["0", "0"], "0", 1]);
    }
}, 90_000);

// ---- buttons ----------------------------------------------------------------------------------------------------

/** Buttons that are not set to wait, beside what the record's line says. */
const buttons = example({
    keywords: ["Record", "mutate", "Button"],
    description: "Buttons of a counter that take a second press while the first is on its way, and what its Saves come to",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const r = $.let(Record.bind(bound.counter, ["increment", "take"]));
            const detail = $.let(r.mutate.error().match({ some: (_$2, e) => e.message, none: (_$2) => East.value("") }));
            const add = $.const(East.function([], NullType, ($2) => { $2(r.mutate.increment(1n)); }));
            const take = $.const(East.function([], NullType, ($2) => { $2(r.mutate.take(100n)); }));
            return (
                <VStack gap="3" align="stretch">
                    <Stat label="Counter" value={East.print(r.read())} />
                    <HStack gap="2"><Button onClick={add}>Add</Button><Button onClick={take}>Take</Button></HStack>
                    <Text.MonoLabel>{r.mutate.status().getTag()}</Text.MonoLabel>
                    <Text>{detail}</Text>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
const count = () => h.read(bound.counter);
const click = (c: HTMLElement, name: string) => act(async () => { fireEvent.click(within(c).getByRole("button", { name })); });
const says = (c: HTMLElement, text: string) => waitFor(() => expect(c.textContent).toContain(text), { timeout: 20_000 });

test.each(["in one request", "in two"])("three presses in a row, %s, the second of which the record refuses: the page says why, also once the third has landed, until the next press", async (way) => {
    const net = pageNetwork(h), c = (await h.mount(buttons)).container;
    await says(c, "idle");
    let open = () => {}; const gate = new Promise<void>((ok) => { open = ok; });
    // The first Save's answer waits, so what is pressed meanwhile goes together; or it does not, and each goes by itself
    net.fate = async (going, go) => { if (way === "in one request" && going.saves > 0) await gate; return go(); };
    for (const name of ["Add", "Take", "Add"]) await click(c, name);
    open();
    await says(c, "failed");
    await waitFor(async () => expect(await count()).toBe(2n), { timeout: 10_000 });
    const why = "the counter holds";
    expect(c.textContent).toContain(why);
    await act(async () => { await new Promise((ok) => setTimeout(ok, 2_500)); });
    expect(c.textContent, "it stands over the next polls").toContain(why);
    await click(c, "Add");
    await says(c, "committed");
    expect(c.textContent).not.toContain(why);
    expect(await count()).toBe(3n);
}, 60_000);

test("a button's press is refused while another's is on its way, so the page says only that one runs, and it is loaded again: the next page says why, once the other is in, until a button is pressed. Loaded once more, a page says nothing of what was said before it", async () => {
    const net = pageNetwork(h), first = (await h.mount(buttons)).container, why = "the counter holds";
    await says(first, "idle");
    let refuse = () => {}, arrive = () => {};
    const pressed = new Promise<void>((ok) => { refuse = ok; }), late = new Promise<void>((ok) => { arrive = ok; });
    const saves = () => net.sent.filter((going) => going.saves > 0).length;
    net.fate = async (going, go) => { if (going.saves > 0) await (saves() === 1 ? pressed : late); return go(); };
    await click(first, "Take");
    await waitFor(() => expect(saves()).toBe(1), { timeout: 10_000 });
    await click(first, "Add");
    refuse();
    // The refusal is back: what waited behind it goes
    await waitFor(() => expect(saves()).toBe(2), { timeout: 10_000 });
    expect([first.textContent?.includes("running"), first.textContent?.includes(why)]).toEqual([true, false]);
    await leave();
    net.reload();
    const next = (await h.mount(buttons)).container;
    await says(next, "running");
    arrive();
    await says(next, "failed");
    await act(async () => { await new Promise((ok) => setTimeout(ok, 2_500)); });
    expect([next.textContent?.includes(why), await count()]).toEqual([true, 1n]);
    await leave();
    net.reload();
    const last = (await h.mount(buttons)).container;
    await act(async () => { await new Promise((ok) => setTimeout(ok, 2_500)); });
    expect([last.textContent?.includes("idle"), last.textContent?.includes(why)]).toEqual([true, false]);
    await click(last, "Add");
    await says(last, "committed");
    expect(await count()).toBe(2n);
}, 60_000);

/** The crew with its Save, beside two buttons that save to the same record and say what it says. */
const besideButtons = example({
    keywords: ["Record", "mutate", "Button"],
    description: "The crew of the conflicts example, and beside it two buttons that save to it, with what their Saves come to",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const members = $.let(Record.bind(ex.recordConflictCrew, ["patch", "removes", "adds"]));
            const levels = $.let(["0", "1", "2"], ArrayType(StringType));
            const detail = $.let(members.mutate.error().match({ some: (_$2, e) => e.message, none: (_$2) => East.value("") }));
            const remove = $.const(East.function([], NullType, ($2) => { $2(members.mutate.removes()); }));
            const add = $.const(East.function([], NullType, ($2) => { $2(members.mutate.adds()); }));
            return (
                <VStack gap="3" align="stretch">
                    <HStack gap="2"><Button onClick={remove}>One leaves</Button><Button onClick={add}>One joins</Button></HStack>
                    <Text>{East.str`The buttons: ${members.mutate.status().getTag()}. ${detail}`}</Text>
                    <Record
                        record={members}
                        title="Crew"
                        edits={{ insertRows: false }}
                        registers={{ levels: Record.register.members(levels, { kind: "level", key: l => l, label: l => l }) }}
                        columns={{
                            name: Record.column.title(ex.Crew, { header: "Name" }),
                            forklift: Record.column.cycle(ex.Crew, "levels", { header: "Forklift" }),
                        }}
                        name="besideButtons"
                    />
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

test("the connection drops, the table's Save and then a button are pressed, and it comes back: the table's isn't in, and it says so; the button's is, and the button doesn't say that it isn't. Pressed again, the table's is in too", async () => {
    const net = pageNetwork(h), c = (await h.mount(besideButtons, { storageKey: "page-line" })).container;
    await waitFor(() => expect(ids(c)).toEqual(["C-001", "C-002", "C-003"]));
    await click(c, "One leaves");
    await says(c, "The buttons: committed.");
    await step(c);
    net.fate = async () => lost();
    await press(save(c));
    await click(c, "One joins");
    await act(async () => { await new Promise((ok) => setTimeout(ok, 4_000)); });
    net.fate = (_going, go) => go();
    await says(c, `The buttons: failed. Not known whether this was saved. ${LOOK}`);
    expect(banner(c)?.textContent).toBe("Not savedNo connection. Your changes are still here: press Save.");
    expect([[...(await crew()).keys()], (await crew()).get("C-002")?.forklift]).toEqual([["C-002", "C-003", "C-004"], "0"]);
    await press(save(c));
    await says(c, "The buttons: committed.");
    await atRest(c);
    expect((await crew()).get("C-002")?.forklift).toBe("1");
}, 60_000);

const mountCrewOf = async (page: typeof besideButtons) => (await h.mount(page, { storageKey: "page-line" })).container;
const crewShows = (c: HTMLElement) => waitFor(() => expect(ids(c)).toEqual(["C-001", "C-002", "C-003"]));
const wait = (ms: number) => act(async () => { await new Promise((ok) => setTimeout(ok, ms)); });
/** Two polls and more: what is said after them stands. */
const polls = () => wait(2_500);
/** Somebody turns Autosave on. */
async function saveByItself(c: HTMLElement): Promise<void> {
    const isOn = () => slot(c, "toolbar")!.querySelector("[data-history-autosave]")!;
    await press(isOn());
    await press(await screen.findByRole("switch", { name: editingMessages.autosave() }));
    await waitFor(() => expect(isOn().hasAttribute("data-on")).toBe(true));
}
/** What the buttons say where one's press is not in, and what was saved since, or with it, is. */
const notInBesides = `The buttons: failed. Not known whether this was saved. ${LOOK}`;
const levelOf = async (id: string) => (await crew()).get(id)?.forklift;

test("the page is left in the press of the table's Save, before it gets out: the page loaded next says that it is not saved, in the table and beside it, until it is pressed there. Then it is in, once", async () => {
    const net = pageNetwork(h), before = await commits(), first = await mountCrewOf(besideButtons);
    await crewShows(first);
    await step(first);
    await act(async () => {
        const at = save(first);
        fireEvent.mouseDown(at, { button: 0 }); fireEvent.mouseUp(at, { button: 0 }); fireEvent.click(at);
        window.dispatchEvent(new Event("pagehide"));
    });
    net.reload();
    const c = await mountCrewOf(besideButtons);
    await waitFor(() => expect(banner(c)?.textContent).toBe("Not savedThe page was left before this was sent. Your changes are still here: press Save."), { timeout: 15_000 });
    await polls();
    expect(c.textContent).toContain("The buttons: failed. Not saved. The page was left before this was sent.");
    expect(await commits() - before).toBe(0);
    await press(save(c));
    await says(c, "The buttons: committed.");
    await atRest(c);
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 60_000);

test("a button's press is not in, and the table beside it, with Autosave on, saves one change after another by itself: what the button says stands, until a button is pressed", async () => {
    const net = pageNetwork(h), c = await mountCrewOf(besideButtons);
    await crewShows(c);
    await saveByItself(c);
    await click(c, "One leaves");
    await says(c, "The buttons: committed.");
    net.fate = async () => lost();
    await click(c, "One joins");
    await step(c);
    await wait(4_000);
    net.fate = (_going, go) => go();
    await says(c, notInBesides);
    await atRest(c);
    expect([await levelOf("C-002"), (await crew()).has("C-004")]).toEqual(["1", false]);
    // Nobody presses anything here but the table's next cell
    await press(cell(c, "C-003", "forklift"));
    await waitFor(async () => expect(await levelOf("C-003")).toBe("2"), { timeout: 10_000 });
    await atRest(c);
    await polls();
    expect(c.textContent).toContain(notInBesides);
    await click(c, "One joins");
    await says(c, "The buttons: committed.");
    expect((await crew()).has("C-004")).toBe(true);
}, 60_000);

test.each(["by itself, with Autosave on", "as Save is pressed"])("the connection is gone for longer than ten seconds, and a change in the table and then a button's press are not in, as both say. It comes back, and the table's goes in %s: the button never says that its own did", async (how) => {
    const net = pageNetwork(h), c = await mountCrewOf(besideButtons), isPressed = how === "as Save is pressed";
    await crewShows(c);
    if (!isPressed) await saveByItself(c);
    await click(c, "One leaves");
    await says(c, "The buttons: committed.");
    net.fate = async () => lost();
    await wait(11_000);
    await step(c);
    if (isPressed) await press(save(c));
    await waitFor(() => expect(banner(c)?.textContent).toContain("Not savedNo connection."), { timeout: 15_000 });
    await click(c, "One joins");
    await says(c, "The buttons: failed. Not saved. No connection.");
    net.fate = (_going, go) => go();
    if (isPressed) await press(save(c));
    await waitFor(async () => expect(await levelOf("C-002")).toBe("1"), { timeout: 20_000 });
    await atRest(c);
    await polls();
    expect([c.textContent?.includes(notInBesides), (await crew()).has("C-004")]).toEqual([true, false]);
    await click(c, "One joins");
    await says(c, "The buttons: committed.");
    expect((await crew()).has("C-004")).toBe(true);
}, 90_000);

test("the page is left while a button's press is on its way, which never arrives: the page loaded next says that it is not in, and goes on saying it as its table saves. Loaded once more, a page says nothing of what was said before it", async () => {
    const net = pageNetwork(h), today = Date.now, first = await mountCrewOf(besideButtons);
    await crewShows(first);
    net.fate = (going, go) => (going.saves > 0 ? new Promise(() => undefined) : go());
    await click(first, "One joins");
    await waitFor(() => expect(net.sent.some((going) => going.saves > 0)).toBe(true), { timeout: 10_000 });
    await leave();
    // Its time is over as the page is loaded, so the record is asked at once, and closes it
    const later = vi.spyOn(Date, "now").mockImplementation(() => today.call(Date) + 90_000);
    try {
        net.reload();
        net.fate = (_going, go) => go();
        const next = await mountCrewOf(besideButtons);
        await says(next, "The buttons: failed. Not saved.");
        await crewShows(next);
        await step(next);
        await press(save(next));
        await atRest(next);
        await polls();
        expect([next.textContent?.includes(notInBesides), await levelOf("C-002"), (await crew()).has("C-004")]).toEqual([true, "1", false]);
        await leave();
        net.reload();
        const last = await mountCrewOf(besideButtons);
        await crewShows(last);
        await polls();
        expect(last.textContent).toContain("The buttons: idle. ");
    } finally { later.mockRestore(); }
}, 90_000);

const ViewType = VariantType({ closed: NullType, open: NullType });
/** What the record says of its Saves, and the crew once it is opened. */
const crewOpened = example({
    keywords: ["Record", "mutate", "Match"],
    description: "What the Saves of the conflicts example's crew come to, and the crew itself once a button opens it",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const view = $.let(State.bind([ViewType], "crew_view", variant("closed", null)));
            const open = $.const(East.function([], NullType, ($2) => { $2(view.write(East.value(variant("open", null), ViewType))); }));
            const members = $.let(Record.bind(ex.recordConflictCrew, ["patch", "removes"]));
            const detail = $.let(members.mutate.error().match({ some: (_$2, e) => e.message, none: (_$2) => East.value("") }));
            const remove = $.const(East.function([], NullType, ($2) => { $2(members.mutate.removes()); }));
            return (
                <VStack gap="3" align="stretch">
                    <HStack gap="2"><Button onClick={open}>Open the crew</Button><Button onClick={remove}>One leaves</Button></HStack>
                    <Text>{East.str`The crew: ${members.mutate.status().getTag()}. ${detail}`}</Text>
                    <Match on={view.read()} cases={{
                        closed: (_$2) => <Text>Closed</Text>,
                        open: (_$2) => (
                            <Reactive>{$2 => {
                                const shown = $2.let(Record.bind(ex.recordConflictCrew, ["patch", "removes"]));
                                const levels = $2.let(["0", "1", "2"], ArrayType(StringType));
                                return (
                                    <Record
                                        record={shown}
                                        title="Crew"
                                        edits={{ insertRows: false }}
                                        registers={{ levels: Record.register.members(levels, { kind: "level", key: l => l, label: l => l }) }}
                                        columns={{
                                            name: Record.column.title(ex.Crew, { header: "Name" }),
                                            forklift: Record.column.cycle(ex.Crew, "levels", { header: "Forklift" }),
                                        }}
                                        name="crewOpened"
                                    />
                                );
                            }}</Reactive>
                        ),
                    }} />
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});

test("a Save of the table never arrives, and the page is loaded again, where the table is opened only once that is known: what the page says of it stays \"not saved\" as the table opens, until it is pressed there. Then it is in, once", async () => {
    const net = pageNetwork(h), before = await commits(), today = Date.now, first = await mountCrewOf(crewOpened);
    await click(first, "Open the crew");
    await crewShows(first);
    net.fate = (going, go) => (going.saves > 0 ? new Promise(() => undefined) : go());
    await step(first);
    await press(save(first));
    await leave();
    // Its time is over as the page is loaded, so the record is asked at once, and closes it
    const later = vi.spyOn(Date, "now").mockImplementation(() => today.call(Date) + 90_000);
    try {
        net.reload();
        const c = await mountCrewOf(crewOpened), said = "The crew: failed. Not saved.";
        await says(c, said);
        await click(c, "Open the crew");
        await waitFor(() => expect(banner(c)?.textContent).toBe("Not savedYour changes are still here: press Save."), { timeout: 15_000 });
        await polls();
        expect(c.textContent).toContain(said);
        net.fate = (_going, go) => go();
        await press(save(c));
        await says(c, "The crew: committed.");
        await atRest(c);
    } finally { later.mockRestore(); }
    expect([await commits() - before, (await crew()).get("C-002")?.forklift]).toEqual([1, "1"]);
}, 90_000);

test("the table's Save is in, its answer lost, a button's after it never arrives, and the page is loaded again: what it says of the button's stands as the table opens and hears that its own is in, until somebody presses", async () => {
    const net = pageNetwork(h), today = Date.now, first = await mountCrewOf(crewOpened);
    await click(first, "Open the crew");
    await crewShows(first);
    net.fate = lostFromTheSave("saves");
    await step(first);
    await press(save(first));
    await click(first, "One leaves");
    await leave();
    const later = vi.spyOn(Date, "now").mockImplementation(() => today.call(Date) + 90_000);
    try {
        net.fate = (_going, go) => go();
        net.reload();
        const c = await mountCrewOf(crewOpened), said = `The crew: failed. Not known whether this was saved. ${LOOK}`;
        await says(c, said);
        await click(c, "Open the crew");
        await crewShows(c);
        await atRest(c);
        await polls();
        expect([c.textContent?.includes(said), (await crew()).get("C-002")?.forklift]).toEqual([true, "1"]);
        await click(c, "One leaves");
        await says(c, "The crew: committed.");
    } finally { later.mockRestore(); }
    expect([...(await crew()).keys()]).toEqual(["C-002", "C-003"]);
}, 90_000);

test("a button's Save is in, its answer lost: it says to keep the page open, and then that it is saved; and two presses are two Saves, in their order", async () => {
    const net = pageNetwork(h), c = (await h.mount(buttons)).container;
    net.fate = lostFromTheSave("all");
    await click(c, "Add"); await click(c, "Add");
    await says(c, NO_ANSWER);
    expect(c.textContent).toContain("running");
    net.fate = (_going, go) => go();
    await says(c, "committed");
    expect([await count(), c.textContent?.includes(NO_ANSWER)]).toEqual([2n, false]);
}, 60_000);

test("a button pressed before the page knows what the record takes: after ten seconds it says to keep the page open, and once the page knows, it is saved", async () => {
    const net = pageNetwork(h), c = (await h.mount(buttons)).container;
    let know = () => {}; const known = new Promise<void>((ok) => { know = ok; });
    net.fate = async (going, go) => { if (going.kind === "describe") await known; return go(); };
    await click(c, "Add");
    await says(c, NO_ANSWER);
    expect([c.textContent?.includes("running"), net.sent.some((going) => going.saves > 0)]).toEqual([true, false]);
    know();
    await says(c, "committed");
    expect(await count()).toBe(1n);
}, 60_000);

test("a button pressed before the page knows what the record takes, and the page is left: its last request carries it, and the next page says that it is saved", async () => {
    const net = pageNetwork(h), first = (await h.mount(buttons)).container;
    net.fate = async (going, go) => { if (going.kind === "describe") await new Promise(() => undefined); return go(); };
    await click(first, "Add");
    await settle();
    await act(async () => { window.dispatchEvent(new Event("pagehide")); net.reload(); });
    const c = (await h.mount(buttons)).container;
    await says(c, "committed");
    expect(await count()).toBe(1n);
}, 60_000);

test("a button's Save of which the record no longer knows: it says what to do", async () => {
    const net = pageNetwork(h), c = (await h.mount(buttons)).container;
    net.fate = lostFromTheSave("saves");
    await click(c, "Add");
    await waitFor(async () => expect(await count()).toBe(1n), { timeout: 10_000 });
    await otherPagesSave(h, bound.counter.name, "reset", 66);
    net.fate = (_going, go) => go();
    await says(c, `Not known whether this was saved. ${LOOK}`);
}, 90_000);

test("a record that the page's status does not ask about: its next Save, after ten seconds and sixty-six other pages, asks first where the record is, and is in", async () => {
    pageNetwork(h);
    const c = (await h.mount(buttons)).container;
    await says(c, "idle");
    const line = pageLine(h.e3.apiUrl, h.e3.repo, h.workspace, ex.recordConflictCrew.name, () => ({ token: null, fetch: h.e3.fetch }), () => undefined);
    expect((await line.save({ mutation: "removes", args: [] })).type).toBe("committed");
    await otherPagesSave(h, ex.recordConflictCrew.name, "removes", 66);
    await act(async () => { await new Promise((ok) => setTimeout(ok, 10_500)); });
    expect((await line.save({ mutation: "removes", args: [] })).type).toBe("committed");
}, 90_000);

test("the page is loaded again while a button's Save is still at work: the next page shows it as running, and then as saved", async () => {
    const net = pageNetwork(h), first = (await h.mount(buttons)).container;
    let arrive = () => {}; const late = new Promise<void>((ok) => { arrive = ok; });
    net.fate = async (going, go) => { if (going.saves > 0) await late; return go(); };
    await click(first, "Add");
    await waitFor(() => expect(net.sent.some((going) => going.saves > 0)).toBe(true), { timeout: 10_000 });
    net.reload();
    const c = (await h.mount(buttons)).container;
    await says(c, "running");
    arrive();
    await says(c, "committed");
    expect([await count(), net.sent.some((going) => going.close)]).toEqual([1n, false]);
}, 60_000);
