/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 */

/**
 * The field a host names takes the keyboard and is kept in view while its form
 * changes width — a pane sliding open — until the keyboard leaves it or the
 * person scrolls. Once they have scrolled, where the pane and the page stand is
 * theirs: a width that changes after it moves neither. Kept past it, the form
 * took the pane back to its start and the page back to where it stood as the
 * field took the keyboard (a Record's Details scrolled under their pinned head,
 * whose spec failed whenever the form's width changed as it scrolled them,
 * 21 Dec 2026).
 *
 * jsdom lays nothing out, so the form's width is the test's to say, and the
 * observer of it the test's to fire.
 */

import { afterEach, beforeEach, expect, test } from "vitest";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { I18nProvider } from "@react-aria/i18n";
import { IntegerType, StringType, StructType, type ValueTypeOf } from "@elaraai/east";
import { Fields } from "@elaraai/east-ui";
import { system } from "../../theme/index.js";
import { FieldForm } from "./index.js";

/** Every observer of a size, the form's among them: each with what it watches and whether it still does. */
const observers: Watcher[] = [];

/** An observer of a size that the test fires: jsdom has none. */
class Watcher {
    readonly watched: Element[] = [];
    watching = true;
    constructor(readonly told: () => void) { observers.push(this); }
    observe(el: Element) { this.watched.push(el); }
    unobserve() {}
    disconnect() { this.watching = false; }
}

(globalThis as { ResizeObserver?: unknown }).ResizeObserver = Watcher;
(globalThis as { matchMedia?: unknown }).matchMedia ??= (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
});

/** Each field brought into view, in order: jsdom has no `scrollIntoView` of its own. */
let brought: string[] = [];
const prototype = HTMLElement.prototype as { scrollIntoView?: (this: HTMLElement) => void };
const was = prototype.scrollIntoView;

beforeEach(() => {
    observers.length = 0;
    brought = [];
    prototype.scrollIntoView = function (this: HTMLElement) { brought.push(this.getAttribute("data-field") ?? "?"); };
});
afterEach(() => {
    cleanup();
    if (was === undefined) delete prototype.scrollIntoView;
    else prototype.scrollIntoView = was;
});

// A job: its task, the field its host names, and its crew.
const Job = StructType({ task: StringType, crew: IntegerType });
const SPECS = Fields.specs(Job, {});
const JOB: ValueTypeOf<typeof Job> = { task: "Weld", crew: 2n };

/**
 * The form in a pane's body in a page, its task named to take the keyboard; and the form's width, said by the test.
 *
 * @returns The page, the pane's body, the task's box, a button elsewhere, and what sets the form's width and tells its observer
 */
function form() {
    const { container } = render(<ChakraProvider value={system}><I18nProvider locale="en-US">
        <div data-page="">
            <div data-dock-body="">
                <FieldForm specs={SPECS} value={JOB} focus="task" onChange={() => undefined} />
            </div>
            <button type="button">elsewhere</button>
        </div>
    </I18nProvider></ChakraProvider>);
    const page = container.querySelector<HTMLElement>("[data-page]")!;
    const pane = container.querySelector<HTMLElement>("[data-dock-body]")!;
    const root = container.querySelector<HTMLElement>("[data-field-form]")!;
    const box = within(container.querySelector<HTMLElement>('[data-field="task"]')!).getByRole<HTMLInputElement>("textbox");
    const elsewhere = within(container).getByRole("button", { name: "elsewhere" });
    let width = 0;
    root.getBoundingClientRect = () => ({ width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) });
    /** The form at a new width, its observer told — where it still watches. */
    const widen = (to: number) => {
        width = to;
        act(() => { for (const observer of observers) if (observer.watching && observer.watched.includes(root)) observer.told(); });
    };
    /** Whether anything still watches the form's width. */
    const kept = () => observers.some((observer) => observer.watching && observer.watched.includes(root));
    return { page, pane, box, elsewhere, widen, kept };
}

test("the field named takes the keyboard and comes into view; each width its form takes brings it into view again, the pane from its start and the page from where it stood", () => {
    const f = form();
    expect([document.activeElement === f.box, brought, f.kept()]).toEqual([true, ["task"], true]);
    // The pane slides open: two widths. Something moved the pane and the page between them — not the person.
    f.widen(240);
    f.pane.scrollTop = 80;
    f.page.scrollTop = 30;
    f.widen(320);
    expect([brought, f.pane.scrollTop, f.page.scrollTop, f.kept()]).toEqual([["task", "task", "task"], 0, 0, true]);
    // The same width told again brings nothing.
    f.widen(320.2);
    expect(brought).toEqual(["task", "task", "task"]);
});

test.each([
    ["a wheel turned", (f: ReturnType<typeof form>) => fireEvent.wheel(f.pane, { deltaY: 40 })],
    ["a finger moved", (f: ReturnType<typeof form>) => fireEvent.touchMove(f.pane)],
    ["a press, as a scrollbar's", (f: ReturnType<typeof form>) => fireEvent.pointerDown(f.pane)],
    ["Page Down in the box", (f: ReturnType<typeof form>) => fireEvent.keyDown(f.box, { key: "PageDown" })],
    ["Page Up in the box", (f: ReturnType<typeof form>) => fireEvent.keyDown(f.box, { key: "PageUp" })],
])("once the person scrolls — %s — a width that changes after it moves neither the pane nor the page, the keyboard still in the box", (_how, scroll) => {
    const f = form();
    scroll(f);
    f.pane.scrollTop = 107;
    f.page.scrollTop = 240;
    f.widen(320);
    expect([document.activeElement === f.box, brought, f.pane.scrollTop, f.page.scrollTop, f.kept()]).toEqual([true, ["task"], 107, 240, false]);
});

test("a key that types in the box is no scroll: the field is still kept in view", () => {
    const f = form();
    for (const key of ["a", "Enter", "ArrowDown", "Home", "End", " "]) fireEvent.keyDown(f.box, { key });
    f.pane.scrollTop = 80;
    f.widen(320);
    expect([brought, f.pane.scrollTop, f.kept()]).toEqual([["task", "task"], 0, true]);
});

test("the keyboard gone elsewhere, the field is kept in view no longer", () => {
    const f = form();
    act(() => f.elsewhere.focus());
    f.pane.scrollTop = 80;
    f.widen(320);
    expect([brought, f.pane.scrollTop, f.kept()]).toEqual([["task"], 80, false]);
});
