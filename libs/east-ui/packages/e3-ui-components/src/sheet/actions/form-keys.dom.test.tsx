/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * What Enter does in a form of the Sheet (`form-keys.ts`, K5, F9): a bare
 * Enter in a field takes the form, heard before the field and going no
 * further; an Enter the field keeps — a text area's, an open list's, a tag's,
 * a checklist's, a button's — is left where it lands, as is one with a
 * modifier or an input method's. A form that is not `live` has the keyboard
 * leave the field first, so the field tells what was typed before the take.
 */

import { type ReactNode } from "react";
import { afterEach, describe, expect, test } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { formTakesEnter, listOpen, takeOnEnter, type FormKeyPress } from "./form-keys.js";

afterEach(() => { cleanup(); document.body.innerHTML = ""; });

/** An element of a page, by the markup it is found in: the one marked `data-at`. */
function at(html: string): Element {
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    return host.querySelector("[data-at]")!;
}

/** A bare Enter on an element, with whatever else is said of it. */
const enter = (target: EventTarget | null, more: Partial<FormKeyPress> = {}): FormKeyPress => ({
    key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, keyCode: 13, target, ...more,
});

describe("an Enter the form takes (formTakesEnter)", () => {
    test("pressed in a text box, a number's box, a date's segment, a checkbox or a choice's radio, it is the form's", () => {
        expect(formTakesEnter(enter(at('<input data-at type="text">')))).toBe(true);
        expect(formTakesEnter(enter(at('<input data-at inputmode="decimal">')))).toBe(true);
        expect(formTakesEnter(enter(at('<div data-at role="spinbutton" tabindex="0"></div>')))).toBe(true);
        expect(formTakesEnter(enter(at('<input data-at type="checkbox">')))).toBe(true);
        expect(formTakesEnter(enter(at('<button data-at type="button" role="radio"></button>')))).toBe(true);
        expect(formTakesEnter(enter(at('<input data-at type="radio">')))).toBe(true);
    });

    test("any other key is not", () => {
        const box = at('<input data-at type="text">');
        for (const key of ["Escape", "Tab", " ", "a", "ArrowDown"]) expect(formTakesEnter(enter(box, { key }))).toBe(false);
    });

    test("one pressed with a modifier is not the form's", () => {
        const box = at('<input data-at type="text">');
        expect(formTakesEnter(enter(box, { shiftKey: true }))).toBe(false);
        expect(formTakesEnter(enter(box, { metaKey: true }))).toBe(false);
        expect(formTakesEnter(enter(box, { ctrlKey: true }))).toBe(false);
        expect(formTakesEnter(enter(box, { altKey: true }))).toBe(false);
    });

    test("one an input method takes is nobody's: composing, or the key that ends its composition (229)", () => {
        const box = at('<input data-at type="text">');
        expect(formTakesEnter(enter(box, { isComposing: true }))).toBe(false);
        expect(formTakesEnter(enter(box, { keyCode: 229 }))).toBe(false);
        // React's event holds the DOM one.
        expect(formTakesEnter(enter(box, { nativeEvent: { isComposing: true, keyCode: 13 } }))).toBe(false);
        expect(formTakesEnter(enter(box, { nativeEvent: { isComposing: false, keyCode: 229 } }))).toBe(false);
        expect(formTakesEnter(enter(box, { nativeEvent: { isComposing: false, keyCode: 13 } }))).toBe(true);
    });

    test("a text area keeps its line breaks", () => {
        expect(formTakesEnter(enter(at("<textarea data-at></textarea>")))).toBe(false);
    });

    test("a control whose list is open keeps its pick — itself, or what it is drawn in; closed, the Enter is the form's", () => {
        expect(formTakesEnter(enter(at('<input data-at role="combobox" aria-expanded="true">')))).toBe(false);
        expect(formTakesEnter(enter(at('<div aria-expanded="true"><input data-at></div>')))).toBe(false);
        expect(formTakesEnter(enter(at('<input data-at role="combobox" aria-expanded="false">')))).toBe(true);
    });

    test("a tag's box keeps the tag typed, and a checklist's the item", () => {
        expect(formTakesEnter(enter(at('<div data-scope="tags-input"><input data-at></div>')))).toBe(false);
        expect(formTakesEnter(enter(at('<div data-field="steps" data-editor="checklist"><input data-at></div>')))).toBe(false);
        // Any other field's box, drawn the same way.
        expect(formTakesEnter(enter(at('<div data-field="note" data-editor="text"><input data-at></div>')))).toBe(true);
    });

    test("a button's Enter is its press: Set, Clear, a select's trigger", () => {
        expect(formTakesEnter(enter(at('<button data-at type="button">Set</button>')))).toBe(false);
        expect(formTakesEnter(enter(at('<button data-at type="button" role="combobox" aria-expanded="false"></button>')))).toBe(false);
    });

    test("while a list is open anywhere on the page — a select's, a combobox's, a date's calendar — Enter is the list's", () => {
        for (const scope of ["select", "combobox", "date-picker"]) {
            const box = at('<input data-at type="text">');
            expect(formTakesEnter(enter(box))).toBe(true);
            const list = document.createElement("div");
            list.setAttribute("data-scope", scope);
            list.setAttribute("data-part", "content");
            list.setAttribute("data-state", "open");
            document.body.append(list);
            expect(listOpen()).toBe(true);
            expect(formTakesEnter(enter(box))).toBe(false);
            // Closed, and still drawn while it leaves: the form's again.
            list.setAttribute("data-state", "closed");
            expect(listOpen()).toBe(false);
            expect(formTakesEnter(enter(box))).toBe(true);
            document.body.innerHTML = "";
        }
    });

    test("a list's trigger or its input alone is no open list, nor is another part of one", () => {
        const box = at('<input data-at type="text">');
        document.body.insertAdjacentHTML("beforeend", '<div data-scope="select" data-part="trigger" data-state="open"></div><div data-scope="menu" data-part="content" data-state="open"></div>');
        expect(listOpen()).toBe(false);
        expect(formTakesEnter(enter(box))).toBe(true);
    });

    test("pressed on nothing of the page, it is not the form's", () => {
        expect(formTakesEnter(enter(null))).toBe(false);
        expect(formTakesEnter(enter(document))).toBe(false);
    });

    test("no page, no open list", () => {
        expect(listOpen(undefined)).toBe(false);
    });
});

/** What happened, in order. */
type Log = string[];

/** A form's body around its fields, as a popover's is: Enter heard before them, and whatever hears it after. */
function Form({ log, leaveTo, children }: { log: Log; leaveTo?: boolean; children: ReactNode }) {
    return (
        <div data-grid="" onKeyDown={() => log.push("the grid heard it")}>
            <div data-body="" onKeyDownCapture={(event) => {
                const took = takeOnEnter(event, () => log.push("taken"), leaveTo === true ? () => document.querySelector<HTMLElement>("[data-apply]") : undefined);
                log.push(took ? "took the key" : "left the key");
            }}>
                {children}
            </div>
            <button type="button" data-apply="">Apply</button>
        </div>
    );
}

/** The microtasks queued so far, run. */
const settle = async (): Promise<void> => { await act(async () => { await Promise.resolve(); }); };

describe("a form's Enter, heard before its fields (takeOnEnter)", () => {
    test("in a field it takes the form: the key goes no further, and the form is taken once the key is done with", async () => {
        const log: Log = [];
        const { container } = render(<Form log={log}><input aria-label="Min days" onKeyDown={() => log.push("the field heard it")} /></Form>);
        const box = container.querySelector("input")!;
        box.focus();
        const went = fireEvent.keyDown(box, { key: "Enter" });
        // Prevented, and neither the field nor the grid around the form heard it; nothing taken yet.
        expect(went).toBe(false);
        expect(log).toEqual(["took the key"]);
        await settle();
        expect(log).toEqual(["took the key", "taken"]);
        // A `live` form: the keyboard stays where it was.
        expect(document.activeElement).toBe(box);
    });

    test("an Enter the field keeps is left as it came: the field hears it, and whatever is around the form", async () => {
        const log: Log = [];
        const { container } = render(<Form log={log}><textarea aria-label="Note" onKeyDown={() => log.push("the field heard it")} /></Form>);
        const went = fireEvent.keyDown(container.querySelector("textarea")!, { key: "Enter" });
        expect(went).toBe(true);
        await settle();
        expect(log).toEqual(["left the key", "the field heard it", "the grid heard it"]);
    });

    test("any other key is left as it came", async () => {
        const log: Log = [];
        const { container } = render(<Form log={log}><input aria-label="Min days" onKeyDown={() => log.push("the field heard it")} /></Form>);
        expect(fireEvent.keyDown(container.querySelector("input")!, { key: "Escape" })).toBe(true);
        await settle();
        expect(log).toEqual(["left the key", "the field heard it", "the grid heard it"]);
    });

    test("a form that is not live: the keyboard leaves the field for the form's button, the field tells what was typed, and then the form is taken", async () => {
        const log: Log = [];
        // A field as `FieldForm` draws one: what is typed is told once the keyboard leaves it, a microtask on.
        const { container } = render(
            <Form log={log} leaveTo>
                <input aria-label="Min days" onBlur={() => { log.push("the keyboard left the field"); queueMicrotask(() => log.push("the field told its edit")); }} />
            </Form>,
        );
        const box = container.querySelector("input")!;
        box.focus();
        fireEvent.keyDown(box, { key: "Enter" });
        expect(log).toEqual(["the keyboard left the field", "took the key"]);
        expect(document.activeElement).toBe(container.querySelector("[data-apply]"));
        await settle();
        expect(log).toEqual(["the keyboard left the field", "took the key", "the field told its edit", "taken"]);
    });

    test("with nothing to take the keyboard, the form is taken all the same", async () => {
        const log: Log = [];
        const { container } = render(
            <div onKeyDownCapture={(event) => { takeOnEnter(event, () => log.push("taken"), () => null); }}>
                <input aria-label="Min days" />
            </div>,
        );
        const box = container.querySelector("input")!;
        box.focus();
        fireEvent.keyDown(box, { key: "Enter" });
        await settle();
        expect(log).toEqual(["taken"]);
        expect(document.activeElement).toBe(box);
    });
});
