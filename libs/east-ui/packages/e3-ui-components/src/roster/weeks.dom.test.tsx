/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Roster's weeks on e3 itself: Copy previous week, drafts across weeks and
 * remounts, Discard, Publish — of a week its record holds no row of too, the
 * row the periods' `values` (#1526) — a failed or a racing Save, a lost
 * Publish, the windowed roster's reads, and proposals. The week is the page's own (#1398):
 * another page keeping a view moves neither it nor the window it writes into
 * its source, and a reload opens on the view kept last.
 */
import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DateTimeType, East, FloatType, IntegerType, StringType, StructType, compareFor, decodeBeast2For, printFor, some, variant } from "@elaraai/east";
import { RecordSliceStateType } from "@elaraai/east-ui/internal";
import { Schedule } from "@elaraai/e3-ui/internal";
import { editingMessages, type UIStore } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/roster/roster";
import {
    act, assignment, at, card, history, narrow, NEXT, open, press, rosterHarness, searched, settle, slot, START, warehouseRoster, weekDuties, width,
    type Choice,
} from "./harness.test-utils.js";
import { conflictCards, reloadPage } from "../e3-web-mount.test-utils.js";
import { rowKeysOf } from "../e3-web.test-utils.js";
import { DAY } from "./model.js";
import { resetKept } from "@elaraai/east-ui-components/internal";
const h = rosterHarness();
async function weekKey(c: HTMLElement, key: "[" | "]") { await act(async () => { fireEvent.keyDown(slot(c, "main"), { key }); }); await settle(); }
/** A draft carried over to the duties as another session left them: the conflicts banner alone, and the history item checking nothing. */
async function carriedOver(c: HTMLElement) {
    await waitFor(() => {
        expect([...c.querySelectorAll("[data-session-banner]")].map((b) => b.getAttribute("data-session-banner")), slot(c, "banners").textContent ?? "").toEqual(["conflicts"]);
        expect(slot(c, "toolbar").textContent).not.toContain(editingMessages.historyStatus({ status: "carrying" }));
    });
}
/** The weeks' record, as the request log names its dataset. */
const WEEKS = "records.roster_rota_weeks";
/** The duties' record, as the request log names its dataset. */
const DUTIES = "records.roster_duties";
/** A record's commits, newest first, by the mutation that made each. */
const commits = async (record: { readonly name: string }) => (await h.history(record)).commits.map(c => c.mutation);
const byDate = compareFor(DateTimeType);
const byString = compareFor(StringType);
const printDuty = printFor(ex.WarehouseDuty);
/** A shift's own times on a day of a week: from its start, for its hours — by East's own arithmetic. */
const ownTimes = East.compile(East.function([DateTimeType, IntegerType, Schedule.Types.Clock, FloatType], StructType({ start: DateTimeType, end: DateTimeType }),
    ($, week, day, clock, hours) => {
        const start = $.const(week.addDays(day).addMinutes(clock.hour.multiply(60n).add(clock.minute)));
        return { start, end: start.addHours(hours) };
    }), []);

describe("Roster week lifecycle", () => {
    test("a week not started offers Copy previous week: each of its duties under a new key at its shift's own times, its other fields as they were", async () => {
        const { container } = await h.mount(ex.rosterWindowed);
        const before = await h.read(ex.rosterDuties);
        expect(weekDuties(before, NEXT).size).toBe(0);
        expect(container.textContent).toContain("Week not started");
        await press(within(container).getByRole("button", { name: "Copy previous week" }));
        expect(container.querySelectorAll('[data-roster-assignment][data-drafted]').length).toBeGreaterThan(0);
        expect(weekDuties(await h.read(ex.rosterDuties), NEXT).size).toBe(0);
        await press(history(container, editingMessages.apply()));
        const after = await h.read(ex.rosterDuties), copied = weekDuties(after, NEXT);
        expect([...copied.keys()].every(key => !before.has(key))).toBe(true);
        // Each duty of the week before at its shift's own times, a later start or a longer duty running its shift as it
        // stands, and every other field as it was.
        const shifts = await h.read(ex.rosterShiftTimes);
        const expected = [...ex.warehouseWeek.assignments.values()].map(duty => {
            const shift = shifts.get(duty.place.shift)!;
            return printDuty({ ...duty.row, ...ownTimes(NEXT, duty.place.day, shift.start, shift.hours) });
        }).sort(byString);
        expect([...copied.values()].map(duty => printDuty(duty)).sort(byString)).toEqual(expected);
        // Copy writes duties alone: the week's row and its targets stand as they were.
        expect((await h.read(ex.rosterWeeks)).has(NEXT)).toBe(false);
        expect(h.requests("mutate").map(request => request.record)).toEqual([ex.rosterDuties.name]);
    });
    test("a Save of hundreds of duties asks its view check in one read, never a request an index key (#1596)", async () => {
        const { container } = await h.mount(ex.rosterWindowed);
        await press(within(container).getByRole("button", { name: "Copy previous week" }));
        const from = h.requests().length;
        await press(history(container, editingMessages.apply()));
        expect(weekDuties(await h.read(ex.rosterDuties), NEXT).size).toBe(316);
        const asked = h.requests().slice(from).filter(request => request.dataset === DUTIES);
        expect(asked.filter(request => request.kind === "find" && request.method === "GET" && request.query.get("index") !== null)).toEqual([]);
        expect(asked.filter(request => request.kind === "within").length).toBeLessThanOrEqual(1);
        // The Save holds every row it wrote: no duty is sought by its key, nor read by it while the week's window reads them.
        expect(asked.filter(request => request.kind === "find" && request.method === "GET" && request.query.get("index") === null)).toEqual([]);
        expect(asked.flatMap(rowKeysOf)).toEqual([]);
    });
    test("drafts stay in their session across navigation and remount, and Save includes those of another week", async () => {
        const first = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(first.container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await weekKey(first.container, "]");
        await press(within(first.container).getByRole("button", { name: "Copy previous week" }));
        await weekKey(first.container, "[");
        expect(assignment(first.container, "s37").hasAttribute("data-removed")).toBe(true);
        first.unmount(); const again = await h.mount(ex.rosterWarehouse);
        expect(assignment(again.container, "s37").hasAttribute("data-removed")).toBe(true);
        await weekKey(again.container, "]");
        expect(again.container.querySelectorAll('[data-roster-assignment][data-drafted]').length).toBeGreaterThan(0);
        // The Save confirms what the week's own window holds from it, every duty it copied into the week among them, and the
        // view's notice checks those by the rows the Save confirmed: only the removed duty of another week, which the
        // window does not hold, is read by its key, and in a read of rows (#1596), never a search and a page of its own.
        const finds = h.requests("find", DUTIES).length;
        const rows = h.requests("rows", DUTIES).length;
        await press(history(again.container, editingMessages.apply()));
        expect(h.requests("find", DUTIES).slice(finds).filter(request => request.query.get("index") === null && request.query.has("key"))).toEqual([]);
        expect(h.requests("rows", DUTIES).slice(rows).map(rowKeysOf), "one read of rows, of the duty the window does not hold alone").toEqual([['"s37"']]);
        const duties = await h.read(ex.rosterDuties);
        expect(duties.has("s37")).toBe(false);
        expect(weekDuties(duties, NEXT).size).toBe(316);
    });
    test("Discard drops every week's drafts with their history", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await weekKey(container, "]");
        await press(within(container).getByRole("button", { name: "Copy previous week" }));
        await press(history(container, editingMessages.discard()));
        await press(document.querySelector("[data-confirm-accept]")!);
        expect(container.textContent).toContain("Week not started");
        await weekKey(container, "[");
        expect(assignment(container, "s37").hasAttribute("data-removed")).toBe(false);
    });
    test("Publish saves the pending duties, then writes the week's published status", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        const deployed = { duties: await commits(ex.rosterDuties), weeks: await commits(ex.rosterWeeks) };
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await press(history(container, "Publish week"));
        expect((await h.read(ex.rosterWeeks)).get(START)!.state.type).toBe("issued");
        expect((await h.read(ex.rosterDuties)).has("s37")).toBe(false);
        expect(container.querySelector("[data-roster-readonly]")).not.toBeNull();
        expect(container.querySelector("[data-roster-grip], [data-roster-chip-action]")).toBeNull();
        expect([await commits(ex.rosterDuties), await commits(ex.rosterWeeks)]).toEqual([["patch", ...deployed.duties], ["patch", ...deployed.weeks]]);
    });
    test("Publish of a week its record holds no row of writes one, its own fields the periods' `values` of it (#1526): the warehouse's approver", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        await weekKey(container, "]");
        await press(within(container).getByRole("button", { name: "Copy previous week" }));
        await press(history(container, "Publish week"));
        const week = (await h.read(ex.rosterWeeks)).get(NEXT)!;
        expect([week.state.type, week.approver, week.dismissed.size]).toEqual(["issued", some("Ops"), 0]);
    });
    test("Publish publishes the week it was pressed on: a week stepped to while its Save is on its way is left as it was (#1584)", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        // The duties' Save held on its way to e3, and the week stepped on meanwhile.
        const held = h.e3.hold((request) => request.kind === "mutate" && request.record === ex.rosterDuties.name);
        await act(async () => { fireEvent.click(history(container, "Publish week")); });
        await settle();
        await weekKey(container, "]");
        await act(async () => { held.release(); }); await settle();
        await waitFor(async () => expect((await h.read(ex.rosterWeeks)).get(START)?.state.type).toBe("issued"));
        expect((await h.read(ex.rosterWeeks)).has(NEXT)).toBe(false);
        expect((await h.read(ex.rosterDuties)).has("s37")).toBe(false);
    });
    test("Publish shows that it works from its press until the week reads back published: its spinner, and Save's live dot while the duties' Save is out (#1573)", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        const publish = () => history(container, "Publish week");
        expect(publish().hasAttribute("data-loading")).toBe(false);
        // The duties' write held on its way to e3: Publish's Save is out.
        const writes = h.e3.hold((request) => request.kind === "mutate" && request.record === ex.rosterDuties.name);
        await act(async () => { fireEvent.click(publish()); });
        await writes.holding;
        await waitFor(() => {
            const save = history(container, editingMessages.apply());
            expect([publish().hasAttribute("data-loading"), publish().getAttribute("aria-busy"), save.getAttribute("aria-busy"), save.querySelector("[data-history-live]") !== null])
                .toEqual([true, "true", "true", true]);
        });
        expect(slot(container, "toolbar").querySelector("[data-roster-status]")?.textContent).toBe("Publishing");
        await act(async () => { writes.release(); });
        await settle();
        // Its spinner stays until the week's status is saved and read back.
        await waitFor(() => expect(slot(container, "toolbar").querySelector("[data-roster-status]")?.textContent).toBe("Published"), { timeout: 15_000 });
        expect([publish().hasAttribute("data-loading"), publish().getAttribute("aria-busy")]).toEqual([false, null]);
        expect((await h.read(ex.rosterWeeks)).get(START)!.state.type).toBe("issued");
    });
    test("a failed Save retains the draft and explains the record failure", async () => {
        // The warehouse has locked its duties: their patch door refuses every change, naming why.
        const { container } = await h.mount(warehouseRoster({ locked: true }));
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await press(history(container, editingMessages.apply()));
        const refused = container.querySelector('[data-session-banner="rejected"]')?.textContent;
        expect(refused).toContain("The write failed: ");
        expect(refused).toContain("the roster is locked for the week");
        expect(assignment(container, "s37").hasAttribute("data-removed")).toBe(true);
        expect((await h.read(ex.rosterLockedDuties)).has("s37")).toBe(true);
    });
    test("a record moving under a draft carries it over: the duty removed here and moved there waits to be chosen, and Discard takes the newer duty", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        // Another session's write to the duties: C. Clover starts an hour early.
        const newer = await h.read(ex.rosterDuties);
        newer.set("s37", { ...newer.get("s37")!, start: at("2028-03-09T05:00:00") });
        await h.patch(ex.rosterDuties, newer);
        // The removal is carried over to the duty as the other session left it: it waits to be chosen, and Save is off.
        await carriedOver(container);
        // Save waits aria-disabled while a conflict does, never disabled: it keeps the focus, and its tooltip says why.
        expect(history(container, editingMessages.apply()).getAttribute("aria-disabled")).toBe("true");
        expect(assignment(container, "s37").hasAttribute("data-removed")).toBe(true);
        const [card] = await conflictCards(container);
        expect([card!.item, card!.yours]).toEqual(["C. Clover", "Yours, Removed"]);
        // The duty wears the warn ring while the conflict waits.
        expect(assignment(container, "s37").hasAttribute("data-conflict")).toBe(true);
        // Another duty selected, its Go to selects this one, as its issue's click in the Issues tab does.
        const other = [...container.querySelectorAll<HTMLElement>("[data-roster-assignment]")].find((el) => el.getAttribute("data-roster-assignment") !== "s37")!;
        await press(other);
        expect([assignment(container, "s37").hasAttribute("data-selected"), other.hasAttribute("data-selected")]).toEqual([false, true]);
        await press(card!.goTo());
        expect([assignment(container, "s37").hasAttribute("data-selected"), other.hasAttribute("data-selected")]).toEqual([true, false]);
        // Its group folded, Go to opens it again, the duty shown and selected.
        await press(container.querySelector('[data-roster-group="inbound"]'));
        expect(assignment(container, "s37")).toBeNull();
        const [again] = await conflictCards(container);
        await press(again!.goTo());
        expect(container.querySelector('[data-roster-group="inbound"]')!.getAttribute("aria-expanded")).toBe("true");
        expect(assignment(container, "s37").hasAttribute("data-selected")).toBe(true);
        await press(history(container, editingMessages.discard()));
        await press(document.querySelector("[data-confirm-accept]")!);
        expect(assignment(container, "s37").hasAttribute("data-removed")).toBe(false);
        // Its own times differ from its shift's now: the chip says them.
        expect(assignment(container, "s37").textContent).toContain("05:00–14:00");
    });
    test("a reload keeps the week's drafts in this tab: the duty removed stays removed, still to save, and Save removes it", async () => {
        const first = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(first.container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        reloadPage();
        const { container } = await h.mount(ex.rosterWarehouse);
        await waitFor(() => expect(history(container, editingMessages.apply()).hasAttribute("disabled")).toBe(false));
        expect(assignment(container, "s37").hasAttribute("data-removed")).toBe(true);
        await press(history(container, editingMessages.apply()));
        expect((await h.read(ex.rosterDuties)).has("s37")).toBe(false);
    });

    test("a concurrent write during Save carries the draft over: the duty removed here and moved there waits to be chosen, the draft retained", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        // Another session's write lands between this Save's read and its commit: C. Clover starts an hour early.
        await h.race(ex.rosterDuties, () => { fireEvent.click(history(container, editingMessages.apply())); }, (now) => {
            now.set("s37", { ...now.get("s37")!, start: at("2028-03-09T05:00:00") });
            return now;
        });
        await carriedOver(container);
        // Save waits aria-disabled while a conflict does, never disabled: it keeps the focus, and its tooltip says why.
        expect(history(container, editingMessages.apply()).getAttribute("aria-disabled")).toBe("true");
        expect(assignment(container, "s37").hasAttribute("data-removed")).toBe(true);
        expect((await h.read(ex.rosterDuties)).get("s37")!.start).toEqual(at("2028-03-09T05:00:00"));
        // The duty's conflict, with who changed the record last.
        const [card] = await conflictCards(container);
        expect([card!.item, card!.yours]).toEqual(["C. Clover", "Yours, Removed"]);
        expect(card!.theirs).toContain("last changed by another session");
    });
    test("a lost Publish response stays unconfirmed and retry uses the same request identity", async () => {
        const { container } = await h.mount(ex.rosterWarehouse);
        const deployed = await commits(ex.rosterWeeks);
        // The Publish lands on e3, and every answer to it is lost on the way back: the client tries again under the same id
        // until it gives up, which leaves the write unknown.
        const losing = h.e3.fail((request) => request.kind === "mutate" && request.record === ex.rosterWeeks.name, "lost");
        await act(async () => { fireEvent.click(history(container, "Publish week")); });
        await waitFor(() => expect(container.querySelector('[data-session-banner="unknown"]')).not.toBeNull(), { timeout: 15_000 });
        losing();
        await press(history(container, editingMessages.retryRequest()));
        const keys = h.requests("mutate", ex.rosterWeeks.name).map(request => request.idempotencyKey);
        expect(keys.length).toBeGreaterThan(1); expect(keys[0]).toBeDefined(); expect(new Set(keys).size).toBe(1);
        expect(container.querySelector('[data-session-banner="unknown"]')).toBeNull();
        expect((await h.read(ex.rosterWeeks)).get(START)!.state.type).toBe("issued");
        expect(await commits(ex.rosterWeeks)).toEqual(["patch", ...deployed]);
    });
    test("record-backed staff refresh, and hidden drafts still Save under their original identities", async () => {
        const { container, store } = await open(ex.rosterWarehouse);
        // Another session renames C. Clover in the staff record.
        const staff = await h.read(ex.rosterStaff); staff.set("cclover", { ...staff.get("cclover")!, name: "C. Live" });
        await h.patch(ex.rosterStaff, staff);
        expect(assignment(container, "s37").textContent).toContain("C. Live");
        await press(within(assignment(container, "s37")).getByRole("button", { name: "Remove C. Live" }));
        await narrow(store, "rosterWarehouse", "people", new Map<string, Choice>([["name", variant("prefix", "H. Aspen")]]));
        expect(assignment(container, "s37")).toBeNull(); await press(history(container, editingMessages.apply()));
        expect((await h.read(ex.rosterDuties)).has("s37")).toBe(false);
    });
    test("the windowed roster seeks the week's row and the open picker's alone, and neither record is read whole", async () => {
        const { container } = await h.mount(ex.rosterWindowed);
        /** Whether the weeks were searched for a week, by its key's text. */
        const sought = (text: string) => h.requests("find", WEEKS).some(request => searched(request, undefined, text));
        expect(sought("2028-03-12")).toBe(true);
        expect(sought("2028-02-27")).toBe(false);
        await press(within(container).getByRole("button", { name: "Copy previous week" }));
        await press(history(container, editingMessages.apply()));
        expect(container.querySelector('[data-session-banner]')).toBeNull();
        expect([h.requests("read", WEEKS), h.requests("read", DUTIES)]).toEqual([[], []]);
        await press(history(container, "Choose roster week"));
        expect(sought("2028-02-27")).toBe(true);
    });
    test("desktop proposal actions retain identity through rejection, undo and acceptance", async () => {
        // The warehouse's roster with no check of its own on a draft: an accepted proposal saves with the fields the app's `values` give it.
        const { container } = await h.mount(warehouseRoster());
        const proposal = () => container.querySelector<HTMLElement>('[data-roster-proposal="s317"]')!;
        await press(within(proposal()).getByRole("button", { name: "Reject proposal for N. Ochre" }));
        expect(proposal()).toBeNull();
        await press(history(container, editingMessages.undo()));
        await press(within(proposal()).getByRole("button", { name: "Accept proposal for N. Ochre" }));
        expect(proposal()).toBeNull();
        await press(history(container, editingMessages.apply()));
        expect((await h.read(ex.rosterWeeks)).get(START)!.dismissed.has("s317")).toBe(true);
        const thursday = at("2028-03-09T00:00:00"), friday = at("2028-03-10T00:00:00");
        expect([...(await h.read(ex.rosterDuties)).values()].filter(duty => duty.who.type === "staff" && duty.who.value === "nochre"
            && byDate(duty.start, thursday) >= 0 && byDate(duty.start, friday) < 0)).toHaveLength(1);
    });
    test("mobile proposals Accept/Reject and Restore are single undoable gestures", async () => {
        const { container } = await h.mount(ex.rosterMobile); await width(390);
        const main = slot(container, "main");
        const p = main.querySelector<HTMLElement>('[data-roster-proposal="s317"]')!;
        await press(within(p).getByRole("button", { name: "Accept" }));
        expect(main.querySelector('[data-roster-proposal="s317"]')).toBeNull();
        expect([...main.querySelectorAll('[data-roster-card][data-drafted]')].some(c => c.textContent?.includes("N. Ochre"))).toBe(true);
        await press(history(container, editingMessages.undo()));
        expect(main.querySelector('[data-roster-proposal="s317"]')).not.toBeNull();
        await press(within(card(container, "s37")).getByRole("button", { name: "Remove" }));
        await press(within(card(container, "s37")).getByRole("button", { name: "Restore" }));
        expect(within(card(container, "s37")).getByRole("button", { name: "Remove" })).not.toBeNull();
    });
});

/** The view the Roster keeps for a reload, as storage holds it: its key, and what it keeps. */
function keptView(): { key: string; view: { layout: string; period: string; date: number } } {
    const key = Object.keys(localStorage).find(name => name.endsWith(".view"))!;
    return { key, view: JSON.parse(localStorage.getItem(key)!) as { layout: string; period: string; date: number } };
}
/** The day the toolbar's navigator steps from: the view's. */
const anchorOf = (c: HTMLElement) => slot(c, "toolbar").querySelector("[data-time-navigation=roster]")?.getAttribute("data-time-anchor");
const printState = printFor(RecordSliceStateType);
const decodeState = decodeBeast2For(RecordSliceStateType);
/** The duties' source as the page's store holds it: the window the Roster writes into it, beside its narrowing. */
const dutySource = (store: UIStore) => printState(decodeState(store.read("ex.rosterWarehouse.duty")!));
/** A read of a record or a dataset: whole, by its pages, its keys or its runs (#1351). */
const READS = new Set(["read", "page", "find", "runs", "rows"]);
/** How many reads the Roster has asked of e3. */
const readsAsked = () => h.requests().filter(request => READS.has(request.kind)).length;

describe("the week is the page's own (#1398)", () => {
    test("another page keeping a view — a second tab on the same Roster — moves neither this page's week nor the window it writes into its source, and reads nothing for it; a reload opens on the view kept last", async () => {
        const { container, store, unmount } = await open(ex.rosterWarehouse);
        // A step keeps the view for a reload: the week after, its window written into the duties' source.
        await weekKey(container, "]");
        const before = { anchor: anchorOf(container), source: dutySource(store) };
        const { key, view } = keptView();
        expect(String(view.date)).toBe(before.anchor);
        // Another page keeps a view three weeks on, and this page hears it as a browser tells it.
        const theirs = JSON.stringify({ ...view, date: view.date + 21 * DAY });
        const reads = readsAsked();
        await act(async () => {
            const was = localStorage.getItem(key);
            localStorage.setItem(key, theirs);
            window.dispatchEvent(new StorageEvent("storage", { key, oldValue: was, newValue: theirs, storageArea: localStorage }));
        });
        await settle();
        expect({ anchor: anchorOf(container), source: dutySource(store) }).toEqual(before);
        expect(readsAsked(), "nothing read for it").toBe(reads);
        expect(localStorage.getItem(key), "nothing written back over it").toBe(theirs);
        // A reload — a page of its own — opens on the view kept last.
        unmount();
        resetKept();
        const reloaded = await open(ex.rosterWarehouse);
        expect(anchorOf(reloaded.container)).toBe(String(view.date + 21 * DAY));
    });
});
