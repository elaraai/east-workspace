/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Roster over the app's own records (#1369, `Builder Interfaces Spec.md`
 * §7, §8): each record it writes — the duties, the weeks, the cover targets —
 * is a session of one history, on e3 itself. A gesture across them is one step
 * (B5); Save sends each record's changes as its own request, a refusal keeping
 * that record's drafts alone (B6); Publish saves, then writes the week's status
 * (B7); a published week is read-only in every layout (B8); two sessions'
 * edits of different duties both commit (B9); coverage, pay, checks and fits
 * read every duty of the week whatever the rail shows (B11); a new duty's key
 * is minted unique in its record (B15); and pay is asked a person at a time
 * (B17).
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { DateTimeType, SortedSet, StringType, compareFor, equalFor, none, some, variant } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/roster/roster";
import {
    NEXT, START, act, assignment, at, cell, drop, history, libraryCard, narrow, open, press, rosterHarness, settle, slot, warehouseRoster, weekDuties, width,
    type Choice,
} from "./harness.test-utils.js";
import { conflictCards } from "../e3-web-mount.test-utils.js";
import { setRosterPayProbe } from "./model.js";
import { offering } from "../shared/schedule/keys.test-utils.js";

const h = rosterHarness();
const sameDate = equalFor(DateTimeType);
/** What a request's record is, for every mutation the Roster sent so far, in order. */
const mutated = () => h.requests("mutate").map(request => request.record);
/** The desktop proposal chip of a suggestion. */
const proposal = (c: HTMLElement, key: string) => slot(c, "main").querySelector<HTMLElement>(`[data-roster-proposal="${key}"]`);
/** The board's drafted duties of a person, by the name their chip shows. */
const drafted = (c: HTMLElement, name: string) => [...slot(c, "main").querySelectorAll("[data-roster-assignment][data-drafted]")].filter(el => el.textContent?.includes(name));
/** The inspector summary's figure under a label: `Cost`, `Positions`. */
const stat = (c: HTMLElement, label: string) => within(slot(c, "end")).getByText(label, { selector: "div" }).nextElementSibling?.textContent ?? "";
/** A figure as the summary prints it, read as a number: what a test compares totals by. */
const amount = (text: string) => Number(text.replace(/[^0-9.-]/g, ""));
/** The coverage marks the board draws, by what they say. */
const marks = (c: HTMLElement) => [...slot(c, "main").querySelectorAll('[role="img"][aria-label]')].map(el => el.getAttribute("aria-label"));
/** The Issues tab's count. */
const issueCount = (c: HTMLElement) => within(slot(c, "end")).getByRole("tab", { name: /^Issues/ }).textContent;
/** The issues of a title the inspector's Issues tab lists. */
const titled = (c: HTMLElement, title: string) => [...slot(c, "end").querySelectorAll("[data-roster-issue]")].filter(el => el.querySelector("button")?.textContent === title);
afterEach(() => { setRosterPayProbe(undefined); });

describe("one history over the Roster's records (#1369)", () => {
    test("B5 — accepting a proposal is one step across records: the duty and the week's dismissal are drafted together, and undone together", async () => {
        // The warehouse's roster with no check of its own on a draft: a new duty saves with the fields the app's `values` give it.
        const { container: c } = await h.mount(warehouseRoster());
        await press(within(proposal(c, "s317")!).getByRole("button", { name: "Accept proposal for N. Ochre" }));
        expect(proposal(c, "s317")).toBeNull();
        expect(drafted(c, "N. Ochre")).toHaveLength(1);
        // One Undo takes both back: the duty, and the week's dismissal of the suggestion.
        await press(history(c, editingMessages.undo()));
        expect(proposal(c, "s317")).not.toBeNull();
        expect(drafted(c, "N. Ochre")).toHaveLength(0);
        expect(history(c, editingMessages.undo())).toHaveProperty("disabled", true);
        await press(history(c, editingMessages.redo()));
        expect(proposal(c, "s317")).toBeNull();
        expect(drafted(c, "N. Ochre")).toHaveLength(1);
        await press(history(c, editingMessages.apply()));
        // Saved, each record's changes its own request: the duty, and the week's dismissal.
        expect(mutated().sort()).toEqual([ex.rosterDuties.name, ex.rosterWeeks.name].sort());
        expect((await h.read(ex.rosterWeeks)).get(START)!.dismissed.has("s317")).toBe(true);
        const added = [...(await h.read(ex.rosterDuties)).values()].filter(duty => duty.who.type === "staff" && duty.who.value === "nochre"
            && sameDate(duty.start, at("2028-03-09T22:00:00")));
        expect(added).toHaveLength(1);
        expect([added[0]!.team, added[0]!.shift, added[0]!.end]).toEqual(["inbound", "night", at("2028-03-10T06:00:00")]);
        // Its own fields, the app's `values` of it (#1526): half an hour's break on the eight-hour night, and its team's cost centre.
        expect([added[0]!.unpaidBreak, added[0]!.agreed, added[0]!.costCentre, added[0]!.note]).toEqual([30, none, "CC-IN", ""]);
    });

    test("B6 — Save sends each record's changes as its own request: the duties' door refusing keeps their drafts, and the week's commit stands", async () => {
        // The warehouse has locked its duties: their patch door refuses every change, naming why.
        const { container: c } = await h.mount(warehouseRoster({ locked: true }));
        await press(within(assignment(c, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await press(within(proposal(c, "s318")!).getByRole("button", { name: "Reject proposal for B. Pumice" }));
        await press(history(c, editingMessages.apply()));
        expect(mutated().sort()).toEqual([ex.rosterLockedDuties.name, ex.rosterWeeks.name].sort());
        // The week's dismissal committed; the duties' write refused, its draft kept.
        expect((await h.read(ex.rosterWeeks)).get(START)!.dismissed.has("s318")).toBe(true);
        expect((await h.read(ex.rosterLockedDuties)).has("s37")).toBe(true);
        expect(assignment(c, "s37").hasAttribute("data-removed")).toBe(true);
        expect(c.querySelector('[data-session-banner="rejected"]')?.textContent).toContain("the roster is locked for the week");
        expect(proposal(c, "s318")).toBeNull();
    });

    test("B7 — Publish saves the week's records first, then writes its status, and the week is read-only", async () => {
        const { container: c } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(c, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await press(history(c, "Publish week"));
        // The duties' Save first; the week's status once the duties read back as saved.
        expect(mutated()).toEqual([ex.rosterDuties.name, ex.rosterWeeks.name]);
        expect((await h.read(ex.rosterDuties)).has("s37")).toBe(false);
        const week = (await h.read(ex.rosterWeeks)).get(START)!;
        expect(week.state.type).toBe("issued");
        expect(c.querySelector("[data-roster-readonly]")).not.toBeNull();
        expect(slot(c, "toolbar").querySelector("[data-roster-status]")?.textContent).toBe("Published");
    });

    test("B7 — the status is written over the week's row as the Save left it: another session's write just after the Save, and the Save's own dismissal, both stand", async () => {
        // The weeks read by key (`entries`): the Roster holds no copy of the record, only what it reads of the week.
        const { container: c } = await h.mount(ex.rosterWindowed);
        // From the week it opens on, which the weeks record holds no row of, back to the week before, and its Thursday: the
        // day's proposals.
        await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: "[" }); });
        await settle();
        await press(within(slot(c, "toolbar")).getByRole("radio", { name: "Thu" }));
        const before = (await h.read(ex.rosterWeeks)).get(START)!;
        // A dismissal drafted on the week's row: Publish saves it before it writes the status.
        await press(within(proposal(c, "s318")!).getByRole("button", { name: "Reject proposal for B. Pumice" }));
        // The weeks' Save commits, and another session dismisses N. Ochre's suggestion just after it, before the Roster
        // reads its own back: what it reads back is its own dismissal beside the other's.
        await h.followed(ex.rosterWeeks, () => { fireEvent.click(history(c, "Publish week")); }, now => {
            const week = now.get(START)!;
            now.set(START, { ...week, dismissed: new SortedSet([...week.dismissed, "s317"], compareFor(StringType)) });
            return now;
        });
        await waitFor(async () => expect((await h.read(ex.rosterWeeks)).get(START)!.state.type).toBe("issued"));
        await settle();
        const published = (await h.read(ex.rosterWeeks)).get(START)!;
        expect([...published.dismissed]).toEqual([...before.dismissed, "s317", "s318"].sort(compareFor(StringType)));
        expect(slot(c, "toolbar").querySelector("[data-roster-status]")?.textContent).toBe("Published");
    });

    test("B7 — a Save that fails leaves the week a draft, its drafts kept: the status is never written over unsaved duties", async () => {
        const { container: c } = await h.mount(warehouseRoster({ locked: true }));
        await press(within(assignment(c, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        await press(history(c, "Publish week"));
        expect(mutated()).toEqual([ex.rosterLockedDuties.name]);
        expect((await h.read(ex.rosterWeeks)).get(START)!.state.type).toBe("open");
        expect(assignment(c, "s37").hasAttribute("data-removed")).toBe(true);
        expect(c.querySelector('[data-session-banner="rejected"]')).not.toBeNull();
        expect(c.querySelector("[data-roster-readonly]")).toBeNull();
    });

    test("B7 — a week with no row whose `values` fail as they run publishes nothing: the Save stands, the week stays a draft, and the console says why", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            // The warehouse's roster whose new week's approver cannot be made (#1526); to the week after its own, which the
            // weeks record holds no row of, and a request drafted there.
            const { container: c } = await h.mount(warehouseRoster({ failingValues: true }));
            await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: "]" }); });
            await settle();
            const before = await h.read(ex.rosterDuties);
            await press(within(cell(c, 4, "inbound", "night")).getByRole("button", { name: "Request Northside Staffing" }));
            await press(history(c, "Publish week"));
            // The duties' Save commits; the week's row, made only as its status is written, fails, and none of it is written.
            expect(mutated()).toEqual([ex.rosterDuties.name]);
            expect([...(await h.read(ex.rosterDuties)).keys()].filter(key => !before.has(key))).toHaveLength(1);
            expect((await h.read(ex.rosterWeeks)).has(NEXT)).toBe(false);
            expect(logged).toHaveBeenCalledWith(expect.stringMatching(/^\[Roster\] the period's row could not be made from the app's values:$/), expect.anything());
            // The week stays a draft, taking gestures.
            expect(c.querySelector("[data-roster-readonly]")).toBeNull();
            expect(slot(c, "toolbar").querySelector("[data-roster-status]")?.textContent).not.toBe("Published");
        } finally {
            logged.mockRestore();
        }
    });

    test("B8 — a published week is read-only in every layout, phones included", async () => {
        const { container: c } = await h.mount(ex.rosterPublished);
        const toolbar = within(slot(c, "toolbar"));
        expect(c.querySelector("[data-roster-readonly]")).not.toBeNull();
        expect(slot(c, "toolbar").querySelector("[data-roster-status]")?.textContent).toBe("Published");
        expect(c.querySelector("[data-roster-grip], [data-roster-chip-action], [data-roster-action]")).toBeNull();
        expect(toolbar.queryByRole("button", { name: editingMessages.apply() })).toBeNull();
        // Publish keeps its slot, as on every week of a Roster that publishes and edits (#1398, CL1): there, and off.
        expect(toolbar.getByRole("button", { name: "Publish week" }).hasAttribute("disabled")).toBe(true);
        await press(toolbar.getByRole("radio", { name: "People" }));
        expect(within(slot(c, "main")).queryAllByRole("button", { name: /assign/i })).toEqual([]);
        await width(390);
        const main = within(slot(c, "main"));
        for (const name of ["Edit", "Move", "Remove", "Restore", "Accept", "Reject", "Edit targets"]) expect(main.queryAllByRole("button", { name })).toEqual([]);
        expect(main.queryAllByRole("button", { name: /assign|request/i })).toEqual([]);
        await press(toolbar.getByRole("radio", { name: "Shifts" }));
        for (const name of ["Edit", "Move", "Remove", "Edit targets"]) expect(main.queryAllByRole("button", { name })).toEqual([]);
        expect(main.queryAllByRole("button", { name: /assign|request/i })).toEqual([]);
    });

    test("B9 — two sessions' edits of different duties of one week both commit; the same duty, removed here and noted there, waits in the second's conflicts, named by whose it is", async () => {
        const { container: c } = await h.mount(ex.rosterWarehouse);
        await press(within(assignment(c, "s37")).getByRole("button", { name: "Remove C. Clover" }));
        // Another session notes D. Bracken's Thursday between this Save's read and its commit: another duty, both commit.
        await h.race(ex.rosterDuties, () => { fireEvent.click(history(c, editingMessages.apply())); },
            now => { now.set("s14", { ...now.get("s14")!, note: "asked to swap" }); return now; });
        const duties = await h.read(ex.rosterDuties);
        expect(duties.has("s37")).toBe(false);
        expect(duties.get("s14")!.note).toBe("asked to swap");
        expect(c.querySelector("[data-session-banner]")).toBeNull();
        // Then both sessions edit R. Birch's Thursday: this one's Save is refused, and its draft is carried over to the duty
        // as the other left it — the removal waits to be chosen, Save off; the other's note stands.
        await press(within(assignment(c, "s10")).getByRole("button", { name: "Remove R. Birch" }));
        await h.race(ex.rosterDuties, () => { fireEvent.click(history(c, editingMessages.apply())); },
            now => { now.set("s10", { ...now.get("s10")!, note: "covering for Tuesday" }); return now; });
        await waitFor(() => {
            expect([...c.querySelectorAll("[data-session-banner]")].map((b) => b.getAttribute("data-session-banner")), slot(c, "banners").textContent ?? "").toEqual(["conflicts"]);
            expect(slot(c, "toolbar").textContent).not.toContain(editingMessages.historyStatus({ status: "carrying" }));
        });
        // Save waits aria-disabled while a conflict does, never disabled: it keeps the focus, and its tooltip says why.
        expect(history(c, editingMessages.apply()).getAttribute("aria-disabled")).toBe("true");
        // Named as the Roster names a duty: whose it is.
        const [card, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        expect([card!.item, card!.yours]).toEqual(["R. Birch", "Yours, Removed"]);
        expect(assignment(c, "s10").hasAttribute("data-removed")).toBe(true);
        expect((await h.read(ex.rosterDuties)).get("s10")!.note).toBe("covering for Tuesday");
    });

    test("B9 — two Saves at once, of different fields of one duty: the one that lands first reads its own back beside the other's and is done, never left waiting on it", async () => {
        const { container: c } = await h.mount(ex.rosterWarehouse);
        await drop(assignment(c, "s37"), cell(c, 4, "picking", "late"));
        // The other session's note on the same duty commits just after this Save, before this session has read its own back.
        await h.followed(ex.rosterDuties, () => { fireEvent.click(history(c, editingMessages.apply())); },
            now => { now.set("s37", { ...now.get("s37")!, note: "asked to swap" }); return now; });
        const saved = (await h.read(ex.rosterDuties)).get("s37")!;
        expect([saved.team, saved.shift, saved.note]).toEqual(["picking", "late", "asked to swap"]);
        await waitFor(() => {
            expect(slot(c, "toolbar").textContent).not.toContain(editingMessages.historyStatus({ status: "reconciling" }));
            expect(assignment(c, "s37").hasAttribute("data-drafted")).toBe(false);
        });
        expect(c.querySelector("[data-session-banner]")).toBeNull();
    });

    test("B9 — a duty moved here and to other times there is one conflict, its dates whole on each side", async () => {
        const { container: c } = await h.mount(ex.rosterWarehouse);
        await drop(assignment(c, "s37"), cell(c, 4, "picking", "late"));
        // Another session moves the same duty to other times of its day.
        const duties = await h.read(ex.rosterDuties);
        duties.set("s37", { ...duties.get("s37")!, start: at("2028-03-09T07:00:00"), end: at("2028-03-09T15:00:00") });
        await h.patch(ex.rosterDuties, duties);
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')?.textContent).toContain(editingMessages.bannerConflicts({ n: 1, count: "1" })));
        expect(await conflictCards(c)).toHaveLength(1);
        expect(document.querySelector("[data-conflict-card]")!.textContent).toContain(editingMessages.conflictDates());
    });

    test("B9 — a duty given another position and activity here, and others there, is a conflict of each, every side named by its label and never by its key", async () => {
        const { container: c } = await h.mount(ex.rosterWarehouse);
        await press(assignment(c, "s37"));
        for (const [field, label] of [["position", "Deputy supervisor"], ["activity", "Unloading"]] as const) {
            await press(slot(c, "end").querySelector<HTMLElement>(`[data-field="${field}"] [data-scope=select][data-part=trigger]`));
            await press(within(screen.getByRole("listbox")).getByRole("option", { name: label }));
        }
        // Another session gives the same duty a position and an activity of its own.
        const duties = await h.read(ex.rosterDuties);
        duties.set("s37", { ...duties.get("s37")!, role: "acting", task: some("rcvqa") });
        await h.patch(ex.rosterDuties, duties);
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        expect((await conflictCards(c)).map(({ item, yours, theirs }) => [item, yours, theirs])).toEqual([
            ["C. Clover", "Yours, Deputy supervisor", "Theirs, Acting supervisor, Changed since you started editing · was Associate"],
            ["C. Clover", "Yours, Unloading", "Theirs, Receiving QA, Changed since you started editing · was Put-away"],
        ]);
    });

    test("B11 — coverage, pay and checks read every duty of the week, whatever the rail shows; a fit is sent none of them and answers of the staff it reads", async () => {
        const { container: c, store } = await open(ex.rosterWarehouse);
        const coverage = marks(c), cost = stat(c, "Cost"), issues = issueCount(c);
        expect(amount(cost)).toBeGreaterThan(0);
        await narrow(store, "rosterWarehouse", "people", new Map<string, Choice>([["name", variant("prefix", "C. Clo")]]));
        const people = [...slot(c, "main").querySelectorAll("[data-roster-assignment]:not([data-request])")];
        expect(people.map(el => el.getAttribute("data-roster-assignment"))).toEqual(["s37"]);
        expect(marks(c)).toEqual(coverage);
        expect(stat(c, "Cost")).toBe(cost);
        expect(issueCount(c)).toBe(issues);
        // A Find fix asks the fit its question and the page's scope, and sends no duty and no person (#1624): the rail's
        // narrowing is not sent, and the function reads the week and the leads for itself, the rail's narrowing notwithstanding.
        await press(within(slot(c, "end")).getByRole("tab", { name: /^Issues/ }));
        await press(within(slot(c, "end")).getAllByRole("button", { name: "Find a lead" })[0]);
        await waitFor(() => expect(h.fits.answers()).toHaveLength(1));
        const asked = h.fits.requests()[0]!;
        expect([Object.keys(asked).sort(), asked.scope.size]).toEqual([["need", "scope", "slot", "start"], 0]);
        // Its answer names the leads, J. Quartz among them, whom the rail hides.
        expect(h.fits.answers()[0]!.people.get("jquartz")?.type).toBe("fits");
    });

    test("B15 — a new duty's key is minted unique in its record: a key the week holds is passed over, and so is one a draft holds", async () => {
        offering(["s37", "e5c3a1f0-0000-4000-8000-000000000001", "e5c3a1f0-0000-4000-8000-000000000001", "e5c3a1f0-0000-4000-8000-000000000002"]);
        // The warehouse's roster with no check of its own on a draft: a request saves with the fields the app's `values` give it.
        const { container: c } = await h.mount(warehouseRoster());
        const before = await h.read(ex.rosterDuties);
        await press(within(cell(c, 4, "inbound", "night")).getByRole("button", { name: "Request Northside Staffing" }));
        await press(within(cell(c, 4, "inbound", "late")).getByRole("button", { name: "Request Northside Staffing" }));
        await press(history(c, editingMessages.apply()));
        const after = await h.read(ex.rosterDuties);
        const added = [...after.keys()].filter(key => !before.has(key));
        expect(added).toEqual(["e5c3a1f0-0000-4000-8000-000000000001", "e5c3a1f0-0000-4000-8000-000000000002"]);
        expect(after.get("e5c3a1f0-0000-4000-8000-000000000001")!.who).toEqual(variant("agency", "northside"));
        expect(equalFor(ex.WarehouseDuty)(after.get("s37")!, before.get("s37")!)).toBe(true);
    });

    test("B15 — over a record read whole, a key another week holds is passed over too: the key is unique across every period", async () => {
        // Another session books W-01 a duty a month on, a week no window of the Roster reads.
        const duties = await h.read(ex.minimalDuties);
        duties.set("far-1", { person: "w-01", start: at("2028-04-03T06:00:00"), end: at("2028-04-03T14:00:00"), shift: "early", team: "inbound" });
        await h.patch(ex.minimalDuties, duties);
        offering(["far-1", "c-1", "c-2", "c-3"]);
        const { container: c } = await h.mount(ex.rosterMinimal);
        await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: "]" }); });
        await settle();
        await press(within(c).getByRole("button", { name: "Copy previous week" }));
        await press(history(c, editingMessages.apply()));
        const after = await h.read(ex.minimalDuties);
        expect([...after.keys()].sort()).toEqual(["c-1", "c-2", "c-3", "d-1", "d-2", "d-3", "far-1"]);
        expect(after.get("far-1")!.start).toEqual(at("2028-04-03T06:00:00"));
    });

    test("B17 — pay is asked a person at a time: a change asks again for the person it touched alone, and every total follows", async () => {
        const asked: string[] = [];
        setRosterPayProbe(who => { asked.push(who.type === "person" ? who.value : `request:${who.value}`); });
        const { container: c } = await h.mount(ex.rosterWarehouse);
        // Mounted, the pay is asked once for each person rostered this week, and once for the agency's requests.
        const week = weekDuties(await h.read(ex.rosterDuties), START);
        const rostered = new Set([...week.values()].map(duty => duty.who.type === "staff" ? duty.who.value : `request:${duty.who.value}`));
        expect(new Set(asked)).toEqual(rostered);
        expect(asked).toHaveLength(rostered.size);
        // The week's totals: the inspector's summary over the week.
        const toolbar = within(slot(c, "toolbar"));
        await press(toolbar.getByRole("radio", { name: "Week" }));
        await press(within(slot(c, "end")).getByRole("tab", { name: /^Issues/ }));
        const overtime = titled(c, "Overtime not agreed").length;
        await press(within(slot(c, "end")).getByRole("tab", { name: "Details" }));
        const cost = amount(stat(c, "Cost"));
        asked.splice(0);
        // A. Alder works 32 of his 38 hours; a Wednesday duty takes him past them, and the last of his week is overtime.
        await drop(await libraryCard(c, "A. Alder"), cell(c, 3, "inbound", "early"));
        expect(asked).toEqual(["aalder"]);
        await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: "Escape" }); });
        await settle();
        // His Wednesday, new: 7.5 h of ordinary time at 42 — its eight hours less the half hour's break the app's `values` give it;
        // his Saturday: 6.5 h at 42, 1.5 h at the OT1 rate of 63, where it was 8 h at 42.
        expect(amount(stat(c, "Cost")) - cost).toBe(7.5 * 42 + 6.5 * 42 + 1.5 * 63 - 8 * 42);
        // The warehouse's check is given the pay: his Saturday is overtime nobody agreed.
        await press(within(slot(c, "end")).getByRole("tab", { name: /^Issues/ }));
        expect(titled(c, "Overtime not agreed")).toHaveLength(overtime + 1);
        // His Saturday's pay, by the warehouse's codes.
        await press(toolbar.getByRole("radio", { name: "Day" }));
        await press(toolbar.getByRole("radio", { name: "Sat" }));
        await press(assignment(c, "s4"));
        const pay = slot(c, "end").querySelector("[data-roster-pay]")?.textContent ?? "";
        expect(pay).toContain("ORD");
        expect(pay).toContain("OT1");
        // And its Details name the check's issue on it.
        expect(within(slot(c, "end").querySelector<HTMLElement>('[data-roster-inspector="details"]')!).getByText("Overtime not agreed")).toBeTruthy();
    });
});

describe("the conflicts example (rosterConflicts)", () => {
    test("a duty moved to another shift here, then Someone else saves, is one conflict, its times whole on each side, named by whose it is, its shift and its group by their labels", async () => {
        const { container: c } = await h.mount(ex.rosterConflicts);
        await drop(assignment(c, "d-1"), cell(c, 0, "dispatch", "late"));
        // Someone else's save moves every duty half an hour later: theirs and the move here differ.
        await press(within(c).getByRole("button", { name: "Someone else saves" }));
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        const [card, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        expect(card!.item).toBe("Ada Brook");
        expect(document.querySelector("[data-conflict-card]")!.textContent).toContain(editingMessages.conflictDates());
        expect(card!.yours).toContain(" · Shift: Late · Team: Dispatch");
        expect(card!.theirs).toContain(" · Shift: Early · Team: Inbound");
        expect(assignment(c, "d-1").hasAttribute("data-conflict")).toBe(true);
    });

    test("Theirs takes the duty back to its own shift and group with their times, nothing left to save; Yours keeps it where it was moved, and Save sends the move whole", async () => {
        const { container: c } = await h.mount(ex.rosterConflicts);
        await drop(assignment(c, "d-1"), cell(c, 0, "dispatch", "late"));
        await press(within(c).getByRole("button", { name: "Someone else saves" }));
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        const theirs = (await h.read(ex.rosterConflictDuties)).get("d-1")!;
        await press((await conflictCards(c))[0]!.radio("source"));
        // Their times, and their shift and group with them: the duty is theirs whole, and nothing is left to save.
        await waitFor(() => expect(cell(c, 0, "inbound", "early").contains(assignment(c, "d-1"))).toBe(true));
        expect(document.body.textContent).toContain(editingMessages.conflictsSettledNothing({ n: 1, count: "1" }));
        // Undo takes the choice back; Yours keeps the duty where it was moved.
        await press(history(c, "Undo"));
        await press((await conflictCards(c))[0]!.radio("draft"));
        await waitFor(() => expect(cell(c, 0, "dispatch", "late").contains(assignment(c, "d-1"))).toBe(true));
        await press(within(slot(c, "toolbar")).getByRole("button", { name: "Save" }));
        await waitFor(async () => expect((await h.read(ex.rosterConflictDuties)).get("d-1")!.shift).toBe("late"));
        const saved = (await h.read(ex.rosterConflictDuties)).get("d-1")!;
        // The move whole: its shift, its group and the late shift's times, over theirs.
        expect([saved.shift, saved.team, saved.start.getTime() !== theirs.start.getTime()]).toEqual(["late", "dispatch", true]);
    });

    test("from another week, its card names the duty by whose it is, and Go to goes back to its week, opens its group and selects it", async () => {
        const { container: c } = await h.mount(ex.rosterConflicts);
        await drop(assignment(c, "d-1"), cell(c, 0, "dispatch", "late"));
        await press(within(c).getByRole("button", { name: "Someone else saves" }));
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        // Its group folded, and the next week shown: the duty is drawn nowhere.
        await press(c.querySelector('[data-roster-group="dispatch"]'));
        await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: "]" }); });
        await settle();
        expect(assignment(c, "d-1")).toBeNull();
        const [card] = await conflictCards(c);
        expect(card!.item).toBe("Ada Brook");
        await press(card!.goTo());
        await waitFor(() => expect(assignment(c, "d-1")?.hasAttribute("data-selected")).toBe(true));
        expect(c.querySelector('[data-roster-group="dispatch"]')!.getAttribute("aria-expanded")).toBe("true");
    });
});
