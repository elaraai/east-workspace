/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The history item (#988) is one item of the shared toolbar, the same in every
 * editable collection: the whole bar while the row has room, the buttons alone
 * once it has not — its one step taken after every other item's — and measured
 * again whenever what it says changes. jsdom lays nothing out, so widths are
 * stubbed from the form each item shows: the whole bar 200px, the buttons alone
 * 120; a peer item 300, or 100 once folded; the gap 10px.
 */

import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { IntegerType, StringType, StructType, none, variant } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { system } from "../theme/index.js";
import { formatters } from "../format/index.js";
import { Toolbar, type ToolbarItem } from "../toolbar/index.js";
import { beginAutosave, keepAutosaveChoice } from "./autosave-choice.js";
import { HistoryBar } from "./HistoryBar.js";
import { historyToolbarItem } from "./history-item.js";
import { editingMessages, type EditingWords } from "./messages.js";
import { EditSession } from "./session.js";

afterEach(cleanup);

// jsdom lacks ResizeObserver; the toolbar observes its row and items through it.
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }

/** The stubbed layout: the toolbar row's box. */
const row = { px: 0 };

function widthOf(el: Element): number {
    if (el.hasAttribute("data-toolbar")) return row.px;
    switch (el.getAttribute("data-toolbar-item")) {
        case "history": return el.querySelector('[data-history-form="buttons"]') !== null ? 120 : 200;
        case "peer": return el.querySelector('[data-peer="short"]') !== null ? 100 : 300;
        default: return 0;
    }
}

const originalRect = Element.prototype.getBoundingClientRect;
const originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
beforeAll(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
    Element.prototype.getBoundingClientRect = function (this: Element) {
        const width = widthOf(this);
        return { x: 0, y: 0, left: 0, top: 0, width, height: 30, right: width, bottom: 30, toJSON() { return {}; } } as DOMRect;
    };
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
        const style = computed(el, pseudo);
        if (!el.hasAttribute("data-toolbar")) return style;
        return new Proxy(style, { get: (target, prop) => (prop === "columnGap" ? "10px" : Reflect.get(target, prop)) });
    });
});
afterAll(() => {
    Element.prototype.getBoundingClientRect = originalRect;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
    vi.restoreAllMocks();
});

const Run = StructType({ id: StringType, end: IntegerType });
const Draft = Editing.Types.Draft(Run);
const WORDS: EditingWords = { ...formatters("en-US"), m: editingMessages };
const noop = () => {};

function editSession(): EditSession<string> {
    const session = new EditSession<string>({
        sourceId: "runs", entryType: Run, draftType: Draft, idField: "id",
        apply: () => variant("applied", { revision: none }), patch: undefined, refresh: undefined,
    });
    session.observeBase(variant("snapshot", [{ id: "a", end: 1n }]));
    return session;
}

/** A collection's own item, which folds before the history does. */
const PEER: ToolbarItem = { key: "peer", forms: [<span data-peer="long" />, <span data-peer="short" />], rank: 5 };

function mount(px: number) {
    row.px = px;
    const history = historyToolbarItem({ session: editSession(), words: WORDS, editing: false, onAction: noop, onIssue: noop });
    return render(<ChakraProvider value={system}><Toolbar items={[PEER, history]} /></ChakraProvider>);
}

function formOf(container: HTMLElement): string | null {
    return container.querySelector("[data-history-form]")!.getAttribute("data-history-form");
}

test("the history item sits at the row's end, and folds to the buttons alone only after every other item has", () => {
    // The whole row: 300 + 200 + 10.
    const whole = mount(510);
    expect(whole.container.querySelector('[data-toolbar-item="history"]')!.hasAttribute("data-toolbar-end")).toBe(true);
    expect(formOf(whole.container)).toBe("full");
    expect(whole.container.querySelector('[data-slot="historyIssues"]')).not.toBeNull();
    cleanup();
    // A pixel less: the peer folds, the bar keeps its status line and its issues.
    const peerFolded = mount(509);
    expect(peerFolded.container.querySelector('[data-peer="short"]')).not.toBeNull();
    expect(formOf(peerFolded.container)).toBe("full");
    cleanup();
    // Past that (100 + 200 + 10 = 310): the buttons alone.
    const folded = mount(309);
    expect(formOf(folded.container)).toBe("buttons");
    expect(folded.container.querySelector('[data-slot="historyIssues"]')).toBeNull();
    for (const name of ["Undo", "Redo", "Discard", "Save"]) {
        expect(folded.container.querySelector(`button[aria-label="${name}"]`)).not.toBeNull();
    }
});

test("the item is measured again when its status line or its issues change", () => {
    const session = editSession();
    const version = () => historyToolbarItem({ session, words: WORDS, editing: false, onAction: noop, onIssue: noop }).version;
    const idle = version();
    session.status = "applying";
    const applying = version();
    expect(applying).not.toBe(idle);
});

test("the session's error is its banners' (#1184): the item draws no line of it in the toolbar, and its width does not move with it", () => {
    row.px = 510;
    const session = editSession();
    session.error = "Refused by the host";
    const item = () => historyToolbarItem({ session, words: WORDS, editing: false, onAction: noop, onIssue: noop });
    const { container } = render(<ChakraProvider value={system}><Toolbar items={[item()]} /></ChakraProvider>);
    expect([container.querySelector('[role="alert"]'), container.textContent!.includes("Refused by the host")]).toEqual([null, false]);
    // Another error measures nothing again.
    const before = item().version;
    session.error = "Another refusal";
    expect(item().version).toBe(before);
});

test("an entry beside the issues that holds no Save is counted as a warning, its words saying so, and a press goes to it (#1585)", () => {
    row.px = 510;
    const session = editSession();
    const gone: string[] = [];
    const warnings = [{ text: "J-1001 · Sheets: at least 0", go: () => { gone.push("J-1001"); } }];
    const item = historyToolbarItem({ session, words: WORDS, editing: false, onAction: noop, onIssue: noop, warnings });
    const { container } = render(<ChakraProvider value={system}><Toolbar items={[item]} /></ChakraProvider>);
    const issues = container.querySelector<HTMLElement>('[data-slot="historyIssues"]')!;
    expect([issues.hasAttribute("data-empty"), issues.hasAttribute("data-warnings")]).toEqual([false, true]);
    const button = issues.querySelector<HTMLButtonElement>("button")!;
    expect([button.getAttribute("aria-label"), button.disabled]).toEqual(["1 warning", false]);
    fireEvent.click(button);
    expect(gone).toEqual(["J-1001"]);
    // Its width moves with the warnings: with none, it is measured again.
    expect(historyToolbarItem({ session, words: WORDS, editing: false, onAction: noop, onIssue: noop }).version).not.toBe(item.version);
});

test("a session with nowhere to save has no Save in any form of the item: Undo, Redo and Discard alone (east-workspace#1899)", () => {
    row.px = 510;
    const names = (within: HTMLElement) => [...within.querySelectorAll<HTMLButtonElement>("button")].map((button) => button.getAttribute("aria-label"));
    const item = historyToolbarItem({ session: editSession(), words: WORDS, editing: false, onAction: noop, onIssue: noop, saves: false });
    const full = render(<ChakraProvider value={system}><Toolbar items={[item]} /></ChakraProvider>);
    expect(formOf(full.container)).toBe("full");
    expect(names(full.container)).toEqual(["0 issues", "Undo", "Redo", "Discard"]);
    cleanup();
    // The buttons alone, and a phone's second row, have none either — nor the chevron that would stand beside it.
    const buttons = render(<ChakraProvider value={system}><HistoryBar session={editSession()} words={WORDS} editing={false} onAction={noop} onIssue={noop} saves={false} buttonsOnly /></ChakraProvider>);
    expect(names(buttons.container)).toEqual(["Undo", "Redo", "Discard"]);
    cleanup();
    const phone = render(<ChakraProvider value={system}><HistoryBar session={editSession()} words={WORDS} editing={false} onAction={noop} onIssue={noop} saves={false} phone /></ChakraProvider>);
    expect(names(phone.container)).toEqual(["Undo", "Redo", "Discard"]);
    expect(phone.container.querySelector("[data-history-save], [data-history-autosave]")).toBeNull();
    cleanup();
    // Given its Save, as every other session is, the last button is Save.
    const saving = render(<ChakraProvider value={system}><HistoryBar session={editSession()} words={WORDS} editing={false} onAction={noop} onIssue={noop} buttonsOnly /></ChakraProvider>);
    expect(names(saving.container)).toEqual(["Undo", "Redo", "Discard", "Save"]);
    cleanup();
    // Even if an autosave choice is attached to the session, `saves: false` never binds autosave or shows the phone More button.
    const kept = editSession();
    keepAutosaveChoice(kept, "editing.autosave:test:reader");
    beginAutosave(kept, true);
    const readerPhone = render(<ChakraProvider value={system}><HistoryBar session={kept} words={WORDS} editing={false} onAction={noop} onIssue={noop} saves={false} phone /></ChakraProvider>);
    expect(names(readerPhone.container)).toEqual(["Undo", "Redo", "Discard"]);
    expect(readerPhone.container.querySelector("[data-history-more], [data-history-save], [data-history-autosave]")).toBeNull();
    // Toggling `saves` changes the toolbar item version so the toolbar re-measures.
    expect(historyToolbarItem({ session: kept, words: WORDS, editing: false, onAction: noop, onIssue: noop, saves: false }).version)
        .not.toBe(historyToolbarItem({ session: kept, words: WORDS, editing: false, onAction: noop, onIssue: noop, saves: true }).version);
});
