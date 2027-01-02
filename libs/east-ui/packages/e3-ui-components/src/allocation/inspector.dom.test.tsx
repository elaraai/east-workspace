/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Inspector (#1331) over the kiln yard, through the dispatcher, the shared
 * drag layer and the yard's fit served by name: a free slot (A60), a
 * reservation (A61), a resource (A62), the summary (A63, A89), the Issues tab
 * (A64), the drop list (A34, A86), the refusal's note (A40), the connector's
 * Chooser (A8, A21), the words and the marks (A85, A90), the booking kind's own
 * form, a published day and pointer motion (A35). Every word and figure the
 * mock draws for the same day is the mock's; every fit is the yard's answer.
 * Its tabs and a booking are `inspector-bin.dom.test.tsx`'s, the helpers
 * `inspector.test-utils.tsx`'s.
 */
import { describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { none, some } from "@elaraai/east";
import { editingMessages, formatters } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { conflictCards, retypeNumber } from "../e3-web-mount.test-utils.js";
import { act, allocationHarness, offering, settle, slot } from "./harness.test-utils.js";
import { allocationWords } from "./model.js";
import { pane, details, issuesTab, activeTab, card, chooser, connector, freeRow, row, tableRow, requestCard, resourceCard, toolbar, save, text, headOf, actions, banners, rowsOf, mates, keyField, press, key, tab, button, reveal, hover, over, release, cancel, placing, bestOf, whyOf, hour, inspectorKit } from "./inspector.test-utils.js";

const h = allocationHarness();
const { open, answerTo } = inspectorKit(h);
/** The Table's row of B-1's free hours from midnight, selected. */
async function freeSlot(c: HTMLElement) { await press((await freeRow(c)).querySelector("span")); }
/** What a Chooser offers in the sections a name begins: each option's name, its line and whether it can be chosen. */
const offered = (section: string) => [...chooser().querySelectorAll(`[role=group][aria-label^="${section}"] [role=option]`)].map(o => o.textContent!);

describe("a free slot (A60)", () => {
    test("A60 — `Lane · Free`, `B-1 · 00:15`, `Tue 11 · no request`; every request it can book, overdue first; one chosen is booked there", async () => {
        const c = await open(ex.allocationTable);
        await freeSlot(c);
        expect(headOf(c)).toEqual({ kind: "Lane", title: "B-1 · 00:15", when: "Tue 11 · no request", status: "Free", tone: "neutral", chip: null });
        await press(details(c).querySelector("[data-allocation-book-open]"));
        const books = offered("Book ");
        expect(books.map(text => /LD-\d+/.exec(text)![0])).toEqual(["LD-2231", "LD-2232", "LD-2233", "LD-2234", "LD-2235", "LD-2236"]);
        expect(books[0]).toContain("BRK · R2 · spec MC12 · overdue");
        offering(["N1"]);
        await press(within(chooser()).getByRole("option", { name: /LD-2231/ }));
        expect(tableRow(c, "booking:N1").querySelector("[data-allocation-chip=request]")!.textContent).toContain("LD-2231");
    });

    test("A60 — Reserve a resource: the first that have nothing that day, each as the fit says of it; Reserve holds the slot on it", async () => {
        const c = await open(ex.allocationTable);
        await freeSlot(c);
        const options = [...details(c).querySelectorAll<HTMLElement>("[data-allocation-reserve] [data-allocation-option]")];
        expect(options.map(o => o.getAttribute("data-allocation-option"))).toEqual(["K-103", "K-104", "K-107", "K-110", "K-204"]);
        for (const option of options) {
            const key = option.getAttribute("data-allocation-option")!, { reserve } = answerTo(ask => ask.type === "take" && ask.value.resource === key);
            const says = reserve.type === "none" ? undefined : reserve.value.type === "fits" ? reserve.value.value.why : reserve.value.value.reason;
            expect([option.querySelector("[title]")!.textContent, within(option).getByRole<HTMLButtonElement>("button").disabled]).toEqual([says, reserve.type === "none" || reserve.value.type !== "fits"]);
        }
        const fits = options.find(option => !within(option).getByRole<HTMLButtonElement>("button").disabled)!;
        offering(["V1"]);
        await press(button(fits, "Reserve"));
        expect([tableRow(c, "booking:V1").getAttribute("data-kind"), text(tableRow(c, "booking:V1").querySelector("[data-allocation-chip=resource]"))]).toEqual(["reserved", fits.getAttribute("data-allocation-option")]);
    });
});

describe("a reservation (A61)", () => {
    /** A new reservation of B-1 00:15 on K-305, V1: its card dropped from the Library, selected. */
    async function reserved() {
        const c = await open();
        await press(within(slot(c, "start")).getAllByRole("tab").find(t => t.textContent!.startsWith("Resources")));
        await hover(resourceCard(c, "K-305"), c.querySelector(`[data-allocation-cell="B-1|${hour(0, 15).getTime()}"]`)!);
        offering(["V1"]);
        await release();
        await press(card(c, "V1"));
        return c;
    }

    test("A61 — `New reservation`, `Added · unsaved`, `B-1 · 00:15`, its resource, which opens, and Remove", async () => {
        const c = await reserved();
        expect(headOf(c)).toEqual({ kind: "New reservation", title: "B-1 · 00:15", when: "Tue 11 · no request yet", status: "Added · unsaved", tone: "neutral", chip: "New" });
        expect(button(details(c), "Remove").getAttribute("title")).toBe("Remove the reservation · its bin becomes free");
        await press(within(details(c).querySelector<HTMLElement>("[data-allocation-assigned]")!).getByRole("button", { name: "K-305" }));
        expect(headOf(c)).toMatchObject({ kind: "Resource", title: "K-305" });
        expect(text(details(c).querySelector("[data-allocation-fill]"))).toBe("0 m³ · takes 4–10");
    });

    test("its key stands among its facts, a field read only — what Search Records finds it by; a new one's, the key it is minted, a draft until Save (#1398)", async () => {
        const c = await reserved();
        expect(keyField(details(c).querySelector<HTMLElement>("[data-allocation-reservation]")!)).toEqual({ label: "Key", value: "V1", readOnly: true, dirty: true });
        await press(save(c));
        await press(card(c, "V1"));
        expect(keyField(details(c).querySelector<HTMLElement>("[data-allocation-reservation]")!)).toEqual({ label: "Key", value: "V1", readOnly: true, dirty: false });
    });

    test("A61 — Book a request: each checked against the resource, one take of it — refused with why; a fit fills the reservation", async () => {
        const c = await reserved(), asked = h.fits.calls("yard_fit");
        await press(details(c).querySelector("[data-allocation-book-open]"));
        expect(h.fits.calls("yard_fit")).toBe(asked + 1);
        const take = answerTo(ask => ask.type === "take" && ask.value.resource === "K-305"), refusal = take.requests.get("LD-2232")!;
        expect(offered("Doesn’t fit").find(o => o.includes("LD-2232"))).toContain(refusal.type === "refused" ? refusal.value.reason : "never");
        expect(take.requests.get("LD-2235")!.type).toBe("fits");
        offering(["N1"]);
        await press(within(chooser()).getByRole("option", { name: /LD-2235/ }));
        expect(card(c, "V1")).toBeNull();
        expect(text(card(c, "N1").querySelector("[data-allocation-to]"))).toBe("K-305");
    });

    test("A61 — Remove frees the slot; a committed reservation moved says `was …`, and Revert puts it back", async () => {
        const c = await reserved();
        await press(save(c));
        await press(card(c, "V1"));
        expect([headOf(c).kind, headOf(c).status, headOf(c).tone]).toEqual(["Reservation V1", "Reserved", "info"]);
        await hover(card(c, "V1"), c.querySelector(`[data-allocation-cell="B-2|${hour(0, 35).getTime()}"]`)!);
        await release();
        expect([headOf(c).status, headOf(c).title]).toEqual(["Moved · unsaved", "B-2 · 00:35"]);
        await press(button(details(c), "Revert"));
        expect(headOf(c).title).toBe("B-1 · 00:15");
        await press(button(details(c), "Remove"));
        expect(card(c, "V1")).toBeNull();
    });
});

describe("a resource (A62)", () => {
    test("A62 — `Resource`, Check, `K-207`, `Hall B · min 20 m³ · max 40 m³`; its banner; today's fill and meter; Prior job · Hold · Next job, in the app's words; its bookings today", async () => {
        const c = await open();
        await press(await reveal(c, "K-207"));
        expect(headOf(c)).toEqual({ kind: "Resource", title: "K-207", when: "Hall B · min 20 m³ · max 40 m³ · Tue 11", status: "Check", tone: "warning", chip: null });
        expect(banners(c)).toEqual([["Over max", "Over maxK-207 holds 44 m³ against a 40 m³ max · 4 m³ over."]]);
        const fill = details(c).querySelector<HTMLElement>("[data-allocation-fill-section]")!;
        expect([text(fill.querySelector("[data-allocation-fill]")), fill.querySelector("[data-allocation-fill]")!.getAttribute("data-tone")]).toEqual(["44 m³ · max 40 · 4 over", "danger"]);
        expect(rowsOf(fill.querySelector("[data-allocation-facts]"))).toEqual([
            ["Prior job", "job C-3148 · released Fri 7", null], ["Hold", "Tue 11 to Wed 19 · 9 d", null], ["Next job", "Thu 20 · 0 d spare", null],
        ]);
        expect(mates(c)).toEqual([["06:36", "B-2", "LD-2207", "44 m³"]]);
    });

    test("A62, A85 — busy: `busy until Fri 14`, `no bookings today`; free: `not started` and `none planned to Thu 20`; held into its next fill in warn", async () => {
        const c = await open();
        await press(await reveal(c, "K-503"));
        expect([headOf(c).status, rowsOf(details(c).querySelector("[data-allocation-facts]"))[1]![1]]).toEqual(["Busy", "busy until Fri 14"]);
        expect(details(c).querySelector("[data-allocation-bookings]")!.textContent).toBe("Bookings on it todayno bookings today");
        await press(await reveal(c, "K-601"));
        const facts = details(c).querySelector("[data-allocation-facts]")!;
        expect([headOf(c).status, ...rowsOf(facts).map(r => r[1])]).toEqual(["Free", "empty in the plan", "not started", "none planned to Thu 20"]);
        expect(facts.children[3]!.hasAttribute("data-absent")).toBe(true);
        await press(await reveal(c, "K-105"));
        expect(rowsOf(details(c).querySelector("[data-allocation-facts]"))[2]).toEqual(["Next job", "Mon 17 · hold overlaps it by 2 d", "warning"]);
    });

});

describe("the summary (A63, A89)", () => {
    test("A63 — `Plan · Tue 11 May`, the title, `3 lanes · 33 resources`; what is booked, the resources in use and Changes", async () => {
        const c = await open();
        expect(headOf(c)).toMatchObject({ kind: "Plan · Tue 11 May", title: "Kiln loading", when: "3 lanes · 33 resources" });
        const stats = () => [...details(c).querySelectorAll<HTMLElement>("[data-allocation-stat]")].map(s => [...s.children].map(e => e.textContent).concat([s.children[1]!.getAttribute("data-tone") ?? ""]));
        expect(stats()).toEqual([["Requests", "21", "556 m³", ""], ["Resources", "21 of 33", "in use today", ""], ["Changes", "0", "all saved", ""]]);
        expect(details(c).querySelector("[data-allocation-scope]")).toBeNull();
        // A draft is counted, and Save is named.
        await press(card(c, "3113"));
        await key(c, "Delete");
        await key(c, "Escape");
        expect(stats()[2]!.slice(0, 2)).toEqual(["Changes", "1"]);
    });

    test("A63 — the narrowing's note: `10 of 33 resources visible · fits, checks and totals include all`", async () => {
        const c = await open();
        await press(toolbar(c).getByRole("button", { name: "Halls" }));
        await vi.waitFor(() => expect(text(details(c).querySelector("[data-allocation-scope]"))).toBe("19 of 33 resources visible · fits, checks and totals include all"));
        // The counts are the whole day's.
        expect(details(c).querySelector("[data-allocation-stats]")!.textContent).toContain("21 of 33");
    });
});

describe("Issues (A64)", () => {
    test("A64 — grouped, each with its mark and its count; an issue's title and `Show →`, its detail and its fix; the app's listed, not counted", async () => {
        const c = await open();
        await tab(c, "Issues");
        const groups = [...issuesTab(c).querySelectorAll<HTMLElement>("[data-allocation-issue-group]")];
        expect(groups.map(g => [g.firstElementChild!.textContent, g.firstElementChild!.getAttribute("data-tone"), g.firstElementChild!.querySelector("svg")?.getAttribute("data-icon") ?? null])).toEqual([
            ["Overlaps the next job2", "warning", "triangle-exclamation"], ["Over max1", "danger", "circle-exclamation"], ["Spec mismatch11", null, null],
        ]);
        const over = groups[1]!.querySelector<HTMLElement>("[data-allocation-issue]")!;
        expect([...over.children].map(e => e.textContent)).toEqual(["K-207Show", "44 m³ · max 40 · 4 over · over max", "Move LD-2207…"]);
        // The tab counts warnings and dangers, never the yard's neutral Spec mismatch.
        expect(activeTab(c)).toBe("Issues 3");
        expect(groups[2]!.querySelectorAll("[data-allocation-issue]")).toHaveLength(11);
        expect(groups[2]!.querySelector("[data-allocation-issue] button:not([type=button])")).toBeNull();
    });

    test("A64 — `Show →` selects its resource or its booking in Details; a fix opens the booking's resource Chooser", async () => {
        const c = await open();
        await tab(c, "Issues");
        const over = issuesTab(c).querySelector<HTMLElement>('[data-allocation-issue-group="over"] [data-allocation-issue]')!;
        await press(button(over, "Show"));
        expect([activeTab(c), headOf(c).kind, headOf(c).title]).toEqual(["Details", "Resource", "K-207"]);
        await tab(c, "Issues");
        await press(button(issuesTab(c).querySelector<HTMLElement>('[data-allocation-issue-group="over"] [data-allocation-issue]')!, "Move LD-2207…"));
        expect([activeTab(c), headOf(c).kind]).toEqual(["Details", "Booking 3109"]);
        expect(chooser()).not.toBeNull();
        await tab(c, "Issues");
        await press(button(issuesTab(c).querySelector<HTMLElement>('[data-allocation-issue-group="custom:Spec mismatch"] [data-allocation-issue]')!, "Show"));
        expect(headOf(c).kind).toBe("Booking 3102");
    });

    test("A64 — not linked: its fix `Choose a resource` opens the booking's Chooser; with none: `No issues`, and what that means", async () => {
        const c = await open();
        await press(card(c, "3113"));
        await press(button(details(c), "Unlink"));
        await tab(c, "Issues");
        const unlinked = issuesTab(c).querySelector<HTMLElement>('[data-allocation-issue-group="unlinked"]')!;
        expect(unlinked.firstElementChild!.textContent).toBe("Not linked1");
        await press(button(unlinked, "Choose a resource"));
        expect(chooser()).not.toBeNull();
        // Thu 13 has no row and no booking, and no issue.
        await key(c, "]"); await key(c, "]");
        await tab(c, "Issues");
        expect(issuesTab(c).querySelector("[data-allocation-issues-empty]")!.textContent).toBe("No issuesNothing is short, over its max or left unallocated.");
    });
});

describe("the drop list (A34, A86)", () => {
    test("A34 — a connector's drag lists the three best as drop targets: `Resources that fit · LD-2201 · 35 m³` and how the fit ranks them; a drop on one links there", async () => {
        const c = await open();
        await press(card(c, "3101"));
        await hover(connector(c, "3101"), row(c, "K-101"));
        const head = details(c).querySelector<HTMLElement>("[data-allocation-drop-head]")!;
        const answer = answerTo(placing("3101"));
        expect([...head.children].map(e => e.textContent)).toEqual(["Resources that fit", "LD-2201 · 35 m³", answer.basis]);
        expect(answer.basis).toBe("ranked by load, kind and spare days, and what it leaves for the day's other loads");
        const rows = [...details(c).querySelectorAll<HTMLElement>("[data-allocation-drop-row]")];
        expect(rows.map(r => [r.children[0]!.textContent, r.getAttribute("data-allocation-drop-row"), r.querySelector('[data-drop-row="why"]')!.textContent]))
            .toEqual(bestOf(answer, "K-209").map((k, i) => [String(i + 1), k, whyOf(answer, k)]));
        expect(rows.every(r => r.querySelector("button") === null)).toBe(true);
        expect(text(details(c).querySelector("[data-allocation-drop-hint]"))).toBe("Drop on a resource, or on a resource here.");
        await over(rows[0]!);
        await release();
        expect(text(card(c, "3101").querySelector("[data-allocation-to]"))).toBe(bestOf(answer, "K-209")[0]);
    });

    test("A86 — a request's drag says where it drops; a body's keeps what is selected; a resource's card picked says how it is put to use", async () => {
        const c = await open();
        await hover(requestCard(c, "LD-2231"), row(c, "K-101"));
        expect(text(details(c).querySelector("[data-allocation-drop-hint]"))).toBe("Drop on a resource or a lane hour, or on a resource here.");
        await cancel();
        await hover(card(c, "3103"), c.querySelector(`[data-allocation-cell="B-2|${hour(0, 35).getTime()}"]`)!);
        expect(details(c).querySelector("[data-allocation-drop-head]")).toBeNull();
        await cancel();
        await press(within(slot(c, "start")).getAllByRole("tab").find(t => t.textContent!.startsWith("Resources")));
        await press(resourceCard(c, "K-305"));
        expect(headOf(c)).toMatchObject({ kind: "Resource", title: "K-305" });
    });

    test("A34 — a pick, no drag: the same list with a Book each, and `Book puts it in the day’s first free lane hour (B-1 00:15)…`; Book books it onto that resource there", async () => {
        const c = await open();
        await press(requestCard(c, "LD-2235"));
        const answer = answerTo(ask => ask.type === "place" && ask.value.subject.type === "request" && ask.value.subject.value === "LD-2235");
        const rows = [...details(c).querySelectorAll<HTMLElement>("[data-allocation-drop-row]")];
        expect(rows.map(r => r.getAttribute("data-allocation-drop-row"))).toEqual(bestOf(answer));
        expect(text(details(c).querySelector("[data-allocation-drop-hint]"))).toBe(
            "Book puts it in the day’s first free lane hour (B-1 00:15). Or click a free one, or a ranked resource, or drag it there. Esc clears.");
        offering(["N1"]);
        await press(button(rows[0]!, "Book"));
        expect([text(card(c, "N1").querySelector("[data-allocation-code]")), text(card(c, "N1").querySelector("[data-allocation-to]"))]).toEqual(["LD-2235", bestOf(answer)[0]]);
        await press(save(c));
        const booked = (await h.read(ex.kilnBookings)).get("N1")!;
        expect([booked.bay, booked.at]).toEqual(["B-1", hour(0, 15)]);
    });
});

describe("the refusal's note (A40)", () => {
    test("A40 — a refused drop moves nothing; its reason stays at the top of Details, `Not allocated · LD-2201 can’t go into K-101: …`, until dismissed or the next action", async () => {
        const c = await open();
        await press(card(c, "3101"));
        await hover(connector(c, "3101"), row(c, "K-101"));
        await release();
        const note = () => details(c).querySelector<HTMLElement>("[data-allocation-refusal]");
        const answer = answerTo(placing("3101"));
        expect(note()!.textContent).toBe(`Not allocatedLD-2201 can’t go into K-101: ${whyOf(answer, "K-101")}.`);
        expect(details(c).firstElementChild).toBe(note());
        await press(button(note()!, /close|dismiss/i));
        expect(note()).toBeNull();
        await hover(connector(c, "3101"), row(c, "K-101"));
        await release();
        expect(note()).not.toBeNull();
        await press(card(c, "3113"));
        expect(note()).toBeNull();
    });

    test("A88, A40 — each refusal's word before its sentence: Not allocated, Not moved, Not booked, Not reserved", async () => {
        const c = await open();
        const note = () => text(details(c).querySelector("[data-allocation-refusal]"));
        // A connector onto a resource that refuses it.
        await press(card(c, "3101"));
        await hover(connector(c, "3101"), row(c, "K-101"));
        await release();
        expect(note()).toBe(`Not allocatedLD-2201 can’t go into K-101: ${whyOf(answerTo(placing("3101")), "K-101")}.`);
        // A card's body onto a resource row.
        await hover(card(c, "3103"), row(c, "K-101"));
        await release();
        expect(note()).toBe("Not movedLD-2203 moves between lane hours only. To change its resource, drag its connector.");
        // A Library request onto a resource that refuses it.
        await hover(requestCard(c, "LD-2232"), row(c, "K-101"));
        await release();
        const booking = answerTo(ask => ask.type === "place" && ask.value.subject.type === "request" && ask.value.subject.value === "LD-2232");
        expect(note()).toBe(`Not bookedLD-2232 can’t go into K-101: ${whyOf(booking, "K-101")}.`);
        // A Library resource onto a lane hour it takes no reservation in: K-207, over its max already.
        await press(within(slot(c, "start")).getAllByRole("tab").find(t => t.textContent!.startsWith("Resources")));
        const resources = slot(c, "start").querySelector<HTMLElement>('[data-allocation-library="kilns"]')!;
        await act(async () => { fireEvent.change(within(resources).getByRole("textbox", { name: /^Find a resource/ }), { target: { value: "K-207" } }); });
        await settle();
        await hover(resourceCard(c, "K-207"), c.querySelector(`[data-allocation-cell="B-1|${hour(0, 15).getTime()}"]`)!);
        await release();
        expect(note()).toBe("Not reservedK-207 can’t take B-1 00:15: over max by 4 m³.");
    });
});

describe("the connector (A8, A21)", () => {
    test("A21 — a click on a connector selects its booking, opens the inspector and its resource Chooser there", async () => {
        const c = await open();
        await press(button(pane(c), "Collapse Inspector"));
        await press(card(c, "3113"));
        await press(connector(c, "3113"));
        expect(pane(c).hasAttribute("data-collapsed")).toBe(false);
        expect(headOf(c).kind).toBe("Booking 3113");
        expect(chooser()).not.toBeNull();
        // Esc closes it, and keeps the booking.
        await act(async () => { fireEvent.keyDown(chooser().querySelector("input")!, { key: "Escape" }); }); await settle();
        expect(chooser()).toBeNull();
        expect(headOf(c).kind).toBe("Booking 3113");
    });
});

describe("the booking kind's own form (`Schedule.events(record, { …, inspector })`)", () => {
    test("its own form in place of the quantity field and the column rows; its writes are drafts of the bookings, saved in one request", async () => {
        const c = await open(ex.allocationCustomBooking);
        await press(card(c, "3113"));
        const form = details(c).querySelector<HTMLElement>("[data-allocation-booking-form]")!;
        expect([details(c).querySelector('[data-field="quantity"]'), details(c).querySelector("[data-allocation-values]")]).toEqual([null, null]);
        expect([details(c).querySelector('[data-field="lane"]') !== null, details(c).querySelector('[data-field="at"]') !== null]).toEqual([true, true]);
        const instruction = within(form).getByRole("textbox");
        await act(async () => { fireEvent.change(instruction, { target: { value: "Stack under cover" } }); });
        await settle();
        expect(headOf(c).status).toBe("Edited · unsaved");
        expect((await h.read(ex.kilnBookings)).get("3113")!.instruction).toEqual(none);
        await press(save(c));
        expect(h.requests("mutate").map(r => r.record)).toEqual([ex.kilnBookings.name]);
        expect((await h.read(ex.kilnBookings)).get("3113")!.instruction).toEqual(some("Stack under cover"));
    });
});

describe("words and marks (A85, A90)", () => {
    test("A85 — the field's `Move the 32 m³ on K-108 to another resource`, the stepper's `One hour earlier` and `One hour later`; A90 — the Chooser's check and ×", async () => {
        const c = await open();
        await press(card(c, "3113"));
        const field = details(c).querySelector<HTMLElement>("[data-allocation-resource-field]")!;
        expect(field.title).toBe("Move the 32 m³ on K-108 to another resource");
        expect([button(details(c), "One hour earlier").title, button(details(c), "One hour later").title]).toEqual(["One hour earlier", "One hour later"]);
        await press(field);
        const list = chooser();
        expect(list.querySelector('[role=group][aria-label="Current"] [aria-label="Current"]')).not.toBeNull();
        expect(list.querySelector('[role=group][aria-label="Doesn’t fit"] [aria-label="Doesn\'t fit"]')).not.toBeNull();
    });
});

describe("a published day", () => {
    test("the inspector still works, read-only: no actions, the form printed, the field closed", async () => {
        const c = await open(ex.allocationPublished);
        await press(card(c, "3001"));
        expect(headOf(c)).toMatchObject({ kind: "Booking 3001", status: "Committed" });
        expect(details(c).querySelector("[data-allocation-booking-actions]")).toBeNull();
        expect(within(details(c)).queryAllByRole("spinbutton")).toHaveLength(0);
        expect(details(c).querySelector<HTMLButtonElement>("[data-allocation-resource-field]")!.disabled).toBe(true);
        expect([...details(c).querySelectorAll("[data-allocation-alternative] button")]).toHaveLength(0);
    });
    test("a booking's lane and time are printed as the rest of its form is — no stepper and no lane segments, which looked editable — and nothing moves it (the hand retest)", async () => {
        const c = await open(ex.allocationPublished);
        await press(card(c, "3001"));
        const section = details(c).querySelector<HTMLElement>("[data-allocation-booking-section]")!;
        expect(section.querySelector("[data-allocation-stepper]")).toBeNull();
        expect(within(section).queryAllByRole("radio")).toHaveLength(0);
        /** A field as the form draws it: its editor, whether it renders as plain text with no input, and what it prints. */
        const field = (name: string) => {
            const el = section.querySelector<HTMLElement>(`[data-field="${name}"]`)!;
            return [el.getAttribute("data-editor"), el.querySelector("input") === null, el.querySelector("[data-field-value]")?.textContent];
        };
        expect(field("lane")).toEqual(["readonly", true, "B-1"]);
        expect(field("at")).toEqual(["readonly", true, formatters().dateTime(new Date(Date.UTC(2027, 4, 4, 6, 15)))]);
        expect(c.querySelector('[data-allocation-card="3001"]')).not.toBeNull();
    });
});

describe("pointer motion (A35)", () => {
    test("A35 — a drag's motion repaints nothing in the inspector: its drop list says no quantity again", async () => {
        const c = await open();
        await press(card(c, "3101"));
        await hover(connector(c, "3101"), row(c, "K-101"));
        expect(details(c).querySelector("[data-allocation-drop-head]")).not.toBeNull();
        const said = vi.spyOn(allocationWords(), "quantity");
        for (const [i, key] of ["K-102", "K-103", "K-104", "K-101"].entries()) await over(row(c, key), 20 + i);
        expect(said).not.toHaveBeenCalled();
        await cancel();
    });
});

describe("the keyboard kept as a control goes with its view (#1398)", () => {
    /** A Details control the focus is put on, then pressed: what holds the focus after. */
    async function pressFocused(control: HTMLElement): Promise<Element> {
        control.focus();
        expect(document.activeElement).toBe(control);
        await press(control);
        return document.activeElement ?? document.body;
    }
    /** What a heading the focus is on names: whether it is its view's home, its kind and its title. */
    const named = (el: Element) => [el.hasAttribute("data-focus-home"), text(el.querySelector("[data-inspector-kind]")), text(el.querySelector("[data-inspector-title]"))];

    test("Back to Requests takes the booking away: the focus lands on the summary's heading, never on the page's body", async () => {
        const c = await open();
        await press(card(c, "3113"));
        const focused = await pressFocused(button(details(c), "Back to Requests"));
        expect(headOf(c).kind).toBe("Plan · Tue 11 May");
        expect(focused).not.toBe(document.body);
        expect(named(focused)).toEqual([true, "Plan · Tue 11 May", "Kiln loading"]);
    });

    test("Unlink goes with the booking's actions: the focus lands on the booking's heading, never on the page's body", async () => {
        const c = await open();
        await press(card(c, "3113"));
        const focused = await pressFocused(button(details(c), "Unlink"));
        expect(actions(c)).not.toContain("Unlink");
        expect(focused).not.toBe(document.body);
        expect(named(focused)).toEqual([true, "Booking 3113", "LD-2210 · 32 m³"]);
    });
});

describe("a conflict's Go to", () => {
    test("selects its booking and shows its details, as its issue's Show does", async () => {
        const c = await open();
        await press(card(c, "3113"));
        await retypeNumber(within(details(c).querySelector<HTMLElement>('[data-field="quantity"]')!).getByRole("spinbutton"), "30");
        // Another booking selected, and the Issues open, before another session sets the same quantity otherwise.
        await press(card(c, "3101"));
        await tab(c, "Issues");
        const bookings = await h.read(ex.kilnBookings);
        bookings.set("3113", { ...bookings.get("3113")!, m3: 28 });
        await h.patch(ex.kilnBookings, bookings);
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        const [conflict, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        // The booking wears the warn ring while the conflict waits.
        expect(card(c, "3113").hasAttribute("data-conflict")).toBe(true);
        await press(conflict!.goTo());
        expect([card(c, "3113").hasAttribute("data-selected"), card(c, "3101").hasAttribute("data-selected"), activeTab(c)?.startsWith("Details")]).toEqual([true, false, true]);
    });
});

describe("the conflicts example (allocationConflicts)", () => {
    test("an m³ typed here, then Someone else saves, is one card under the board's word for a quantity, its split going with it, the booking wearing the ring", async () => {
        const c = await open(ex.allocationConflicts);
        await press(card(c, "3113"));
        await retypeNumber(within(details(c).querySelector<HTMLElement>('[data-field="quantity"]')!).getByRole("spinbutton"), "30");
        // Someone else's save puts 1 m³ more on each of the booking's kilns, its m³ with them.
        const before = (await h.read(ex.conflictBookings)).get("3113")!;
        await press(within(c).getByRole("button", { name: "Someone else saves" }));
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        const [conflict, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        expect(document.querySelector("[data-conflict-card]")!.textContent).toContain("QTY");
        const theirs = [before.m3 + before.kilns.size, ...[...before.kilns].map(([kiln, m3]) => `${kiln} ${m3 + 1}`)].join(" · ");
        expect([conflict!.yours, conflict!.theirs?.split(", Changed")[0]]).toEqual([`Yours, 30 · ${[...before.kilns.keys()][0]} 30`, `Theirs, ${theirs}`]);
        expect(card(c, "3113").hasAttribute("data-conflict")).toBe(true);
    });

    test("a booking moved to another bay here, then Someone else saves, is one conflict at its time: Theirs takes it back to its own bay at their minute, nothing left to save", async () => {
        const c = await open(ex.allocationConflicts);
        const was = (await h.read(ex.conflictBookings)).get("3113")!;
        // A free hour of another bay: each bay at its own minute, the move writes the bay and the time.
        const into = [...c.querySelectorAll<HTMLElement>("[data-allocation-cell]")].find((cell) => !cell.getAttribute("data-allocation-cell")!.startsWith(`${was.bay}|`))!;
        await hover(card(c, "3113"), into);
        await release();
        await press(within(c).getByRole("button", { name: "Someone else saves" }));
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        const [conflict, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        await press(conflict!.radio("source"));
        // Their minute, and its own bay with it: the booking is theirs whole, and nothing is left to save.
        expect(document.body.textContent).toContain(editingMessages.conflictsSettledNothing({ n: 1, count: "1" }));
        expect(save(c)).toHaveProperty("disabled", true);
    });

    test("from another day, its card names the booking as it does on its own, and Go to goes back to its day and selects it", async () => {
        const c = await open(ex.allocationConflicts);
        await press(card(c, "3113"));
        await retypeNumber(within(details(c).querySelector<HTMLElement>('[data-field="quantity"]')!).getByRole("spinbutton"), "30");
        await press(within(c).getByRole("button", { name: "Someone else saves" }));
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        const named = (await conflictCards(c))[0]!.item;
        // The next day: the booking is drawn nowhere, and its card names it as it did.
        await key(c, "]");
        expect(c.querySelector('[data-allocation-card="3113"]')).toBeNull();
        const [conflict] = await conflictCards(c);
        expect(conflict!.item).toBe(named);
        await press(conflict!.goTo());
        await waitFor(() => expect(c.querySelector('[data-allocation-card="3113"]')?.hasAttribute("data-selected")).toBe(true));
    });
});
