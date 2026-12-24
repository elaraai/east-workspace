/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The board in its frame (#1325, #1372): the toolbar's items, the day's
 * status and its banners, the day stepping and the picker's marks, Publish,
 * the footer's legend, the loading cover and the days either side read ahead
 * (#1398) — over the kiln yard's own records: its bookings, and its days, whose
 * row says a day's status. A day not read yet draws at once with its
 * placeholders, under no cover; a day whose read failed says so once; and a
 * started day with no bookings says so once, after its read (#1398). The day is the
 * page's own (#1398): another page keeping a view moves neither it nor the
 * window it writes into its source, and a reload opens on the view kept last.
 * A booking selected after another's Details were scrolled down shows from the
 * inspector's start (#1680's review).
 */
import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DateTimeType, decodeBeast2For, equalFor, none, printFor, variant } from "@elaraai/east";
import { RecordSliceStateType } from "@elaraai/east-ui/internal";
import { StateRuntime, UIStore, editingMessages } from "@elaraai/east-ui-components";
import { getStore, resetKept } from "@elaraai/east-ui-components/internal";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import type { E3Request } from "../e3-web.test-utils.js";
import { issueSummary } from "./toolbar.js";
import { compareDate, type Issue } from "./model.js";
import { act, allocationHarness, settle, slot, THU, TUE, TUE_4, WED, width } from "./harness.test-utils.js";

const h = allocationHarness();
/** The bookings and the days the windowed board reads a day at a time, as the request log names their datasets. */
const BOOKINGS = `records.${ex.kilnBookingHistory.name}`, DAYS = `records.${ex.yardDayHistory.name}`;
/** A read of the bookings or of the days — a page, a key search, a read of runs or of rows by key (#1351). */
const READS = new Set(["page", "find", "runs", "rows"]);
const dayRead = (request: E3Request) => READS.has(request.kind) && (request.dataset === BOOKINGS || request.dataset === DAYS);
const day = printFor(DateTimeType);
async function press(node: Element) { await act(async () => { fireEvent.click(node); }); await settle(); }
async function key(c: HTMLElement, k: string) { await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: k }); }); await settle(); }
const toolbar = (c: HTMLElement) => within(slot(c, "toolbar"));
const status = (c: HTMLElement) => c.querySelector("[data-allocation-status]")?.textContent;
const shownDay = (c: HTMLElement) => Number(c.querySelector("[data-allocation-main]")!.getAttribute("data-allocation-day"));

describe("the board's frame", () => {
    test("A1 — one toolbar: the date, the layout (Table, then Timeline), the day's status, the history and Publish", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const bar = toolbar(container);
        expect(bar.getByRole("button", { name: "Choose plan day" })).toBeTruthy();
        expect(bar.getAllByRole("radio").map(r => r.textContent)).toEqual(["Table", "Timeline"]);
        expect(status(container)).toBe("Draft");
        expect(bar.getByRole("button", { name: editingMessages.apply() })).toBeTruthy();
        expect(bar.getByRole("button", { name: "Publish" })).toBeTruthy();
    });

    test("A2 — [ and ] step one day; the arrows step a day", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        expect(shownDay(container)).toBe(TUE.getTime());
        await key(container, "]");
        expect(shownDay(container)).toBe(TUE.getTime() + 86_400_000);
        await key(container, "["); await key(container, "[");
        expect(shownDay(container)).toBe(TUE.getTime() - 86_400_000);
        await press(toolbar(container).getByRole("button", { name: "Next day" }));
        expect(shownDay(container)).toBe(TUE.getTime());
    });

    test("A2 — the picker marks each day of its open month, its legend naming each mark: Published, Draft, Not started", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        await press(toolbar(container).getByRole("button", { name: "Choose plan day" }));
        const picker = within(document.body).getByRole("dialog");
        const mark = (date: Date) => picker.querySelector(`[data-time-day="${date.getTime()}"] [data-state]`)?.getAttribute("data-state");
        expect(mark(TUE_4)).toBe("published");
        expect(mark(TUE)).toBe("draft");
        expect(mark(THU)).toBe("empty");
        expect([...picker.querySelectorAll("[data-allocation-picker-legend]")].map(item => [item.querySelector("[data-state]")?.getAttribute("data-state"), item.textContent]))
            .toEqual([["published", "Published"], ["draft", "Draft"], ["empty", "Not started"]]);
    });

    test("A2 — read a day at a time, the picker marks each day of the month it browses to, the month read as one run of keys", async () => {
        const { container } = await h.mount(ex.allocationWindowed);
        await press(toolbar(container).getByRole("button", { name: "Choose plan day" }));
        const picker = within(document.body).getByRole("dialog");
        const marks = () => [...picker.querySelectorAll("[data-time-day]")].map(d => d.querySelector("[data-state]")?.getAttribute("data-state"));
        // May's weeks, Mon 26 Apr to Sun 6 Jun: published to Mon 10, the draft on Tue 11, not started from Wed 12.
        expect(marks()).toEqual([...Array(15).fill("published"), "draft", ...Array(26).fill("empty")]);
        // April's, Mon 29 Mar to Sun 2 May, every day published: 35 days, more than the runtime keeps windows of, read a window a day.
        const before = h.requests().length;
        const history = () => h.requests().slice(before).filter(r => r.dataset === "records.yard_day_history");
        fireEvent.click(within(picker).getByRole("button", { name: "Previous month" }));
        // Counted before anything waits on a timer, so a month read a day at a time — a key search and a page a day — fails here rather than
        // keeping the wait busy: the month is one run of keys.
        for (let i = 0; i < 100; i++) await Promise.resolve();
        expect(history().length).toBeLessThanOrEqual(2);
        await settle();
        expect(marks()).toEqual(Array(35).fill("published"));
        // One search for the month's run of keys, and one page of it.
        expect(history().filter(r => r.kind === "find").length).toBe(1);
        expect(history().filter(r => r.kind === "page").map(r => r.query.get("limit"))).toEqual(["35"]);
    });

    test("A3 — a day with no row and no bookings is Not started, under the banner `Day not started`", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        expect(container.textContent).not.toContain("Day not started");
        await key(container, "]"); await key(container, "]");
        expect(shownDay(container)).toBe(THU.getTime());
        expect(status(container)).toBe("Not started");
        expect(container.textContent).toContain("Day not started");
    });

    test("A4 — Publish writes the day's row issued, its bookings as they were; a published day is read-only under its banner", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const bookings = await h.read(ex.kilnBookings);
        await press(toolbar(container).getByRole("button", { name: "Publish" }));
        // No draft to save: the day's row alone, issued, one patch of the days.
        expect(h.requests("mutate").map(r => r.record)).toEqual([ex.yardDays.name]);
        expect((await h.read(ex.yardDays)).get(TUE)!.state.type).toBe("issued");
        expect(equalFor(ex.kilnBookings.type)(await h.read(ex.kilnBookings), bookings)).toBe(true);
        expect(status(container)).toBe("Published");
        expect(container.textContent).toContain("Published day");
        expect(container.textContent).toContain("Read-only view of the published plan.");
        expect(container.querySelector("[data-allocation-readonly]")).not.toBeNull();
        // Publish keeps its slot, off: the toolbar never shifts as a day's status changes (#1398, CL1).
        expect(toolbar(container).getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
        expect(toolbar(container).queryByRole("button", { name: editingMessages.apply() })).toBeNull();
    });

    test("A4 — Publish publishes the day it was pressed on: a day stepped to while its Save is on its way is left as it was (#1584)", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const wednesday = (await h.read(ex.yardDays)).get(WED)?.state.type;
        // A booking back to its requests, for the Save to write.
        await press(container.querySelector('[data-allocation-card="3113"]')!);
        await key(container, "Delete");
        // The bookings' Save held on its way to e3, and the day stepped on meanwhile.
        const held = h.e3.hold((request) => request.kind === "mutate" && request.record === ex.kilnBookings.name);
        await act(async () => { fireEvent.click(toolbar(container).getByRole("button", { name: "Publish" })); });
        await settle();
        await key(container, "]");
        expect(shownDay(container)).toBe(WED.getTime());
        await act(async () => { held.release(); }); await settle();
        await waitFor(async () => expect((await h.read(ex.yardDays)).get(TUE)?.state.type).toBe("issued"));
        expect([wednesday, (await h.read(ex.yardDays)).get(WED)?.state.type]).toEqual(["draft", "draft"]);
    });

    test("A4 — the published example's day, Tue 4, opens read-only", async () => {
        const { container } = await h.mount(ex.allocationPublished);
        expect(shownDay(container)).toBe(TUE_4.getTime());
        expect(status(container)).toBe("Published");
        expect(container.querySelector("[data-allocation-readonly]")).not.toBeNull();
    });

    test("without `periods`: no status chip and no Publish", async () => {
        const { container } = await h.mount(ex.allocationNoPublish);
        expect(container.querySelector("[data-allocation-status]")).toBeNull();
        expect(toolbar(container).queryByRole("button", { name: "Publish" })).toBeNull();
        expect(toolbar(container).getByRole("button", { name: editingMessages.apply() })).toBeTruthy();
    });

    test("A79 — the footer is the layout's legend only", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const items = () => [...slot(container, "footer").querySelectorAll("[data-allocation-legend]")].map(i => i.textContent);
        expect(items()).toEqual(["Booking", "Unsaved", "Today's load", "Prior job", "Next job", "Overlap", "Link", "Unsaved link"]);
        await press(toolbar(container).getByRole("radio", { name: "Table" }));
        expect(items()).toEqual(["Booking or resource", "Unsaved", "Free · unallocated"]);
    });

    test("A80 — the frame is covered until the active day resolves, a day at a time through the window", async () => {
        const { container } = await h.mount(ex.allocationWindowed);
        // The day resolved: the frame's main is not busy, and the footer's loading line says nothing (#1398).
        expect(slot(container, "main").getAttribute("aria-busy")).toBe("false");
        expect(slot(container, "footer").querySelector("[data-footer-line]")!.hasAttribute("data-idle")).toBe(true);
        expect(shownDay(container)).toBe(TUE.getTime());
        expect(day(TUE)).toContain("2027-05-11");
    });

    test("#1398, CL6, CL7 — once its day has landed, the board reads the days either side ahead: a step to the next shows it at once with every read held, and asks for the day after it; a step back drops that read, each of its requests aborted on its way to e3", async () => {
        const { container } = await h.mount(ex.allocationWindowed);
        // From now on every read of the bookings and the days is held on its way to e3.
        const held = h.e3.hold(dayRead);
        const before = h.requests().length;
        await key(container, "]");
        // The day stepped to was read before the step: nothing covers the frame, its main is not busy, and the footer's line says nothing.
        expect(shownDay(container)).toBe(WED.getTime());
        expect(container.querySelector("[data-builder-loading]")).toBeNull();
        expect(slot(container, "main").getAttribute("aria-busy")).toBe("false");
        expect(slot(container, "footer").querySelector("[data-footer-line]")!.hasAttribute("data-idle")).toBe(true);
        // What it asks now is the day after it, read ahead in turn: on its way, none given up.
        const ahead = h.requests().slice(before).filter(dayRead);
        expect(ahead.length).toBeGreaterThan(0);
        expect(ahead.some(request => request.signal.aborted)).toBe(false);
        // Back at the day it opened on, its neighbours read already: nothing reads the day after the next any more, and every request for it is aborted.
        await key(container, "[");
        expect(shownDay(container)).toBe(TUE.getTime());
        expect(ahead.every(request => request.signal.aborted)).toBe(true);
        expect(container.querySelector("[data-builder-loading]")).toBeNull();
        expect(slot(container, "main").getAttribute("aria-busy")).toBe("false");
        await act(async () => { held.release(); });
        await settle();
    });

    test("#1398, CL1 — the cold load is covered at the board's own row pitch, the status, the issues and Publish holding their slots under it", async () => {
        // Every read of the bookings and the days held on its way to e3: the day the windowed board opens on is unresolved.
        const held = h.e3.hold(dayRead);
        const { container } = await h.mount(ex.allocationWindowed);
        const cover = container.querySelector<HTMLElement>("[data-builder-loading]");
        expect(cover).not.toBeNull();
        expect(cover!.style.getPropertyValue("--builder-loading-pitch")).toBe("36px");
        const bar = slot(container, "toolbar");
        expect(bar.querySelector("[data-allocation-status]")!.hasAttribute("data-pending")).toBe(true);
        expect(bar.querySelector("[data-allocation-issues]")!.hasAttribute("data-pending")).toBe(true);
        expect(within(bar).getByRole("button", { name: "Publish", hidden: true }).hasAttribute("disabled")).toBe(true);
        expect(container.textContent).not.toMatch(/Not started|Day not started/);
        await act(async () => { held.release(); }); await settle();
        expect(container.querySelector("[data-builder-loading]")).toBeNull();
        expect(status(container)).toBe("Draft");
    });

    test("#1398, CL5 — a step to a day not read yet never covers the frame: the toolbar stays live, its status a placeholder — never `Not started` — and Publish in its slot; the day's lanes, hours and resources draw at once, a placeholder where each lane's figures and each today's load go, each lane hour washed, no booking; its read lands in place", async () => {
        const { container } = await h.mount(ex.allocationWindowed);
        const main = () => slot(container, "main");
        const bar = () => slot(container, "toolbar");
        const held = h.e3.hold(dayRead);
        // Past the day read ahead, to one not read: two days on.
        await key(container, "]"); await key(container, "]");
        expect(shownDay(container)).toBe(THU.getTime());
        expect(container.querySelector("[data-builder-loading]")).toBeNull();
        expect(main().getAttribute("aria-busy")).toBe("true");
        expect(bar().closest("[inert]")).toBeNull();
        // The status, the issues and Publish keep their slots: the status and the issues placeholders, Publish off.
        const chip = bar().querySelector("[data-allocation-status]")!;
        expect([chip.hasAttribute("data-pending"), chip.textContent]).toEqual([true, ""]);
        expect(bar().querySelector("[data-allocation-issues]")!.hasAttribute("data-pending")).toBe(true);
        expect(within(bar()).getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
        // The history keeps its slot as the day read last had it: the toolbar never shifts as the day lands.
        expect(within(bar()).getByRole("button", { name: editingMessages.apply() })).toBeTruthy();
        // The day's lanes, hours and resources at once, unread: no booking, no figure, no false empty.
        expect(main().querySelector("[data-allocation-grid]")!.getAttribute("data-allocation-unread")).toBe("pending");
        expect([main().querySelectorAll("[data-allocation-lane]").length, main().querySelectorAll("[data-allocation-band]").length,
            main().querySelectorAll("[data-allocation-resource]").length].every(n => n > 0)).toBe(true);
        expect(main().querySelector("[data-allocation-card], [data-allocation-load], [data-allocation-read-line]")).toBeNull();
        expect(container.textContent).not.toMatch(/Not started|Day not started|\d bookings? ·|\d · \d+ m³|No bookings on|No rows match/);
        // Past the reveal's delay the placeholders fill: each lane hour washed, each lane's figures and each today's load a placeholder.
        await waitFor(() => expect(main().querySelector("[data-allocation-cell] [data-loading-wash]")).not.toBeNull());
        expect(main().querySelector("[data-allocation-lane] [data-shape]")).not.toBeNull();
        // A load's is where it starts: the plan day's column, fourth of the thirteen days the kilns' panel reaches.
        const pending = main().querySelector<HTMLElement>("[data-allocation-resource] [data-allocation-load-pending]")!;
        expect([Number.parseFloat(pending.style.left) / 100, Number.parseFloat(pending.style.width) / 100].map(at => Math.round(at * 13 * 100) / 100)).toEqual([3, 1]);
        // The Table: its bands at once, a placeholder row in each, no row of a slot it has not read.
        await press(within(bar()).getByRole("radio", { name: "Table" }));
        expect(main().querySelector("[data-allocation-unread-row] [data-shape]")).not.toBeNull();
        expect(main().querySelector("[data-allocation-row]")).toBeNull();
        expect(main().textContent).not.toMatch(/Free|Not linked|Committed/);
        // On a phone, one panel at a time, the same: its lanes and hours unread.
        await width(390);
        await press(within(bar()).getByRole("radio", { name: "Timeline" }));
        expect(main().querySelectorAll("[data-allocation-panel]")).toHaveLength(1);
        expect(main().querySelector("[data-allocation-grid]")!.getAttribute("data-allocation-unread")).toBe("pending");
        await width(900);
        // Released, the day lands in place, and its status with it.
        await act(async () => { held.release(); });
        await settle();
        await waitFor(() => expect(main().querySelector("[data-allocation-grid]")!.hasAttribute("data-allocation-unread")).toBe(false));
        expect(main().querySelector("[data-loading-wash], [data-allocation-load-pending]")).toBeNull();
        expect(bar().querySelector("[data-allocation-status]")!.hasAttribute("data-pending")).toBe(false);
    });

    test("#1398, CL11 — a day whose read fails once the board has shown keeps its lanes, hours and resources and says so once, across the lane cells of the first row in view, with Retry, and on the footer's line — never `Allocation unavailable`; Retry, the fault gone, lands the day", async () => {
        const { container } = await h.mount(ex.allocationWindowed);
        const main = () => slot(container, "main");
        // Every read of the bookings and the days fails as e3 fails, for a reason a retry can fix.
        const stop = h.e3.fail(dayRead, { status: 500, type: "internal", message: "the store is down" });
        await key(container, "]"); await key(container, "]");
        const said = () => [...main().querySelectorAll<HTMLElement>("[data-allocation-read-line]")];
        await waitFor(() => expect(said()).toHaveLength(1), { timeout: 15_000 });
        expect(said()[0]!.getAttribute("data-allocation-read-line")).toBe("failed");
        expect(said()[0]!.textContent).toMatch(/^Couldn't read .+Retry$/);
        expect(said()[0]!.style.getPropertyValue("--band-row")).toBe("0");
        // Scrolled, it is over the first row whole in view, its Retry with it.
        const pane = main().querySelector<HTMLElement>("[data-allocation-lanes]")!;
        for (const [top, row] of [[180, "5"], [200, "6"], [0, "0"]] as const) {
            await act(async () => { pane.scrollTop = top; fireEvent.scroll(pane); });
            expect(said()[0]!.style.getPropertyValue("--band-row")).toBe(row);
        }
        expect(container.textContent).not.toContain("Allocation unavailable");
        // Its lanes, hours and resources stay; its lane heads' figures, its lane hours and today's loads blank.
        expect([main().querySelectorAll("[data-allocation-band]").length, main().querySelectorAll("[data-allocation-resource]").length].every(n => n > 0)).toBe(true);
        expect(main().querySelector("[data-allocation-card], [data-loading-wash], [data-allocation-load-pending], [data-allocation-lane] [data-shape]")).toBeNull();
        expect(slot(container, "footer").querySelector("[data-footer-line]")!.hasAttribute("data-failed")).toBe(true);
        // The Table says it once too, in its first placeholder row.
        await press(within(slot(container, "toolbar")).getByRole("radio", { name: "Table" }));
        expect(said()).toHaveLength(1);
        expect(said()[0]!.closest("[data-allocation-unread-row]")).not.toBeNull();
        await press(within(slot(container, "toolbar")).getByRole("radio", { name: "Timeline" }));
        stop();
        await act(async () => { fireEvent.click(within(said()[0]!).getByRole("button", { name: "Retry" })); });
        await settle();
        await waitFor(() => expect(said()).toHaveLength(0), { timeout: 15_000 });
        expect(main().querySelector("[data-allocation-grid]")!.hasAttribute("data-allocation-unread")).toBe(false);
    });

    test("#1398, CL13 — a started day with no bookings says so once its read lands, across the lane cells of the first row in view, with how to book one: never `Day not started`, nor the narrowing's empty state; its issues' slot held, empty", async () => {
        // Another session takes every booking of Tue 11 off the yard: the day keeps its row, a draft.
        const bookings = await h.read(ex.kilnBookings);
        for (const [id, booking] of [...bookings]) if (compareDate(booking.at, TUE) >= 0 && compareDate(booking.at, WED) < 0) bookings.delete(id);
        await h.patch(ex.kilnBookings, bookings);
        const { container } = await h.mount(ex.allocationKilnYard);
        const said = [...container.querySelectorAll<HTMLElement>("[data-allocation-read-line]")];
        expect(said.map(line => line.getAttribute("data-allocation-read-line"))).toEqual(["empty"]);
        expect(said[0]!.querySelector("[data-loading-empty-message]")!.textContent).toMatch(/^No bookings on \S/);
        expect(said[0]!.querySelector("[data-loading-empty-hint]")!.textContent).toBe("· Drag a request onto a lane hour");
        expect(status(container)).toBe("Draft");
        expect(container.textContent).not.toContain("Day not started");
        expect(container.querySelector("[data-allocation-narrowed-empty]")).toBeNull();
        const issues = slot(container, "toolbar").querySelector("[data-allocation-issues]")!;
        expect([issues.getAttribute("aria-hidden"), issues.textContent]).toEqual(["true", ""]);
    });

    test("A81 — the issues chip's words: its count of warnings and dangers, its breakdown and `show them`", () => {
        const issue = (kind: "overlap" | "over" | "under", tone: "warning" | "danger" | "neutral") => ({
            kind: variant(kind, null), tone: variant(tone, null), title: "", detail: "", booking: none, resource: none, flag: none, fix: none,
        }) as Issue;
        const custom = { ...issue("over", "neutral"), kind: variant("custom", "Spec mismatch") } as Issue;
        expect(issueSummary([issue("overlap", "warning"), issue("overlap", "warning"), issue("over", "danger"), custom])).toEqual({
            count: 3, label: "3 issues", tip: "2 overlaps · 1 over max · show them", aria: "3 issues, show them",
        });
        expect(issueSummary([issue("under", "warning")]).tip).toBe("1 under min · warnings only, Save still works · show them");
    });
});

describe("the board takes and keeps the keyboard (as the Calendar's does, retest C4)", () => {
    const board = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-allocation-main]")!;
    test("a click on an empty part of the board puts the keyboard in the Allocation: `]` and `[` step its day from there", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const user = userEvent.setup();
        // The channel the Timeline's links cross between its lanes and its resources: a part of the board that takes no gesture.
        await user.click(board(container).querySelector<HTMLElement>("[data-allocation-channel]")!); await settle();
        expect(container.querySelector("[data-allocation-frame]")!.contains(document.activeElement)).toBe(true);
        await user.keyboard("]"); await settle();
        expect(shownDay(container)).toBe(WED.getTime());
        // `[[` is the `[` key in user-event's keys, whose `[` opens a key's name.
        await user.keyboard("[["); await settle();
        expect(shownDay(container)).toBe(TUE.getTime());
    });
    test("Delete on the booking the keyboard is on returns it to its requests, the keyboard staying on the board, so Ctrl+Z there puts it back", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const booking = () => container.querySelector<HTMLElement>('[data-allocation-card="3113"]');
        await press(booking()!);
        await act(async () => { booking()!.focus(); });
        expect(document.activeElement).toBe(booking());
        await act(async () => { fireEvent.keyDown(booking()!, { key: "Delete" }); }); await settle();
        expect(booking()).toBeNull();
        // On the board, never the page's body: the keys go on to the Allocation.
        expect(document.activeElement).toBe(board(container));
        await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "z", ctrlKey: true }); }); await settle();
        expect(booking()).not.toBeNull();
    });
    test("an Undo or a Redo leaves the keyboard where it stands, so the next key reaches the history too: a booking's Delete, then Ctrl+Z, Ctrl+Shift+Z, ⌘Z and Ctrl+Y, each pressed where the focus is", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        const booking = () => container.querySelector<HTMLElement>('[data-allocation-card="3113"]');
        await press(booking()!);
        await act(async () => { booking()!.focus(); });
        await act(async () => { fireEvent.keyDown(booking()!, { key: "Delete" }); }); await settle();
        expect([booking(), document.activeElement]).toEqual([null, board(container)]);
        const presses: [string, { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }, boolean][] = [
            ["z", { ctrlKey: true }, true], ["Z", { ctrlKey: true, shiftKey: true }, false], ["z", { metaKey: true }, true], ["y", { ctrlKey: true }, false],
        ];
        for (const [k, held, booked] of presses) {
            // A key goes where the focus is, as a keyboard's does: to the page itself once nothing holds it.
            await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...held }); }); await settle();
            expect([booking() !== null, document.activeElement === board(container)], `${k} ${JSON.stringify(held)}`).toEqual([booked, true]);
        }
    });
});

describe("the inspector's Details (#1680's review)", () => {
    test("a booking selected after another booking's Details were scrolled down shows from the pane's start, its heading in view", async () => {
        const { container } = await h.mount(ex.allocationKilnYard);
        await press(container.querySelector<HTMLElement>('[data-allocation-card="3101"]')!);
        const body = () => slot(container, "end").querySelector<HTMLElement>("[data-dock-body]")!;
        body().scrollTop = 48;
        await press(container.querySelector<HTMLElement>('[data-allocation-card="3113"]')!);
        expect([slot(container, "end").querySelector("[data-inspector-kind]")?.textContent?.includes("3113"), body().scrollTop]).toEqual([true, 0]);
    });
});

/** The view the board keeps for a reload, as storage holds it: its key, and what it keeps. */
function keptView(): { key: string; view: { layout: string; date: number } } {
    const key = Object.keys(localStorage).find(name => name.endsWith(".view"))!;
    return { key, view: JSON.parse(localStorage.getItem(key)!) as { layout: string; date: number } };
}
const printState = printFor(RecordSliceStateType);
const decodeState = decodeBeast2For(RecordSliceStateType);
/** The bookings' source as the page's store holds it: the window the board writes into it, beside its narrowing. */
const bookingSource = () => printState(decodeState(getStore().read("ex.allocationKilnYard.booking")!));
/** A day, in ms. */
const DAY_MS = 86_400_000;
/** How many reads the board has asked of e3: of a record or a dataset, whole, by its pages, its keys or its runs. */
const readsAsked = () => h.requests().filter(request => READS.has(request.kind) || request.kind === "read").length;

describe("the day is the page's own (#1398)", () => {
    test("another page keeping a view — a second tab on the same board — moves neither this page's day nor the window it writes into its source, and reads nothing for it; a reload opens on the view kept last", async () => {
        const { container, unmount } = await h.mount(ex.allocationKilnYard);
        // A step keeps the view for a reload: the day after, its window written into the bookings' source.
        await key(container, "]");
        const before = { day: shownDay(container), source: bookingSource() };
        const { key: kept, view } = keptView();
        expect(view.date).toBe(before.day);
        // Another page keeps a view three days on, and this page hears it as a browser tells it.
        const theirs = JSON.stringify({ ...view, date: view.date + 3 * DAY_MS });
        const reads = readsAsked();
        await act(async () => {
            const was = localStorage.getItem(kept);
            localStorage.setItem(kept, theirs);
            window.dispatchEvent(new StorageEvent("storage", { key: kept, oldValue: was, newValue: theirs, storageArea: localStorage }));
        });
        await settle();
        expect({ day: shownDay(container), source: bookingSource() }).toEqual(before);
        expect(readsAsked(), "nothing read for it").toBe(reads);
        expect(localStorage.getItem(kept), "nothing written back over it").toBe(theirs);
        // A reload — a page of its own — opens on the view kept last.
        unmount();
        resetKept();
        StateRuntime.initializeStore(new UIStore());
        const reloaded = await h.mount(ex.allocationKilnYard);
        expect(shownDay(reloaded.container)).toBe(view.date + 3 * DAY_MS);
    });
});
