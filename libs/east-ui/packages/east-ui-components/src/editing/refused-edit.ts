/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An edit refused where it was tried (east-workspace#2079): what a person typed
 * into, dragged or deleted takes no edit, so it says why beside itself, as a
 * drop a cell refuses says why beside the ghost. Every builder says it here.
 *
 * - **The item** marks itself `data-edit-refused`: the danger edge and the
 *   danger wash (`theme/refused-mark.ts`' `refusedEdit`, which each builder's
 *   recipe gives its items). It holds what it held.
 * - **The reason** stands 4px under the item, in the drag caption's own look
 *   (`[data-edit-refusal]`, `theme/global-css.ts`): over the page, since the
 *   grids and the canvases the items sit in cut off what leaves them; above the
 *   item where the window ends first, and never past the window's edges. It
 *   keeps to the item where the page moves it, as a banner drawn over the board
 *   does. A screen reader is told it.
 * - **It goes** after four seconds, and at once with the next press, Escape, a
 *   key that moves on (an arrow, Tab, Enter), a scroll, a resize, or the item
 *   itself. One stands at a time: the next takes the last one's place, and the
 *   same one again, a second letter typed into a cell, stays as it is and
 *   starts its four seconds over.
 *
 * {@link refuseEdit} says it of any gesture. A drag of an item that never moves
 * is refused by {@link useRefusedDrag}: the item is no draggable, so the drag
 * layer hears nothing of it. The press is held to what picks a draggable up
 * ({@link PICK_UP}), so a click stays a click and a scroll a scroll; and, as a
 * drag does, it selects none of the page's words and ends in no click. Space,
 * which picks a draggable up from the keyboard, says it too; Enter, which picks
 * one up as well, is left to the item, which every builder opens with it.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { StringType, equalFor } from "@elaraai/east";
import { inRetained } from "../dnd/retained.js";
import { PICK_UP } from "../dnd/sensor.js";
import { suppressClick } from "../dnd/suppress-click.js";

const stringEqual = equalFor(StringType);

/** How long a refusal stands, in ms. */
const STANDS_MS = 4000;
/** The gap between the item and the reason, in px. */
const GAP = 4;
/** What is kept clear at the window's edges, in px. */
const MARGIN = 8;
/** The keys that move on from an item, which its refusal goes with. */
const MOVES_ON: ReadonlySet<string> = new Set(["Escape", "Tab", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** The refusal that stands. */
interface Standing {
    readonly item: Element;
    readonly words: string;
    /** Its four seconds, over again. */
    readonly again: () => void;
    readonly clear: () => void;
}
let standing: Standing | undefined;

/** The part of an item the page shows: its box, within each ancestor that cuts off what leaves it. */
function shownRect(item: Element): { left: number; top: number; bottom: number } {
    const rect = item.getBoundingClientRect();
    let { left, top, bottom } = rect;
    const view = item.ownerDocument.defaultView!;
    for (let el = item.parentElement; el !== null; el = el.parentElement) {
        const { overflowX, overflowY } = view.getComputedStyle(el);
        if (overflowX === "visible" && overflowY === "visible") continue;
        const clip = el.getBoundingClientRect();
        if (overflowX !== "visible") left = Math.max(left, clip.left);
        if (overflowY !== "visible") {
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
        }
    }
    return { left, top, bottom };
}

/** Puts the reason under the item, or over it where the window ends first, inside the window. */
function place(label: HTMLElement, at: { left: number; top: number; bottom: number }): void {
    const view = label.ownerDocument.defaultView!;
    const { width, height } = label.getBoundingClientRect();
    const under = at.bottom + GAP;
    const top = under + height > view.innerHeight - MARGIN ? at.top - GAP - height : under;
    label.style.left = `${Math.max(MARGIN, Math.min(at.left, view.innerWidth - MARGIN - width))}px`;
    label.style.top = `${Math.max(MARGIN, top)}px`;
}

/** Takes the refusal that stands away, if one does. */
export function clearRefusedEdit(): void {
    standing?.clear();
}

/**
 * Says at an item that it takes no edit, and why (see the module docs).
 *
 * @param item - What the edit was tried on, as it is drawn; none, where it is off screen, says nothing
 * @param words - Why, in the builder's words
 */
export function refuseEdit(item: Element | null | undefined, words: string): void {
    if (item === null || item === undefined || !item.isConnected) return;
    if (standing !== undefined && Object.is(standing.item, item) && stringEqual(standing.words, words)) {
        standing.again();
        return;
    }
    clearRefusedEdit();
    const doc = item.ownerDocument;
    const view = doc.defaultView!;
    const label = doc.createElement("div");
    label.setAttribute("data-edit-refusal", "");
    label.setAttribute("role", "alert");
    label.textContent = words;
    doc.body.append(label);
    item.setAttribute("data-edit-refused", "");
    let at = shownRect(item);
    place(label, at);

    const events = new AbortController();
    const { signal } = events;
    let timer: ReturnType<typeof setTimeout>;
    let frame = 0;
    const clear = (): void => {
        events.abort();
        clearTimeout(timer);
        view.cancelAnimationFrame(frame);
        label.remove();
        item.removeAttribute("data-edit-refused");
        standing = undefined;
    };
    const again = (): void => {
        clearTimeout(timer);
        timer = setTimeout(clear, STANDS_MS);
    };
    timer = setTimeout(clear, STANDS_MS);
    // An item that leaves the screen, a row scrolled out of its window's, takes its reason with it; one the page moves
    // keeps it beside it.
    const watch = (): void => {
        if (!item.isConnected) {
            clear();
            return;
        }
        const now = shownRect(item);
        if (now.left !== at.left || now.top !== at.top || now.bottom !== at.bottom) {
            at = now;
            place(label, at);
        }
        frame = view.requestAnimationFrame(watch);
    };
    frame = view.requestAnimationFrame(watch);
    doc.addEventListener("pointerdown", clear, { capture: true, signal });
    doc.addEventListener("keydown", (event) => { if (MOVES_ON.has(event.key)) clear(); }, { capture: true, signal });
    doc.addEventListener("scroll", clear, { capture: true, passive: true, signal });
    view.addEventListener("resize", clear, { signal });
    standing = { item, words, again, clear };
}

/** What an item that never moves spreads onto its element, in a draggable's handle's place. */
export interface RefusedDragHandle {
    readonly onPointerDown: (event: ReactPointerEvent) => void;
    readonly onKeyDown: (event: ReactKeyboardEvent) => void;
}

/**
 * Refuses a drag of an item that never moves: a press that would have picked a
 * draggable up says why it did not (see the module docs).
 *
 * @param words - Why the item takes no drag; none, for one that does, or that no drag is made on
 * @param itemOf - The item, from the element pressed; the element the handle is spread onto when left out
 * @returns The handle to spread onto the item's element; `undefined` with no words
 */
export function useRefusedDrag(words: string | undefined, itemOf?: (pressed: Element) => Element | null): RefusedDragHandle | undefined {
    const onPointerDown = useCallback((event: ReactPointerEvent) => {
        if (words === undefined || event.button !== 0 || inRetained(event.target)) return;
        const pressed = event.currentTarget;
        const origin = event.target instanceof Element ? event.target : null;
        const doc = pressed.ownerDocument;
        const { pointerId, clientX, clientY } = event;
        const touch = event.pointerType === "touch";
        const events = new AbortController();
        const { signal } = events;
        let hold: ReturnType<typeof setTimeout> | undefined;
        let engaged = false;
        const unselect = (): void => { doc.getSelection()?.removeAllRanges(); };
        const engage = (): void => {
            engaged = true;
            unselect();
            doc.addEventListener("selectionchange", unselect, { signal });
            refuseEdit(itemOf === undefined ? pressed : itemOf(pressed), words);
        };
        const end = (): void => {
            clearTimeout(hold);
            events.abort();
        };
        if (touch) hold = setTimeout(engage, PICK_UP.delay);
        doc.addEventListener("pointermove", (move) => {
            if (move.pointerId !== pointerId || engaged) return;
            const moved = Math.hypot(move.clientX - clientX, move.clientY - clientY);
            if (touch && moved > PICK_UP.tolerance) end();
            else if (!touch && moved >= PICK_UP.distance) engage();
        }, { signal });
        doc.addEventListener("pointerup", (up) => {
            if (up.pointerId !== pointerId) return;
            end();
            if (engaged) suppressClick(doc, origin);
        }, { signal });
        doc.addEventListener("pointercancel", (cancel) => { if (cancel.pointerId === pointerId) end(); }, { signal });
    }, [words, itemOf]);
    const onKeyDown = useCallback((event: ReactKeyboardEvent) => {
        // The item's own key: one of a field or a button inside it is that part's.
        if (words === undefined || event.key !== " " || event.target !== event.currentTarget || inRetained(event.target)) return;
        event.preventDefault();
        refuseEdit(itemOf === undefined ? event.currentTarget : itemOf(event.currentTarget), words);
    }, [words, itemOf]);
    return useMemo(() => (words === undefined ? undefined : { onPointerDown, onKeyDown }), [words, onPointerDown, onKeyDown]);
}
