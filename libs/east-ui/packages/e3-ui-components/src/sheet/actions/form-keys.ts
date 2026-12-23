/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What Enter does in a form of the Sheet (K5, F9): pressed in a field, it
 * takes the form as the form's own button does — an action's form, a
 * calculator and a variant's struct form alike. The form's body hears the key
 * before its fields do, since a field may keep an Enter that reaches it (a
 * date's segment does: F1 of the hand retest).
 *
 * Some Enters are a field's own, and the form leaves them where they land: a
 * text area's line break, a pick from an open list, a tag typed into its box,
 * a checklist's item, a button's press. One an input method takes — the
 * Enter that confirms a conversion — is nobody's, and one pressed with a
 * modifier is not the form's.
 *
 * @packageDocumentation
 */

import type { KeyboardEvent } from "react";
import { composingKey, takeKey, type ComposedKeyPress } from "@elaraai/east-ui-components";

/** A list a field has open — a select's, a combobox's, a date's calendar — wherever on the page it is drawn. */
const OPEN_LIST = [
    '[data-scope="select"][data-part="content"][data-state="open"]',
    '[data-scope="combobox"][data-part="content"][data-state="open"]',
    '[data-scope="date-picker"][data-part="content"][data-state="open"]',
].join(", ");

/** Where an Enter is the field's own: on a control whose list is open, in a tag's box, in a checklist's. */
const KEEPS_ENTER = '[aria-expanded="true"], [data-scope="tags-input"], [data-editor="checklist"]';

/**
 * Whether a field has a list open — a select's, a combobox's, a date's calendar. A list is drawn outside its form, so
 * the page is asked: while one is open, Enter is its pick and Esc its close, never the form's.
 *
 * @param page - The page the form is on; this one by default
 * @returns Whether a list is open
 */
export function listOpen(page: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
    return page !== undefined && page.querySelector(OPEN_LIST) !== null;
}

/** A key press as the form reads it: a React keyboard event, or a DOM one. */
export interface FormKeyPress extends ComposedKeyPress {
    /** The key. */
    readonly key: string;
    /** Shift is held. */
    readonly shiftKey: boolean;
    /** ⌘ (Meta) is held. */
    readonly metaKey: boolean;
    /** Ctrl is held. */
    readonly ctrlKey: boolean;
    /** Alt (⌥) is held. */
    readonly altKey: boolean;
    /** What it was pressed on. */
    readonly target: EventTarget | null;
}

/**
 * Whether a key pressed in a form is an Enter the form takes: a bare Enter, no input method's, pressed on a field's
 * box, a date's segment, a checkbox or a choice's radio — never one the field keeps (see the module docs).
 *
 * @param event - The key press
 * @returns Whether the form takes it
 */
export function formTakesEnter(event: FormKeyPress): boolean {
    if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || composingKey(event)) return false;
    const at = event.target;
    if (!(at instanceof Element)) return false;
    // A text area keeps its line breaks; an open list, its pick; a tag's box and a checklist's, what was typed.
    if (at.tagName === "TEXTAREA" || at.closest(KEEPS_ENTER) !== null) return false;
    // A button's Enter is its press — Set, Clear, a select's trigger — but a choice's radio, which Enter presses nothing on.
    if (at.tagName === "BUTTON" && at.getAttribute("role") !== "radio") return false;
    return !listOpen(at.ownerDocument);
}

/**
 * A form's Enter, as its body hears it before its fields do (`onKeyDownCapture`): an Enter the form takes
 * ({@link formTakesEnter}) goes no further — not to the field, not to the grid around the form — and the form is
 * taken once the key is done with.
 *
 * A `live` form's fields tell each edit as it is typed, so its values stand as typed when Enter comes. Any other
 * form's fields tell what is typed only as the keyboard leaves them: such a form names what takes the keyboard
 * (`leaveTo`, its own button), so the field under it tells its edit, and the form is taken after that.
 *
 * @param event - The key press
 * @param take - Takes the form with its values as they stand — read where each edit is written, since the form has not drawn again
 * @param leaveTo - What takes the keyboard first, in a form that is not `live`; none where it has nothing to take it
 * @returns Whether the form took the key
 */
export function takeOnEnter(event: KeyboardEvent<HTMLElement>, take: () => void, leaveTo?: () => HTMLElement | null | undefined): boolean {
    if (!formTakesEnter(event)) return false;
    takeKey(event);
    leaveTo?.()?.focus({ preventScroll: true });
    queueMicrotask(take);
    return true;
}
