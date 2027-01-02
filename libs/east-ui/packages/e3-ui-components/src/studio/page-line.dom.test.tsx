/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * What the page library's popovers say of their writes — Delete, New page and Publish — where there is no connection, and
 * where the answer is lost (east-workspace#2176): over e3 itself, on a mounted library. And one that is left while it waits.
 */

import { expect, test, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import * as alertsExamples from "@elaraai/e3-ui/examples/studio/alerts";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { lost, lostFromTheSave, pageNetwork } from "../record/page-network.test-utils.js";
import { touchFrame } from "../sheet/frame.test-utils.js";
// The page library is an extension: its renderer registers as it loads.
import "./library.js";

const h = e3Harness({ "studio/studio": ex, "studio/alerts": alertsExamples }, { measure: true });
const NO_ANSWER = "No answer yet. Keep this page open.";

const stage = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-stage]")!;
const shown = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-library-shown]");
const cards = (c: HTMLElement) => [...stage(c).querySelectorAll<HTMLElement>("[data-library-gallery] [data-library-card]")];
const cardOf = (c: HTMLElement, title: string) => cards(c).find((card) => card.querySelector("[data-library-title]")!.textContent === title)!;
const popover = () => within(screen.getByRole("dialog"));
const pages = async () => [...(await h.read(ex.studioPlacePages)).keys()].map((key) => key.page);
const committed = async () => (await h.history(ex.studioPlacePages)).commits.length;

async function press(el: Element) { await act(async () => { fireEvent.mouseDown(el, { button: 0 }); fireEvent.click(el); }); await settle(); }
/** Opens a card's More from the keyboard, and picks an item. */
async function pick(c: HTMLElement, title: string, name: string) {
    const trigger = within(cardOf(c, title)).getByRole("button", { name: `More for ${title}` });
    await act(async () => { trigger.focus(); fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
    const menu = screen.getByRole("menu");
    for (let i = 0; i < 20 && menu.querySelector("[data-highlighted]")?.textContent !== name; i++) {
        await act(async () => { fireEvent.keyDown(menu, { key: "ArrowDown" }); });
    }
    await act(async () => { fireEvent.keyDown(menu, { key: "Enter" }); });
    await settle();
}
async function mountLibrary(): Promise<HTMLElement> {
    const { container } = await h.mount(ex.studioLibraryInPlace, { storageKey: "page-line" });
    await vi.waitFor(() => expect(cards(container).length).toBeGreaterThan(0));
    await settle();
    return container;
}
/** The write is in and its answer lost: the popover says so after ten seconds, offers nothing more to press, and closes by itself once the connection is back. */
async function waitsAndCloses(net: ReturnType<typeof pageNetwork>, before: number): Promise<void> {
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(NO_ANSWER), { timeout: 20_000 });
    expect(popover().queryByRole("button", { name: /Retry/ })).toBeNull();
    net.fate = (_going, go) => go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 20_000 });
    expect(await committed() - before, "made once").toBe(1);
}

test("Delete: no connection is said in the popover, which stays; the next press deletes, and where that answer is lost it says to keep the page open, and closes by itself", async () => {
    const net = pageNetwork(h), c = await mountLibrary(), before = await committed();
    await pick(c, "Account detail", "Delete…");
    net.fate = async () => lost();
    await press(popover().getByRole("button", { name: "Delete page" }));
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("No connection. Nothing was changed."), { timeout: 15_000 });
    net.fate = lostFromTheSave("all");
    await press(popover().getByRole("button", { name: "Delete page" }));
    await waitsAndCloses(net, before);
    expect(await pages()).not.toContain("Account detail");
}, 60_000);

test("New page: its answer lost, it says to keep the page open, and closes by itself", async () => {
    const net = pageNetwork(h), c = await mountLibrary(), before = await committed();
    await press(within(stage(c).querySelector<HTMLElement>('[data-builder-frame] [data-frame-slot="toolbar"]')!).getByRole("button", { name: "New page" }));
    await act(async () => { fireEvent.change(popover().getByRole("textbox", { name: /name/i }), { target: { value: "Night shift" } }); });
    net.fate = lostFromTheSave("all");
    await press(popover().getByRole("button", { name: /^Create/ }));
    await waitsAndCloses(net, before);
    expect(await pages()).toContain("Night shift");
}, 60_000);

test("New page on a phone, left while it waits: Back closes it once it says that there is no answer yet, and not before; what refuses it is said over the page opened meanwhile, and in the library", async () => {
    const restore = touchFrame(390, { builder: true });
    try {
        const net = pageNetwork(h), c = await mountLibrary(), before = await committed();
        await press(within(stage(c).querySelector<HTMLElement>('[data-builder-frame] [data-frame-slot="toolbar"]')!).getByRole("button", { name: "New page" }));
        await act(async () => { fireEvent.change(popover().getByRole("textbox", { name: /name/i }), { target: { value: "Overview" } }); });
        let arrive!: () => void;
        const held = new Promise<void>((resolve) => { arrive = resolve; });
        net.fate = async (going, go) => { if (going.saves > 0) await held; return go(); };
        await press(popover().getByRole("button", { name: /^Create/ }));
        await press(popover().getByRole("button", { name: "Back" }));
        await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(NO_ANSWER), { timeout: 20_000 });
        await press(popover().getByRole("button", { name: "Back" }));
        expect(screen.queryByRole("dialog")).toBeNull();
        await press(cardOf(c, "Regional rollup").querySelector("[data-library-primary]")!);
        await act(async () => { arrive(); });
        const why = "Overview: Overview is already a page or a template here.";
        await waitFor(() => expect(shown(c)!.textContent).toContain(why), { timeout: 20_000 });
        await press(within(shown(c)!).getByRole("button", { name: "Back to library" }));
        expect([shown(c), stage(c).textContent!.includes(why), await committed() - before]).toEqual([null, true, 0]);
    } finally {
        restore();
    }
}, 60_000);

test.each([
    { what: "New page", ask: (c: HTMLElement) => press(within(stage(c).querySelector<HTMLElement>('[data-builder-frame] [data-frame-slot="toolbar"]')!).getByRole("button", { name: "New page" })), name: "Night shift", verb: /^Create/, said: "Night shift was made." },
    { what: "Duplicate", ask: (c: HTMLElement) => pick(c, "Account detail", "Duplicate…"), name: "Night shift", verb: /^Duplicate/, said: "Night shift was made." },
    { what: "Delete", ask: (c: HTMLElement) => pick(c, "Account detail", "Delete…"), name: undefined, verb: "Delete page", said: "Account detail deleted." },
])("$what, closed while it waits: who has opened another page meanwhile stays there, and the library's notice says what was done", async ({ ask, name, verb, said }) => {
    const net = pageNetwork(h), c = await mountLibrary(), before = await committed();
    await ask(c);
    if (name !== undefined) await act(async () => { fireEvent.change(popover().getByRole("textbox", { name: /name/i }), { target: { value: name } }); });
    let arrive!: () => void;
    const held = new Promise<void>((resolve) => { arrive = resolve; });
    net.fate = async (going, go) => { if (going.saves > 0) await held; return go(); };
    await press(popover().getByRole("button", { name: verb }));
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(NO_ANSWER), { timeout: 20_000 });
    expect(popover().queryByRole("button", { name: "Cancel" })).toBeNull();
    await press(popover().getAllByRole("button", { name: "Close" }).at(-1)!);
    await press(cardOf(c, "Regional rollup").querySelector("[data-library-primary]")!);
    const there = () => [shown(c)!.textContent!.includes("Regional rollup"), within(shown(c)!).getAllByRole("radio").map((radio) => radio.getAttribute("aria-checked"))];
    const was = there();
    await act(async () => { arrive(); });
    await waitFor(() => expect(shown(c)!.textContent).toContain(said), { timeout: 20_000 });
    expect([there(), await committed() - before]).toEqual([was, 1]);
}, 60_000);

test("Publish: its answer lost, it says to keep the page open, and closes by itself", async () => {
    const net = pageNetwork(h), c = await mountLibrary(), before = await committed();
    await press(cardOf(c, "Account detail").querySelector("[data-library-primary]")!);
    await waitFor(() => expect(within(shown(c)!).getByRole("button", { name: "Publish…" })).toBeTruthy(), { timeout: 10_000 });
    await press(within(shown(c)!).getByRole("button", { name: "Publish…" }));
    net.fate = lostFromTheSave("all");
    await press(popover().getByRole("button", { name: "Publish v1" }));
    await waitsAndCloses(net, before);
}, 60_000);
