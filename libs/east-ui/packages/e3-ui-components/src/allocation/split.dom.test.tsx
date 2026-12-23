/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Split loads and Find a fit (#1332, `Allocation Spec.md` §9.10, A70–A74) over
 * the kiln yard's Wed 12, its loads split across kilns, through the
 * dispatcher, the shared drag layer and the yard's fit served by name: the
 * card's line and the Partly allocated issue (A70); `Split…` of the remainder
 * and, on a booking wholly on its resources, of its largest allocation (#1362),
 * each allocation's field, Unlink of one, the connector and a link's drag, and the
 * Table's allocation chips with `+ resource` (A71); a link per allocation, weighted within its
 * family (A72); the fit asked for the quantity placed (A73); and Find a fit,
 * as an issue's fix and a booking's action, in the Library's Resources tab (A74).
 * Every fit is the yard's answer.
 */
import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FloatType, StringType, compareFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { pointAt } from "@elaraai/east-ui-components/testing";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import { act, allocationHarness, settle, slot, stubLinkGeometry, type FitResult } from "./harness.test-utils.js";
import { chooser } from "./inspector.test-utils.js";

const h = allocationHarness();
const byScore = compareFor(FloatType);
const byKey = compareFor(StringType);
const details = (c: HTMLElement) => slot(c, "end").querySelector<HTMLElement>('[data-allocation-inspector="details"]')!;
const issuesTab = (c: HTMLElement) => slot(c, "end").querySelector<HTMLElement>('[data-allocation-inspector="issues"]')!;
const card = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-allocation-card="${id}"]`)!;
const connector = (c: HTMLElement, id: string) => card(c, id).querySelector<HTMLElement>("[data-allocation-connector]")!;
const row = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-allocation-resource="${key}"]`)!;
const tableRow = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-allocation-row="${key}"]`)!;
const toolbar = (c: HTMLElement) => within(slot(c, "toolbar"));
const undo = (c: HTMLElement) => toolbar(c).getByRole("button", { name: editingMessages.undo() });
const redo = (c: HTMLElement) => toolbar(c).getByRole("button", { name: editingMessages.redo() });
const save = (c: HTMLElement) => toolbar(c).getByRole("button", { name: editingMessages.apply() });
const text = (el: Element | null | undefined) => el?.textContent ?? null;
const button = (root: HTMLElement, name: string | RegExp) => within(root).getByRole("button", { name });
async function press(node: Element | null | undefined) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); }
async function key(c: HTMLElement, k: string) { await act(async () => { fireEvent.keyDown(slot(c, "main"), { key: k }); }); await settle(); }
/** Lets the shared number inputs' boxes catch up: zag writes a box's text on an animation frame once its number changes, as the number input's own tests wait for. */
async function frames() { await act(async () => { for (let i = 0; i < 3; i++) await new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); }); }); }
async function open(example: { fn: { toIR(): unknown } } = ex.allocationSplit) { const r = await h.mount(example); return r.container; }
async function tab(c: HTMLElement, side: "start" | "end", name: string) { await press(within(slot(c, side)).getAllByRole("tab").find(t => t.textContent!.startsWith(name))); }
async function hover(from: Element, into: Element) {
    expect(from).toBeTruthy(); expect(into).toBeTruthy();
    await act(async () => { pointAt(from); fireEvent.pointerDown(from, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 0, clientY: 0 }); pointAt(into); fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 10, clientY: 10 }); });
    await settle();
    await act(async () => { pointAt(into); fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 12, clientY: 12 }); });
    await settle();
}
async function over(into: Element, x = 14) { await act(async () => { pointAt(into); fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: x, clientY: 12 }); }); await settle(); }
async function release() { await act(async () => { fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", clientX: 14, clientY: 12 }); }); await settle(); }
/** The yard fit's latest answer to placing a booking, with a quantity. */
const answerFor = (booking: string, quantity: number) => [...h.fits.answers()].reverse().find(a => {
    const ask = (a as FitResult).ask;
    return ask.type === "place" && ask.value.subject.type === "booking" && ask.value.subject.value === booking && ask.value.quantity === quantity;
}) as FitResult | undefined;
/** Every quantity the fit was asked to place a booking with, in turn. */
const placedOf = (booking: string) => h.fits.answers().flatMap(a => {
    const ask = (a as FitResult).ask;
    return ask.type === "place" && ask.value.subject.type === "booking" && ask.value.subject.value === booking ? [ask.value.quantity] : [];
});
/** An answer's fits, best first — ties in the resources' order — but those it leaves out. */
const fitsOf = (a: FitResult, except: readonly string[] = []) => [...a.resources].flatMap(([k, f]) => f.type === "fits" && !except.includes(k) ? [{ k, score: f.value.score }] : [])
    .sort((x, y) => byScore(y.score, x.score)).map(f => f.k);
const whyOf = (a: FitResult, key: string) => { const f = a.resources.get(key)!; return f.type === "fits" ? `${f.value.why}${f.value.warn.type === "some" ? ` · ${f.value.warn.value}` : ""}` : f.value.reason; };
/** A booking as the yard's bookings record holds it. */
const saved = async (booking: string) => (await h.read(ex.kilnBookings)).get(booking)!;
/** A booking's allocations as its cards have them, by their resource: each its key and its amount. */
const allocationsShown = (c: HTMLElement) => [...details(c).querySelectorAll<HTMLElement>("[data-allocation-part]")]
    .map((part): [string, number] => [part.getAttribute("data-allocation-part")!, Number(within(part).getByRole<HTMLInputElement>("spinbutton").value)]).sort(([a], [b]) => byKey(a, b));
/** What it has nowhere, as the row that places it says. */
const remainder = (c: HTMLElement) => /[\d.]+ m³ unallocated/.exec(text(details(c).querySelector("[data-allocation-rest]")) ?? "")?.[0] ?? null;
/** What an allocation says of an amount it refused. */
const refusalOf = (c: HTMLElement, key: string) => text(details(c).querySelector(`[data-allocation-part="${key}"] [data-allocation-amount-refusal]`));
/** `Split…`'s popover, portaled out of the pane, and whether it is open: closed, it stays mounted while its booking has something to split. */
const splitBox = (booking: string) => document.querySelector<HTMLElement>(`[data-allocation-split="${booking}"]`);
const splitOpen = (booking: string) => splitBox(booking)?.closest("[role=dialog]")?.getAttribute("data-state") === "open";
/** A booking's code, as its card shows it. */
const codeOf = (c: HTMLElement, id: string) => text(card(c, id).querySelector("[data-allocation-code]"));
const options = (root: HTMLElement, section: string) => [...root.querySelectorAll(`[role=group][aria-label="${section}"] [role=option]`)]
    .map(o => o.querySelector("span:nth-child(2) > span:first-child")!.textContent);

describe("a split booking on its card and in Issues (A70)", () => {
    test("A70 — the card's second line reads `→ K-601 + 1` with `4 m³ unallocated` in warn after it, its tooltip the whole; a wholly split booking's says only where it is", async () => {
        const c = await open();
        const line = card(c, "3201").querySelector<HTMLElement>("[data-allocation-to]")!;
        expect([line.textContent, text(line.querySelector("[data-allocation-left]"))]).toEqual(["K-601 + 1 · 4 m³ unallocated", "4 m³ unallocated"]);
        expect(card(c, "3201").title).toContain("on K-601 + 1 · 4 m³ unallocated");
        expect([text(card(c, "3202").querySelector("[data-allocation-to]")), card(c, "3202").querySelector("[data-allocation-left]")]).toEqual(["K-107 + 1", null]);
    });

    test("A70 — Issues lists it as Partly allocated, a warning: `LD-2232 · 30 m³`, `4 m³ unallocated · B-1 06:15`; it never blocks Save", async () => {
        const c = await open();
        await tab(c, "end", "Issues");
        const group = issuesTab(c).querySelector<HTMLElement>('[data-allocation-issue-group="unallocated"]')!;
        expect([group.firstElementChild!.textContent, group.firstElementChild!.getAttribute("data-tone")]).toEqual(["Partly allocated1", "warning"]);
        const issue = group.querySelector<HTMLElement>("[data-allocation-issue]")!;
        expect([...issue.children].slice(0, 2).map(e => e.textContent)).toEqual(["LD-2232 · 30 m³Show", "4 m³ unallocated · B-1 06:15"]);
        // A draft of another booking Saves with the issue standing.
        await press(card(c, "3202"));
        await press(button(details(c), "One hour later"));
        await press(save(c));
        expect((await saved("3202")).at).toEqual(new Date("2027-05-12T08:35:00Z"));
        expect([...(await saved("3201")).kilns]).toEqual([["K-208", 6], ["K-601", 20]]);
    });
});

describe("splitting (A71, A73)", () => {
    test("A71 — each allocation a card with its amount, by its resource, and what they leave on a row of its own; `Split…`, of its largest allocation, where nothing is left", async () => {
        const c = await open();
        await press(card(c, "3201"));
        expect([allocationsShown(c), remainder(c), details(c).querySelector("[data-allocation-split-open]")]).toEqual([[["K-208", 6], ["K-601", 20]], "4 m³ unallocated", null]);
        // A wholly split booking: its allocations, nothing left, and `Split…` of its largest allocation (#1362).
        await press(card(c, "3202"));
        expect([allocationsShown(c), remainder(c)]).toEqual([[["K-107", 12], ["K-110", 6]], null]);
        expect(details(c).querySelector("[data-allocation-split-open]")!.getAttribute("title")).toBe(`Split ${codeOf(c, "3202")} · 12 m³ on K-107`);
    });

    test("A71, A73 — the row of what is left puts it on another resource: the Chooser the fit's answer for it, the booking's own resources left out; one draft that Saves", async () => {
        const c = await open();
        await press(card(c, "3201"));
        await press(details(c).querySelector("[data-allocation-rest]"));
        // The question is the remainder's: 4 m³ of the booking placed (A73).
        const answer = answerFor("3201", 4)!;
        expect(answer).toBeDefined();
        const offered = options(chooser(), "Resources that fit");
        expect(offered).toEqual(fitsOf(answer, ["K-208", "K-601"]));
        await press(within(chooser()).getByRole("option", { name: new RegExp(offered[0]!) }));
        expect(chooser()).toBeNull();
        expect([allocationsShown(c).map(([k]) => k), remainder(c)]).toEqual([["K-208", "K-601", offered[0]!].sort(byKey), null]);
        expect(text(card(c, "3201").querySelector("[data-allocation-to]"))).toBe("K-601 + 2");
        await press(save(c));
        expect((await saved("3201")).kilns.get(offered[0]!)).toBe(4);
        await tab(c, "end", "Issues");
        expect(issuesTab(c).querySelector('[data-allocation-issue-group="unallocated"]')).toBeNull();
    });

    test("A71, A73 — `Split…` on a booking wholly on its resources takes half its largest allocation by default onto the resource chosen, the fit asked for that half, the booking's own resources left out: one step Undo takes back, that Saves (#1362)", async () => {
        const c = await open();
        // 3202: 12 on K-107 and 6 on K-110, nothing left.
        await press(card(c, "3202"));
        await press(details(c).querySelector("[data-allocation-split-open]"));
        const box = splitBox("3202")!;
        expect(box.closest("[role=dialog]")!.textContent).toContain(`Split ${codeOf(c, "3202")} · 12 m³ on K-107`);
        // The question is the half's: 6 m³ of the booking placed (A73).
        const answer = answerFor("3202", 6)!;
        expect(answer).toBeDefined();
        const offered = options(box, "Resources that fit");
        expect(offered.length).toBeGreaterThan(0);
        expect(offered).toEqual(fitsOf(answer, ["K-107", "K-110"]));
        await press(within(box).getByRole("option", { name: new RegExp(offered[0]!) }));
        await frames();
        expect(splitOpen("3202")).toBe(false);
        // K-107 keeps the other half; nothing is left unallocated.
        const split = [["K-107", 6], ["K-110", 6], [offered[0]!, 6]].sort((x, y) => byKey(x[0] as string, y[0] as string));
        expect([allocationsShown(c), remainder(c)]).toEqual([split, null]);
        // One step: Undo puts the booking back whole on its two resources, Redo splits it again.
        await press(undo(c)); await frames();
        expect(allocationsShown(c)).toEqual([["K-107", 12], ["K-110", 6]]);
        await press(redo(c)); await frames();
        expect(allocationsShown(c)).toEqual(split);
        await press(save(c));
        expect([...(await saved("3202")).kilns]).toEqual(split);
    });

    test("A71, A73 — an allocation's field sets what it holds, no more than it and the remainder: 20 → 16 leaves 8; more refused, never held to them; its × unlinks it", async () => {
        const c = await open();
        await press(card(c, "3201"));
        const user = userEvent.setup();
        const k601 = () => within(details(c).querySelector<HTMLElement>('[data-allocation-part="K-601"]')!).getByRole("spinbutton");
        const type = async (value: string) => {
            await user.clear(k601());
            for (const k of value) { await user.type(k601(), k); await settle(); }
            await user.keyboard("{Enter}");
            await settle();
            await frames();
        };
        await type("16");
        expect([allocationsShown(c), remainder(c)]).toEqual([[["K-208", 6], ["K-601", 16]], "8 m³ unallocated"]);
        // More than the allocation and the remainder together is refused, never held to them: the field shows the 16 it holds,
        // and says the most it takes — and 24, all of them, is taken.
        await type("99");
        expect([allocationsShown(c), remainder(c), refusalOf(c, "K-601")]).toEqual([[["K-208", 6], ["K-601", 16]], "8 m³ unallocated", "At most 24 m³: the 16 here and 8 unallocated."]);
        await type("24");
        expect([allocationsShown(c), remainder(c), refusalOf(c, "K-601")]).toEqual([[["K-208", 6], ["K-601", 24]], null, null]);
        // Its × unlinks K-208: what it held is unallocated again.
        await press(button(details(c), "Unlink LD-2232 from K-208"));
        expect([allocationsShown(c), remainder(c)]).toEqual([[["K-601", 24]], "6 m³ unallocated"]);
        // Each edit one step: Undo puts K-208 back.
        await press(undo(c));
        expect(allocationsShown(c)).toEqual([["K-208", 6], ["K-601", 24]]);
        await press(save(c));
        expect([...(await saved("3201")).kilns]).toEqual([["K-208", 6], ["K-601", 24]]);
    });

    test("A57, A71 — a split booking's quantity under what its allocations take is refused, never held to them: the field shows the 30 it holds, and says the least, 26", async () => {
        const c = await open();
        await press(card(c, "3201"));
        const user = userEvent.setup();
        const field = () => details(c).querySelector<HTMLElement>('[data-allocation-booking-section] [data-field="quantity"]')!;
        await user.clear(within(field()).getByRole("spinbutton"));
        for (const k of "20") { await user.type(within(field()).getByRole("spinbutton"), k); await settle(); }
        await user.keyboard("{Enter}");
        await settle();
        await frames();
        expect([Number((within(field()).getByRole("spinbutton") as HTMLInputElement).value), text(field().querySelector("[data-scope=field][data-part=error-text]")), remainder(c)])
            .toEqual([30, "at least 26", "4 m³ unallocated"]);
    });

    test("A71, A73 — the connector links the remainder: the fit asked for 4 m³, a drop on a fit puts 4 m³ there", async () => {
        const c = await open();
        await press(card(c, "3201"));
        await hover(connector(c, "3201"), row(c, "K-101"));
        const answer = answerFor("3201", 4)!;
        const best = fitsOf(answer, ["K-601"])[0]!;
        await over(details(c).querySelector<HTMLElement>(`[data-allocation-drop-row="${best}"]`)!);
        await release();
        const held = best === "K-208" ? 10 : 4;
        expect([allocationsShown(c).find(([k]) => k === best), remainder(c)]).toEqual([[best, held], null]);
        await press(save(c));
        expect((await saved("3201")).kilns.get(best)).toBe(held);
        expect(placedOf("3201")).toContain(4);
    });
});

describe("the Table's allocations (A71, A73)", () => {
    /** The Table on Wed 12, its pane scrolled until the split bookings' rows are mounted. */
    async function table() {
        const c = await open(ex.allocationTable);
        await key(c, "]");
        const el = c.querySelector<HTMLElement>("[data-allocation-table] [data-virtual-rows]")!;
        for (let top = 0; (c.querySelector('[data-allocation-row="booking:3201"]') === null || c.querySelector('[data-allocation-row="booking:3202"]') === null) && top <= 120 * 36; top += 6 * 36) {
            await act(async () => { el.scrollTop = top; fireEvent.scroll(el); }); await settle();
        }
        expect([tableRow(c, "booking:3201"), tableRow(c, "booking:3202")].every(r => r !== null)).toBe(true);
        return c;
    }
    const chips = (c: HTMLElement, booking: string) => [...tableRow(c, `booking:${booking}`).querySelectorAll<HTMLElement>('[data-allocation-chip="part"]')]
        .map(chip => [chip.getAttribute("data-allocation-part"), text(chip.querySelector("span:first-child")), text(chip.querySelector("span:nth-child(2)"))]);

    test("A71 — a split booking's allocations as resource chips with their quantities, largest first, and `+ resource` for its remainder; a wholly split booking has none", async () => {
        const c = await table();
        expect(chips(c, "3201")).toEqual([["K-601", "K-601", "20 m³"], ["K-208", "K-208", "6 m³"]]);
        const plus = tableRow(c, "booking:3201").querySelector<HTMLElement>('[data-allocation-placeholder="remainder"]')!;
        expect([plus.textContent, plus.getAttribute("aria-label")]).toEqual(["resource", "Choose a resource for the 4 m³ unallocated"]);
        expect(chips(c, "3202")).toEqual([["K-107", "K-107", "12 m³"], ["K-110", "K-110", "6 m³"]]);
        expect(tableRow(c, "booking:3202").querySelector('[data-allocation-placeholder="remainder"]')).toBeNull();
    });

    test("A71, A73 — `+ resource` links the remainder, asked for 4 m³, the booking's resources left out; a chip's face moves its allocation, asked for its own 6 m³; its × unlinks it", async () => {
        const c = await table();
        await press(tableRow(c, "booking:3201").querySelector('[data-allocation-placeholder="remainder"]'));
        const box = chooser();
        const remainderFits = options(box, "Resources that fit");
        expect(remainderFits).toEqual(fitsOf(answerFor("3201", 4)!, ["K-208", "K-601"]));
        await press(within(box).getByRole("option", { name: new RegExp(remainderFits[0]!) }));
        expect(chips(c, "3201").map(([k, , q]) => [k, q])).toContainEqual([remainderFits[0]!, "4 m³"]);
        expect(tableRow(c, "booking:3201").querySelector('[data-allocation-placeholder="remainder"]')).toBeNull();
        // K-208's face: its own allocation, 6 m³, onto another resource.
        await press(button(tableRow(c, "booking:3201"), "Move the 6 m³ on K-208 to another resource"));
        const moving = chooser();
        expect(options(moving, "Current")).toEqual(["K-208"]);
        expect(placedOf("3201")).toContain(6);
        const to = options(moving, "Resources that fit").find(k => k !== remainderFits[0] && k !== "K-601")!;
        await press(within(moving).getByRole("option", { name: new RegExp(to) }));
        expect(chips(c, "3201").map(([k, , q]) => [k, q])).toContainEqual([to, "6 m³"]);
        expect(chips(c, "3201").some(([k]) => k === "K-208")).toBe(false);
        // A chip's × unlinks its allocation, and `+ resource` comes back for what it held.
        await press(button(tableRow(c, "booking:3201"), `Unlink LD-2232 from ${to}`));
        expect(tableRow(c, "booking:3201").querySelector<HTMLElement>('[data-allocation-placeholder="remainder"]')!.getAttribute("aria-label")).toBe("Choose a resource for the 6 m³ unallocated");
    });
});

describe("links (A72, A71)", () => {
    test("A72 — each allocation is its own link, weighted by its quantity within the family: the split booking in the focus links to each of its resources", async () => {
        stubLinkGeometry();
        const c = await open();
        await press(card(c, "3201"));
        expect([...c.querySelectorAll("[data-allocation-links] [data-allocation-link]")].map(link => link.getAttribute("data-allocation-link"))).toEqual(["3201|K-601", "3201|K-208"]);
        // K-601's allocation, 20 m³, is the family's largest — the heaviest, 6 (ruled 17 Nov 2026 over §15's 8) — and K-208's, 6 m³, a third
        // of it at most: each run of the lines is as wide as what goes along it.
        const widths = [...c.querySelectorAll("[data-allocation-links] [data-plan-ribbon-band]")].map(band => Number(band.getAttribute("stroke-width")));
        expect([...new Set(widths)].sort()).toEqual([2, 6]);
    });

    test("A71, A73 — dragging a link moves its allocation alone: the fit asked for its 6 m³", async () => {
        stubLinkGeometry();
        const c = await open();
        await press(card(c, "3201"));
        const caption = c.querySelector<SVGGElement>('[data-allocation-caption="3201|K-208"]')!;
        await hover(caption, row(c, "K-101"));
        expect(placedOf("3201")).toContain(6);
        const answer = answerFor("3201", 6)!;
        const to = fitsOf(answer, ["K-208"])[0]!;
        await over(details(c).querySelector<HTMLElement>(`[data-allocation-drop-row="${to}"]`)!);
        await release();
        await press(save(c));
        // Its 6 m³ moves alone: onto K-601, it joins the allocation there.
        const allocations = Object.fromEntries((await saved("3201")).kilns);
        expect(allocations).toEqual(to === "K-601" ? { "K-601": 26 } : { "K-601": 20, [to]: 6 });
    });
});

describe("Find a fit (A74, A73)", () => {
    test("A74 — Partly allocated's fix asks the fit for the booking's 4 m³ and opens its Chooser on the fits, best first; one chosen, the issue is gone", async () => {
        const c = await open();
        await tab(c, "end", "Issues");
        await press(button(issuesTab(c).querySelector<HTMLElement>('[data-allocation-issue-group="unallocated"]')!, "Find a fit"));
        expect(text(details(c).querySelector("[data-inspector-kind]"))).toBe("Booking 3201");
        const answer = answerFor("3201", 4)!, fits = options(chooser(), "Resources that fit");
        expect(fits).toEqual(fitsOf(answer, ["K-208", "K-601"]));
        await press(within(chooser()).getByRole("option", { name: new RegExp(fits[0]!) }));
        await tab(c, "end", "Issues");
        expect(issuesTab(c).querySelector('[data-allocation-issue-group="unallocated"]')).toBeNull();
    });
});
