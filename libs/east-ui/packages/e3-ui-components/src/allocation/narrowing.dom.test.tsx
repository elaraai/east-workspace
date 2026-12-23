/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The board's narrowing (#1336) over the kiln yard's records: one
 * `Slice.bindRecords` over the bays, the kilns and the loads, each source named
 * after the slot it narrows, read by the board itself —
 * one rail in both layouts, the Timeline's lane columns and resource rows, the
 * Table's rows, the Chooser's resources — while fits, loads and issues read
 * every lane and resource. A source with nothing chosen reads no key. Rows
 * are virtualised, so whole sets are measured by what the panes hold: the
 * resource pane's extent (36px a row) and the Table's folded band heads. A
 * filter change builds nothing again: the board's body runs no more, and no
 * payload is decoded (#1354).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { StringType, decodeBeast2For, encodeBeast2For, none, printFor, variant } from "@elaraai/east";
import { RecordSliceStateType } from "@elaraai/east-ui/internal";
import { StateRuntime, UIStore } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { act, allocationHarness, offering, programOf, settle, slot, type Example, type MountOptions } from "./harness.test-utils.js";
import { countBuilds } from "../shared/builds.test-utils.js";

const h = allocationHarness();
const toolbar = (c: HTMLElement) => within(slot(c, "toolbar"));
async function press(node: Element) { await act(async () => { fireEvent.click(node); }); await settle(); }
/** An example mounted over a store of its own, where each source's state is kept. */
async function open(example: Example, options: MountOptions = {}) {
    const store = new UIStore(); StateRuntime.initializeStore(store);
    const r = await h.mount(example, options);
    return { c: r.container, store };
}
/** A source's narrowing written as the rail writes it, under the slot the slice names it by: one field's values. */
async function narrow(store: UIStore, example: string, source: "bays" | "kilns" | "requests", field: string, values: readonly string[]) {
    const key = `ex.${example}.${source}`;
    const state = decodeBeast2For(RecordSliceStateType)(store.read(key)!);
    await act(async () => { store.write(key, encodeBeast2For(RecordSliceStateType)({ ...state, preset: none,
        where: new Map([[field, variant("values", values.map(v => printFor(StringType)(v)))]]) })); });
    await settle();
}
const where = (store: UIStore, example: string, source: string) => decodeBeast2For(RecordSliceStateType)(store.read(`ex.${example}.${source}`)!).where;
const laneHeads = (c: HTMLElement) => [...c.querySelectorAll("[data-allocation-lane]")].map(el => el.getAttribute("data-allocation-lane"));
const cards = (c: HTMLElement) => [...c.querySelectorAll("[data-allocation-card]")].map(el => el.getAttribute("data-allocation-card")!).sort();
/** How many resource rows the Timeline holds, mounted or not: its pane's extent over 36px. */
const resourceCount = (c: HTMLElement) => Number(c.querySelector("[data-allocation-timeline] [data-virtual-extent]")!.getAttribute("data-virtual-extent")) / 36;
const mountedResources = (c: HTMLElement) => [...c.querySelectorAll("[data-allocation-resource]")].map(el => el.getAttribute("data-allocation-resource"));
const tableRow = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-allocation-row="${key}"]`);
/** The Table's bands, folded, each head's words: its rows' count, and the bookings and free slots it holds. */
async function folded(c: HTMLElement) {
    for (let i = 0; i < 4; i++) {
        const open = c.querySelector<HTMLElement>("[data-allocation-band][aria-expanded=true]");
        if (open === null) break;
        await press(open);
    }
    return [...c.querySelectorAll<HTMLElement>("[data-allocation-band]")].map(head => {
        const count = head.querySelector("[data-allocation-band-count]")!;
        const [, bookings, free] = /(\d+) bookings? · (?:\d+ reserved · )?(\d+) free/.exec(head.textContent!.slice(head.textContent!.indexOf(count.textContent!, 11) + count.textContent!.length))!;
        return { rows: Number(count.textContent), bookings: Number(bookings), free: Number(free) };
    });
}
const total = (bands: readonly { rows: number; bookings: number; free: number }[]) => ({
    rows: bands.reduce((n, b) => n + b.rows, 0), bookings: bands.reduce((n, b) => n + b.bookings, 0), free: bands.reduce((n, b) => n + b.free, 0),
});
const summary = (c: HTMLElement) => slot(c, "toolbar").querySelector("[data-record-slices-summary]")?.textContent;
const HALL_A = ["K-101", "K-102", "K-103", "K-104", "K-105", "K-106", "K-107", "K-108", "K-109", "K-110"];
/** The reads of a record's rows through its indexes: its pages, and its reads of several runs in one (#1351). */
const indexReads = (dataset: string) => [...h.requests("page", dataset), ...h.requests("runs", dataset)];
const bayPages = () => indexReads("records.yard_bays").filter(r => r.query.get("index") === "yard_bays_by_area");
const kilnPages = () => indexReads("records.kilns").filter(r => r.query.get("index")?.startsWith("kilns_by_") === true);
afterEach(() => { vi.restoreAllMocks(); });

describe("one rail over the lanes, the resources and the requests", () => {
    test("the rail stands in both layouts: each source's fields in source order — Area, Cover; Kiln group, Max m³, Name; Spec — then the presets, and a summary naming only the sources a narrowing hides rows of (#1358)", async () => {
        const { c } = await open(ex.allocationKilnYard);
        const chips = () => [...slot(c, "toolbar").querySelectorAll<HTMLElement>("[data-record-slice-field]")].map(el => `${el.dataset.recordSliceSource}.${el.dataset.recordSliceField}`);
        await waitFor(() => expect(chips()).toEqual(["bays.area", "bays.cover", "kilns.group", "kilns.max", "kilns.name", "requests.spec"]));
        // Nothing of the bays, the kilns or the requests is narrowed: the summary names the bookings alone, the 26 of the record's 33
        // the day's window holds (#1358).
        expect(summary(c)).toBe("26 of 33 booking events");
        expect(toolbar(c).getByRole("button", { name: "North bays, halls" })).not.toBeNull();
        await press(toolbar(c).getByRole("radio", { name: "Table" }));
        expect(chips()).toEqual(["bays.area", "bays.cover", "kilns.group", "kilns.max", "kilns.name", "requests.spec"]);
        expect(summary(c)).toBe("26 of 33 booking events");
    });

    test("an Area choice through the rail narrows the Timeline's lanes; until a choice, the board reads no bay's key", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        expect(bayPages()).toEqual([]);
        expect(kilnPages()).toEqual([]);
        await press(slot(c, "toolbar").querySelector('[data-record-slice-source="bays"][data-record-slice-field="area"]')!);
        await press(await within(document.body).findByRole("button", { name: "North 2" }));
        expect([...where(store, "allocationKilnYard", "bays").keys()]).toEqual(["area"]);
        expect(where(store, "allocationKilnYard", "kilns").size).toBe(0);
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
        // B-3's eight bookings go with its column, and its 24 lane hours.
        expect(cards(c)).toHaveLength(18);
        expect(cards(c)).not.toContain("3101");
        expect(c.querySelectorAll("[data-allocation-cell]")).toHaveLength(48);
        expect(c.querySelectorAll("[data-allocation-cell][data-free]")).toHaveLength(34);
        expect(bayPages().length).toBeGreaterThan(0);
        // The kilns are not narrowed: none of their keys is read, and every row stays.
        expect(kilnPages()).toEqual([]);
        expect(resourceCount(c)).toBe(33);
        await waitFor(() => expect(summary(c)).toBe("26 of 33 booking events·2 of 3 lanes"));
    });

    test("a preset over both sources narrows each in one gesture; selected again, it clears both", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        const preset = () => toolbar(c).getByRole("button", { name: "North bays, halls" });
        await press(preset());
        expect(where(store, "allocationKilnYard", "bays").get("area")).toEqual(variant("values", ['"North"']));
        expect(where(store, "allocationKilnYard", "kilns").get("group")).toEqual(variant("values", ['"Hall A"', '"Hall B"']));
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
        await waitFor(() => expect(resourceCount(c)).toBe(19));
        expect(preset().getAttribute("aria-pressed")).toBe("true");
        await press(preset());
        expect([where(store, "allocationKilnYard", "bays").size, where(store, "allocationKilnYard", "kilns").size]).toEqual([0, 0]);
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2", "B-3"]));
        await waitFor(() => expect(resourceCount(c)).toBe(33));
    });
});

describe("the Table, narrowed", () => {
    // jsdom scrolls nothing a frame asks it to, and its scroll box has no extent to scroll through: here the Table's has
    // room, and it scrolls as a page does, and says so — only when it moved, as a page says it. A narrowing moves where the
    // Table's view rests (#1398).
    beforeEach(() => {
        vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
            return this.hasAttribute("data-virtual-rows") ? 1_000_000 : 0;
        });
        vi.spyOn(Element.prototype, "scrollTo").mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
            if (typeof options !== "object" || options.top === undefined || options.top === this.scrollTop) return;
            this.scrollTop = options.top;
            this.dispatchEvent(new Event("scroll"));
        } as Element["scrollTo"]);
    });

    test("unnarrowed: 80 rows, 26 bookings and 54 free slots", async () => {
        const { c } = await open(ex.allocationTable);
        expect(total(await folded(c))).toEqual({ rows: 80, bookings: 26, free: 54 });
    });

    test("a lane narrowing hides that lane's rows, free and booked; each band counts what it shows", async () => {
        const { c, store } = await open(ex.allocationTable);
        await narrow(store, "allocationTable", "bays", "area", ["North"]);
        await waitFor(() => expect(tableRow(c, "booking:3101")).toBeNull());
        for (const row of c.querySelectorAll<HTMLElement>("[data-allocation-row]")) expect(["B-1", "B-2"]).toContain(row.children[1]!.textContent);
        const bands = await folded(c);
        expect(bands).toHaveLength(4);
        for (const band of bands) expect(band.rows).toBe(band.bookings + band.free);
        expect(total(bands)).toEqual({ rows: 52, bookings: 18, free: 34 });
    });

    test("a resource narrowing hides a row whose resources it hides; a free row and a row not yet allocated stay", async () => {
        const { c, store } = await open(ex.allocationTable);
        await press(within(tableRow(c, "booking:3101")!).getByRole("button", { name: "Unlink LD-2201 from K-209" }));
        await narrow(store, "allocationTable", "kilns", "group", ["Hall A"]);
        // LD-2202 is on K-102, in Hall A; LD-2201 is now on no kiln.
        await waitFor(() => expect(tableRow(c, "booking:3102")).not.toBeNull());
        expect(tableRow(c, "booking:3101")!.querySelector("[data-status]")!.getAttribute("data-status")).toBe("Not linked");
        expect(tableRow(c, "booking:3104")).toBeNull();
        expect(kilnPages().length).toBeGreaterThan(0);
        expect(bayPages()).toEqual([]);
        // Every free slot, LD-2201, and the six bookings on Hall A's kilns.
        expect(total(await folded(c))).toEqual({ rows: 61, bookings: 7, free: 54 });
    });

    test("both together: a row shows when its lane and one of its resources show", async () => {
        const { c, store } = await open(ex.allocationTable);
        await narrow(store, "allocationTable", "bays", "area", ["North"]);
        await narrow(store, "allocationTable", "kilns", "group", ["Hall A"]);
        await waitFor(() => expect(summary(c)).toBe("26 of 33 booking events·2 of 3 lanes·10 of 33 resources"));
        // LD-2203 (B-1, K-109) shows; LD-2202 (B-3, K-102) is in a hidden lane; LD-2204 (B-1, K-501) on a hidden kiln.
        expect(tableRow(c, "booking:3103")).not.toBeNull();
        expect([tableRow(c, "booking:3102"), tableRow(c, "booking:3104")]).toEqual([null, null]);
        // B-1's and B-2's free slots, and LD-2203, LD-2210, LD-2212 and LD-2220 on Hall A's kilns.
        expect(total(await folded(c))).toEqual({ rows: 38, bookings: 4, free: 34 });
    });

    test("a narrowing keeps the row at the top of the Table where the narrowing holds it — by its key, and the px into it — and else the Table starts at its top (#1398)", async () => {
        const { c, store } = await open(ex.allocationTable);
        const pane = c.querySelector<HTMLElement>("[data-allocation-table] [data-virtual-rows]")!;
        /** Each line the Table has mounted — its row, or its band — and where it starts: its column's top, then each line's height before it. */
        const mounted = () => {
            const column = pane.querySelector<HTMLElement>("[data-index]")!.parentElement!;
            let y = Number(/translateY\((-?[\d.]+)px\)/.exec(column.style.transform)![1]);
            return [...column.querySelectorAll<HTMLElement>(":scope > [data-index]")].map(line => {
                const band = line.querySelector("[data-allocation-band]");
                const row = line.querySelector<HTMLElement>("[data-allocation-row]");
                const at = { key: row?.getAttribute("data-allocation-row") ?? `band ${band?.textContent}`, lane: row?.children[1]?.textContent, y };
                y += band !== null ? 38 : 36;
                return at;
            });
        };
        /** The line at the top of the view, and the px scrolled into it. */
        const atTop = () => {
            const lines = mounted();
            const line = lines.findLast(l => l.y <= pane.scrollTop)!;
            return { key: line.key, into: pane.scrollTop - line.y };
        };
        /** Scroll, and let the scroll settle: TanStack clears its scrolling flag 150ms after the last scroll event. */
        const scrollAndRest = async (px: number) => {
            await act(async () => { pane.scrollTop = px; fireEvent.scroll(pane); });
            await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
        };
        // A row of lane B-1 well down the Table at the top of the view, 10px into it.
        await scrollAndRest(36 * 30);
        const b1 = mounted().find(l => l.lane === "B-1" && l.y > pane.scrollTop)!;
        await scrollAndRest(b1.y + 10);
        expect(atTop()).toEqual({ key: b1.key, into: 10 });
        // The North bays — B-1 and B-2 — hold it: once their rows are in, it is still at the top, 10px into it.
        await narrow(store, "allocationTable", "bays", "area", ["North"]);
        await waitFor(() => expect(mounted().some(l => l.lane === "B-3")).toBe(false));
        expect(atTop()).toEqual({ key: b1.key, into: 10 });
        // The South bay — B-3 — does not: the Table starts at its top.
        await narrow(store, "allocationTable", "bays", "area", ["South"]);
        await waitFor(() => expect(mounted().some(l => l.lane === "B-1")).toBe(false));
        expect(pane.scrollTop).toBe(0);
    });

    test("a split booking shows while any of its resources shows", async () => {
        const { c, store } = await open(ex.allocationSplit);
        await press(toolbar(c).getByRole("radio", { name: "Table" }));
        await narrow(store, "allocationSplit", "kilns", "group", ["Bulk"]);
        // 3201's allocations are on K-601 (Bulk) and K-208; 3202's and 3203's are none of them Bulk. Wed 12's window holds three bookings.
        await waitFor(() => expect(summary(c)).toBe("3 of 33 booking events·2 of 33 resources"));
        expect(total(await folded(c))).toEqual({ rows: 70, bookings: 1, free: 69 });
        await narrow(store, "allocationSplit", "kilns", "group", ["Hall A"]);
        // 3202 is on K-107 and K-110, 3203 on K-305 and K-110: each has an allocation in Hall A; 3201 has none.
        expect(total(await folded(c))).toEqual({ rows: 71, bookings: 2, free: 69 });
    });

    test("the resource Chooser offers the resources the narrowing shows, and the current one; the fit still answers for every one", async () => {
        const { c, store } = await open(ex.allocationTable);
        await narrow(store, "allocationTable", "kilns", "group", ["Hall A"]);
        await waitFor(() => expect(tableRow(c, "booking:3102")).not.toBeNull());
        await press(tableRow(c, "booking:3102")!.querySelector("[data-allocation-cell-side=resource] [aria-haspopup=listbox]")!);
        await settle();
        const list = document.querySelector<HTMLElement>("[data-chooser]")!;
        const offered = [...list.querySelectorAll("[role=option]")].map(o => o.querySelector("span:nth-child(2) > span:first-child")!.textContent).sort();
        expect(offered).toEqual(HALL_A);
        expect(list.querySelector("[role=group]")!.getAttribute("aria-label")).toBe("Current");
        type Answer = { resources: Map<string, unknown> };
        expect((h.fits.answers() as Answer[]).at(-1)!.resources.size).toBe(33);
    });

    test("loads and issues read every resource, whatever the narrowing hides", async () => {
        const { c, store } = await open(ex.allocationTable);
        const issues = () => slot(c, "toolbar").querySelector("[data-allocation-issues]")?.getAttribute("aria-label");
        const load = () => tableRow(c, "booking:3102")!.children[7]!.textContent;
        await waitFor(() => expect(issues()).toBeDefined());
        const before = [issues(), load()];
        await narrow(store, "allocationTable", "bays", "area", ["South"]);
        await narrow(store, "allocationTable", "kilns", "group", ["Hall A"]);
        await waitFor(() => expect(tableRow(c, "booking:3103")).toBeNull());
        expect([issues(), load()]).toEqual(before);
    });

    test("with every read of the records held, a narrowing not read before — Cover › Covered — says `Filtering bookings…` on the footer's line while the board waits for it, never the day's loading, until it lands (retest A2)", async () => {
        const { c, store } = await open(ex.allocationTable);
        await waitFor(() => expect(tableRow(c, "booking:3101")).not.toBeNull());
        const line = () => slot(c, "footer").querySelector<HTMLElement>("[data-footer-line]")!;
        // Every read of the records held on its way to e3, as a slow e3 holds them: the bays' new membership, and the bookings read under it.
        const reads = new Set(["page", "find", "runs", "rows", "within", "read"]);
        const held = h.e3.hold(request => request.dataset?.startsWith("records.") === true && reads.has(request.kind));
        await narrow(store, "allocationTable", "bays", "cover", ["Covered"]);
        await waitFor(() => expect(slot(c, "main").getAttribute("aria-busy")).toBe("true"));
        await waitFor(() => expect(line().hasAttribute("data-idle")).toBe(false));
        expect(line().querySelector("[data-line-text]")?.textContent).toBe("Filtering bookings…");
        await act(async () => { held.release(); });
        await settle();
        await waitFor(() => expect(line().hasAttribute("data-idle")).toBe(true));
        expect(slot(c, "main").getAttribute("aria-busy")).toBe("false");
        expect(tableRow(c, "booking:3101")).not.toBeNull();
    });

    test("a narrowing that leaves nothing says so, in either layout, and Clear filters brings every row back", async () => {
        const { c, store } = await open(ex.allocationTable);
        await narrow(store, "allocationTable", "bays", "area", ["East"]);
        await narrow(store, "allocationTable", "kilns", "group", ["Bulk"]);
        await waitFor(() => expect(c.querySelector("[data-allocation-narrowed-empty]")).not.toBeNull());
        expect(c.querySelectorAll("[data-allocation-row], [data-allocation-band]")).toHaveLength(0);
        expect(c.querySelector("[data-allocation-table-head]")).not.toBeNull();
        expect(c.querySelector("[data-allocation-narrowed-empty]")!.textContent).toContain("No rows match the filters");
        await press(within(c.querySelector<HTMLElement>("[data-allocation-narrowed-empty]")!).getByRole("button", { name: "Clear filters" }));
        expect([where(store, "allocationTable", "bays").size, where(store, "allocationTable", "kilns").size]).toEqual([0, 0]);
        await waitFor(() => expect(c.querySelector("[data-allocation-narrowed-empty]")).toBeNull());
        expect(total(await folded(c))).toEqual({ rows: 80, bookings: 26, free: 54 });
        await press(toolbar(c).getByRole("radio", { name: "Timeline" }));
        await narrow(store, "allocationTable", "bays", "area", ["East"]);
        await waitFor(() => expect(c.querySelector("[data-allocation-narrowed-empty]")).not.toBeNull());
        expect(c.querySelector("[data-allocation-timeline]")).toBeNull();
    });

    test("while main is retained, a free slot's Book and Reserve are off, and a reservation's Remove and Book — each in its place, saying nothing — until the narrowing lands (#1398, CL8, #1585)", async () => {
        const { c, store } = await open(ex.allocationTable);
        const details = () => slot(c, "end").querySelector<HTMLElement>('[data-allocation-inspector="details"]')!;
        const board = () => slot(c, "main").querySelector<HTMLElement>("[data-allocation-main]")!;
        /** Whether each of Details' buttons that edits is off — a Book, a Reserve, a reservation's Remove — by its option and its words. */
        const off = () => Object.fromEntries([...details().querySelectorAll<HTMLButtonElement>("[data-allocation-book] button, [data-allocation-reserve] button, [data-allocation-assigned] button[title^='Remove']")]
            .map(b => [`${b.closest("[data-allocation-option]")?.getAttribute("data-allocation-option") ?? ""} ${b.textContent}`.trim(), b.disabled] as const));
        /** The lanes narrowed to `values` while the bays' reads are held on their way to e3: every one off, main retained, and each as it was once they land. */
        const retained = async (values: readonly string[]) => {
            const was = off();
            const held = h.e3.hold(request => request.dataset === "records.yard_bays");
            await narrow(store, "allocationTable", "bays", "area", values);
            expect(board().getAttribute("aria-disabled")).toBe("true");
            expect(off()).toEqual(Object.fromEntries(Object.keys(was).map(name => [name, true])));
            await act(async () => { held.release(); });
            await settle();
            await waitFor(() => expect(board().hasAttribute("aria-disabled")).toBe(false));
            expect(off()).toEqual(was);
        };
        // B-1's free slot at 00:15: every request it can book, and the resources to reserve it on.
        await press(tableRow(c, "slot:B-1|2027-05-11T00:15:00.000")!.querySelector("span")!);
        await waitFor(() => expect(details().querySelector("[data-allocation-reserve] button")).not.toBeNull());
        expect(Object.keys(off())).toEqual(expect.arrayContaining(["request:LD-2231 Book", "K-305 Reserve"]));
        expect(Object.values(off())).not.toContain(true);
        await retained(["North"]);
        // Reserved on K-305: its Remove, and each Book of a request that fits it, off the same way.
        offering(["V1"]);
        await press(within(details().querySelector<HTMLElement>('[data-allocation-reserve] [data-allocation-option="K-305"]')!).getByRole("button", { name: "Reserve" }));
        await waitFor(() => expect(details().querySelector("[data-allocation-book]")!.textContent).not.toContain("checking fits…"));
        expect(Object.keys(off())).toEqual(expect.arrayContaining(["Remove"]));
        expect(Object.values(off())).toContain(false);
        await retained(["North", "South"]);
    });
});

describe("the Timeline, narrowed", () => {
    test("a lane narrowing keeps every resource row; a resource narrowing every lane column", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await narrow(store, "allocationKilnYard", "bays", "area", ["South"]);
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-3"]));
        expect(resourceCount(c)).toBe(33);
        expect(cards(c)).toEqual(["3101", "3102", "3116", "3118", "3119", "3120", "3123", "3124"]);
        // A card stands in its lane's column among those shown.
        expect(c.querySelector<HTMLElement>('[data-allocation-card="3101"]')!.style.getPropertyValue("--card-lane")).toBe("0");
        await narrow(store, "allocationKilnYard", "bays", "area", ["North", "South"]);
        await narrow(store, "allocationKilnYard", "kilns", "group", ["Bulk"]);
        await waitFor(() => expect(mountedResources(c)).toEqual(["K-601", "K-602"]));
        expect(resourceCount(c)).toBe(2);
        expect(laneHeads(c)).toEqual(["B-1", "B-2", "B-3"]);
        expect(cards(c)).toHaveLength(26);
    });

    test("a focus's link to a card in a hidden lane is not drawn; the focus stays", async () => {
        const spy = vi.mocked(Element.prototype.getBoundingClientRect);
        const base = spy.getMockImplementation()!;
        spy.mockImplementation(function (this: Element) {
            const box = (left: number, width: number, height: number) => ({ x: left, y: 0, top: 0, left, right: left + width, bottom: height, width, height, toJSON() {} });
            if (this.hasAttribute("data-allocation-timeline")) return box(0, 1200, 700);
            if (this.hasAttribute("data-allocation-grid")) return box(10, 336, 1116);
            if (this.hasAttribute("data-allocation-channel")) return box(347, 48, 700);
            return base.call(this);
        });
        const { c, store } = await open(ex.allocationKilnYard);
        await press(c.querySelector('[data-allocation-resource="K-202"]')!);
        const links = () => [...c.querySelectorAll("[data-allocation-links] [data-link]")].map(l => l.getAttribute("data-allocation-link")).sort();
        // K-202 holds LD-2219 in B-3 and LD-2221 in B-2.
        expect(links()).toEqual(["3123|K-202", "3126|K-202"]);
        await narrow(store, "allocationKilnYard", "bays", "area", ["North"]);
        await waitFor(() => expect(links()).toEqual(["3126|K-202"]));
        expect(c.querySelector('[data-allocation-resource="K-202"]')!.getAttribute("aria-pressed")).toBe("true");
    });

    test("a narrowing read while the day stands in keeps the day's bookings in their cells, retained — stale, aria-disabled, never inert: focusable and selectable, Delete and a drag refused — until it lands (#1398, CL5, CL8)", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        const board = () => slot(c, "main").querySelector<HTMLElement>("[data-allocation-main]")!;
        const card = () => c.querySelector<HTMLElement>('[data-allocation-card="3103"]')!;
        expect(board().hasAttribute("data-allocation-stale")).toBe(false);
        // The bays' reads held on their way to e3: the lanes' new membership is in flight.
        const held = h.e3.hold(request => request.dataset === "records.yard_bays");
        await narrow(store, "allocationKilnYard", "bays", "area", ["North"]);
        expect([board().hasAttribute("data-allocation-stale"), board().getAttribute("aria-disabled"), board().hasAttribute("inert")]).toEqual([true, "true", false]);
        // The day stands in, whole: its lanes and its bookings as they were, never a cover.
        expect([laneHeads(c), cards(c).length]).toEqual([["B-1", "B-2", "B-3"], 26]);
        expect(c.querySelector("[data-builder-loading]")).toBeNull();
        // A booking is focusable and selectable; Delete removes nothing, and a drag picks nothing up.
        card().focus();
        expect(document.activeElement).toBe(card());
        await press(card());
        expect(card().getAttribute("aria-pressed")).toBe("true");
        await act(async () => { fireEvent.keyDown(card(), { key: "Delete" }); });
        await settle();
        expect(cards(c)).toHaveLength(26);
        await act(async () => { fireEvent.pointerDown(card(), { pointerId: 1, pointerType: "mouse", clientX: 0, clientY: 0 });
            fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 20, clientY: 20 }); });
        expect(card().hasAttribute("data-dragging")).toBe(false);
        await act(async () => { fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", clientX: 20, clientY: 20 }); });
        await act(async () => { held.release(); });
        await settle();
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
        expect([board().hasAttribute("data-allocation-stale"), board().hasAttribute("aria-disabled"), board().hasAttribute("inert")]).toEqual([false, false, false]);
        // Landed: the selection kept, and Delete takes the booking back.
        expect(card().getAttribute("aria-pressed")).toBe("true");
        await act(async () => { fireEvent.keyDown(card(), { key: "Delete" }); });
        await settle();
        expect(cards(c)).not.toContain("3103");
    });

    test("while main is retained — a narrowing being read, or one that could not be — Details' fields and its buttons that edit are off, as the board takes no edit: a booking's quantity, its own fields, its resource and its allocations take no value it would drop, and its Unlink, Back to Requests, each other gap's Move and its Split… do nothing unsaid — until the narrowing lands (#1398, CL8, #1585)", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        await press(c.querySelector('[data-allocation-card="3103"]')!);
        const details = () => slot(c, "end").querySelector<HTMLElement>('[data-allocation-inspector="details"]')!;
        /**
         * Whether each is off, by name: LD-2203's quantity, its own Spec measured, its resource field and its allocation on K-109; its
         * Split…; and each of its head's buttons and its other gaps' by its words — never Find a fit, which edits nothing.
         */
        const off = () => {
            const at = (name: string, selector: string) => [name, details().querySelector(selector)!.matches(":disabled")] as const;
            const buttons = [...details().querySelectorAll<HTMLButtonElement>("[data-allocation-booking-actions] button:not([data-allocation-find]), [data-allocation-alternative] button")];
            return Object.fromEntries([
                at("quantity", '[data-allocation-booking-section] [data-field="quantity"] input'), at("specMeasured", '[data-allocation-booking-section] [data-field="specMeasured"] input'),
                at("resource", "[data-allocation-resource-field]"), at("allocation", '[data-allocation-parts] [data-field="K-109"] input'), at("split", "[data-allocation-split-open]"),
                ...buttons.map(b => [`${b.textContent} ${b.closest("[data-allocation-alternative]")?.getAttribute("data-allocation-alternative") ?? ""}`.trim(), b.disabled] as const),
            ]);
        };
        /** Each of them on, or each off. */
        const every = (value: boolean) => Object.fromEntries(Object.keys(off()).map(name => [name, value]));
        // Its other gaps, the fit's answer, each its Move.
        await waitFor(() => expect(details().querySelector("[data-allocation-alternative] button")).not.toBeNull());
        expect(Object.keys(off())).toEqual(expect.arrayContaining(["Unlink", "Back to Requests", "split"]));
        expect(off()).toEqual(every(false));
        // The bays' reads held on their way to e3: the lanes' new membership is in flight, main retained.
        const held = h.e3.hold(request => request.dataset === "records.yard_bays");
        await narrow(store, "allocationKilnYard", "bays", "area", ["North"]);
        expect(slot(c, "main").querySelector("[data-allocation-main]")!.getAttribute("aria-disabled")).toBe("true");
        expect(off()).toEqual(every(true));
        await act(async () => { held.release(); });
        await settle();
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
        expect(off()).toEqual(every(false));
        // A narrowing that could not be read keeps them off — the last lanes shown — until Retry lands it.
        const failing = h.unavailable(ex.yardBays);
        await narrow(store, "allocationKilnYard", "bays", "area", ["North", "South"]);
        await waitFor(() => expect(within(slot(c, "banners")).queryByText("Lane results unavailable")).not.toBeNull());
        expect(off()).toEqual(every(true));
        failing();
        await press(within(slot(c, "banners")).getByRole("button", { name: "Retry" }));
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2", "B-3"]));
        expect(off()).toEqual(every(false));
    });

    test("while main is retained, a booking's time stepper and its resource field are marked off, so each looks off as the fields beside it do, until the narrowing lands; a published day's resource field, off as it prints the resource, is never marked (#1585)", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        await press(c.querySelector('[data-allocation-card="3103"]')!);
        const details = () => slot(c, "end").querySelector<HTMLElement>('[data-allocation-inspector="details"]')!;
        /** Whether LD-2203's time stepper and its resource field are each marked off. */
        const marked = () => ["[data-allocation-stepper]", "[data-allocation-resource-field]"].map(selector => details().querySelector(selector)!.hasAttribute("data-disabled"));
        expect(marked()).toEqual([false, false]);
        // The bays' reads held on their way to e3: main retained.
        const held = h.e3.hold(request => request.dataset === "records.yard_bays");
        await narrow(store, "allocationKilnYard", "bays", "area", ["North"]);
        expect(marked()).toEqual([true, true]);
        await act(async () => { held.release(); });
        await settle();
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
        expect(marked()).toEqual([false, false]);
        // A published day takes no edit at all: its resource field is off, and prints the resource as its form prints the rest.
        const published = await open(ex.allocationPublished);
        await press(published.c.querySelector('[data-allocation-card="3001"]')!);
        const field = slot(published.c, "end").querySelector<HTMLButtonElement>("[data-allocation-resource-field]")!;
        expect([field.disabled, field.hasAttribute("data-disabled")]).toEqual([true, false]);
    });

    test("whatever source's narrowing is read — the lanes', the resources' or the requests' — the footer's line says the board's bookings are being filtered, `Filtering bookings…`, until it lands (#1398, CL3)", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        const line = () => slot(c, "footer").querySelector<HTMLElement>("[data-footer-line]")!;
        const reads: readonly { source: "bays" | "kilns" | "requests"; field: string; values: readonly string[]; dataset: string }[] = [
            { source: "bays", field: "area", values: ["North"], dataset: "records.yard_bays" },
            { source: "kilns", field: "group", values: ["Bulk"], dataset: "records.kilns" },
            { source: "requests", field: "spec", values: ["MC14"], dataset: "records.requests" },
        ];
        for (const read of reads) {
            // The source's reads held on their way to e3: its new membership is in flight, the last standing in.
            const held = h.e3.hold(request => request.dataset === read.dataset);
            await narrow(store, "allocationKilnYard", read.source, read.field, read.values);
            await waitFor(() => expect(line().querySelector("[data-line-text]")?.textContent, read.source).toBe("Filtering bookings…"));
            await act(async () => { held.release(); });
            await settle();
            await waitFor(() => expect(line().hasAttribute("data-idle"), read.source).toBe(true));
        }
    });

    test("a failed lane read keeps the last lanes, says `Lane results unavailable`, and Retry reads the lanes again", async () => {
        const { c, store } = await open(ex.allocationKilnYard);
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        const failing = h.unavailable(ex.yardBays);
        await narrow(store, "allocationKilnYard", "bays", "area", ["North"]);
        const banner = () => within(slot(c, "banners")).queryByText("Lane results unavailable");
        await waitFor(() => expect(banner()).not.toBeNull());
        expect(within(slot(c, "banners")).queryByText("Resource results unavailable")).toBeNull();
        // The last complete membership still shows, retained (#1398, CL8): aria-disabled, taking no gesture.
        expect(laneHeads(c)).toEqual(["B-1", "B-2", "B-3"]);
        const board = slot(c, "main").querySelector("[data-allocation-main]")!;
        expect([board.getAttribute("aria-disabled"), board.hasAttribute("inert")]).toEqual(["true", false]);
        // The service answers again: Retry asks again at once.
        failing();
        await press(within(slot(c, "banners")).getByRole("button", { name: "Retry" }));
        await waitFor(() => expect(banner()).toBeNull());
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
    });
});

describe("a filter change rebuilds no builder (#1354)", () => {
    test("a choice on the rail builds the board no more: the lanes, the resource rows and the summary follow it over the payload it mounted with", async () => {
        const builds = countBuilds("Allocation", programOf(ex.allocationKilnYard));
        const { c, store } = await open(ex.allocationKilnYard, { program: builds.program });
        await waitFor(() => expect(cards(c)).toHaveLength(26));
        const mounted = [builds.runs, builds.decodes];
        expect(Math.min(...mounted)).toBeGreaterThan(0);
        await narrow(store, "allocationKilnYard", "bays", "area", ["North"]);
        await waitFor(() => expect(laneHeads(c)).toEqual(["B-1", "B-2"]));
        await narrow(store, "allocationKilnYard", "kilns", "group", ["Bulk"]);
        await waitFor(() => expect(resourceCount(c)).toBe(2));
        await waitFor(() => expect(summary(c)).toBe("26 of 33 booking events·2 of 3 lanes·2 of 33 resources"));
        expect([builds.runs, builds.decodes], "no choice runs the body again or decodes a payload").toEqual(mounted);
    });
});
