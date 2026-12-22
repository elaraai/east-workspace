/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The canvas's moves in flight (#825) — ONE small store per canvas, outside
 * React, that the rows, the elements, the ghost and the live region read:
 *
 * - a pointer drag of an element, from its press ({@link PlanGrab}) — the
 *   element, what it moves (the whole element or one end) and where it was
 *   grabbed — and where it would land now ({@link PlanProposal}), with the
 *   units it moved by, which an event kind's element moves its event's own
 *   times by (#1196). The drag layer carries the drag; the rows read the grab
 *   to say where it lands.
 * - a keyboard carry ({@link PlanCarry}): Space on an element picks it up, and
 *   the canvas moves it by keys until it drops or cancels.
 *
 * A proposal moves on every pointer step, so it never passes through React
 * state: the ghost and the landing band read it here, and only they render.
 *
 * @packageDocumentation
 */

import { createContext, useContext } from "react";
import { StringType, equalFor } from "@elaraai/east";
import type { RowOrigin } from "../../shared/lock.js";
import type { CarrySteps, MoveMode, Span } from "../../shared/time/drag.js";
import { equalInstants, type PlanInstantValue } from "../instant.js";
import type { PlanRowValue } from "../model.js";
import type { RowKey } from "../plan-state.js";
import type { PlanRowMove } from "../rows/SpanRow.js";
import type { PlanScale } from "../scale.js";
import type { PlanWords } from "../words.js";
import type { PlanTyping } from "./typing.js";

/** An element's extent: a run's or a chip's two ends; a tile's or a mark's instant, twice. Moved by the time parts' arithmetic (`shared/time/drag.ts`, #1148). */
export type PlanSpan = Span<PlanInstantValue>;

/** What a gesture moves: the whole element, or one of its ends. */
export type PlanMoveMode = MoveMode;

/** What an element is, for its look in the ghost. */
export type PlanMovableKind = "run" | "chip" | "tile" | "mark";

/** An element that moves — what the canvas knows of it when it is picked up. */
export interface PlanMovable {
    /** Its row's key. */
    readonly rowKey: RowKey;
    /** Its key — its item's id in the collection its series reads (#1436). */
    readonly key: string;
    /** Its name, for the ghost and the announcements. */
    readonly label: string;
    /** What it is. */
    readonly kind: PlanMovableKind;
    /** Its extent — a point element's instant twice. */
    readonly span: PlanSpan;
    /** Its row's item type, as the IR prints it — the rows it may move to share it. */
    readonly items: string;
    /** Whether it has two ends to resize. */
    readonly resize: boolean;
    /** The lane its tile sits in (#1541, U1), where its row has lanes and it is in one. */
    readonly lane?: string | undefined;
}

/** A pointer drag of an element, from its press. */
export interface PlanGrab {
    /** The element. */
    readonly movable: PlanMovable;
    /** What the drag moves — the element, or one end. */
    readonly mode: PlanMoveMode;
    /** Where it was pressed, as a window fraction. */
    readonly grabFrac: number;
    /** The element's node, as it was pressed: where Connect's draft line starts (#1541, U10). */
    readonly node?: Element | undefined;
}

/** Connect's draft in flight (#1541, U10): where the line from the pressed element ends now. */
export interface PlanConnectDraft {
    /** The pointer, in client px. */
    readonly x: number;
    readonly y: number;
    /** The element of the event the link may end at, under the pointer: the line snaps to it. `undefined` over none, and over one the link is refused at. */
    readonly onto: Element | undefined;
}

/** Where a gesture would land now — the row, and the extent there. */
export interface PlanProposal {
    readonly rowKey: RowKey;
    readonly span: PlanSpan;
    /**
     * The units it moved by since it was picked up — the buckets the pointer
     * crossed, or the keyboard's steps — in Shift's finer unit when `fine`
     * (#1196): what an event kind's element moves its event's own times by,
     * and the other events selected with it.
     */
    readonly units?: number | undefined;
    /** Whether `units` are Shift's finer ones. */
    readonly fine?: boolean | undefined;
    /** A keyboard carry's steps since it was picked up — the whole element's and each end's — its extent counted from them. */
    readonly steps?: CarrySteps | undefined;
    /**
     * The lane of the row it would sit in (#1541, U1): the one a pointer is over, where the row has lanes. A keyboard
     * carry names none, and the element keeps its own.
     */
    readonly lane?: string | undefined;
}

/** A keyboard carry — the element, and where it would land now. */
export interface PlanCarry {
    readonly movable: PlanMovable;
    readonly to: PlanProposal;
    /** Whether the canvas's `canDrop` refuses it there. */
    readonly refused: boolean;
}

/** Words for the live region, numbered so the same words said twice are said again. */
export interface PlanSaid {
    readonly text: string;
    readonly seq: number;
}

const stringEqual = equalFor(StringType);

/**
 * Whether two lanes a gesture names are one, as East compares them: none and none, or the same lane.
 *
 * @param a - A lane, or none
 * @param b - Another, or none
 * @returns Whether they are one
 */
export function sameLane(a: string | undefined, b: string | undefined): boolean {
    return a === undefined ? b === undefined : b !== undefined && stringEqual(a, b);
}

/** Two proposals alike — the same row, extents East calls equal, the same units and the same lane. */
function sameProposal(a: PlanProposal | null, b: PlanProposal): boolean {
    return a !== null && a.rowKey === b.rowKey && equalInstants(a.span.start, b.span.start) && equalInstants(a.span.end, b.span.end)
        && a.units === b.units && a.fine === b.fine && sameLane(a.lane, b.lane);
}

/**
 * The canvas's moves in flight — see the module docs.
 */
export class PlanEditStore {
    /** The element a pointer press picked, while its drag may be in flight. */
    grab: PlanGrab | null = null;
    /** Whether Shift is held during a pointer drag — the finer unit. */
    shift = false;
    /** Where the pointer drag would land now. */
    proposal: PlanProposal | null = null;
    /** The keyboard carry, while one lasts. */
    carry: PlanCarry | null = null;
    /** The live region's last words. */
    said: PlanSaid | null = null;
    /** Connect's draft, while its drag rests on a row (#1541, U10). */
    connectDraft: PlanConnectDraft | null = null;
    /**
     * The lane a card dragged from a library rests in (#1541, U1), by the row the pointer is over: on a row with lanes,
     * the one the pointer is over; `undefined` on a row with none, and for a drag the keyboard carries. Read as the drop
     * on that row alone is judged and made — any other row's asks none — and let go as the drag ends (the canvas), so
     * the next drag begins with none. Never drawn from: nothing listens for it.
     */
    cardLane: { readonly row: RowKey; readonly lane: string | undefined } | null = null;
    /** Each element's movable, by its node — how a key finds what Space picks up. */
    private readonly nodes = new WeakMap<Element, PlanMovable>();
    /** The element to focus once the canvas has drawn a keyboard drop. */
    private focusAfter: { rowKey: RowKey; key: string } | null = null;
    private readonly listeners = new Set<() => void>();
    /** Who draws Connect's draft: told on every step of the pointer, which no other listener hears. */
    private readonly draftListeners = new Set<() => void>();
    private release: (() => void) | undefined;

    /** Listen to every change. */
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    private emit(): void {
        for (const l of [...this.listeners]) l();
    }
    /** Listen to Connect's draft alone: it moves with every step of the pointer. */
    readonly subscribeDraft = (listener: () => void): (() => void) => {
        this.draftListeners.add(listener);
        return () => { this.draftListeners.delete(listener); };
    };
    /**
     * Where Connect's draft line ends now (#1541, U10), or `null` once its drag is over. Heard only while a press
     * is down.
     *
     * @param draft - The pointer, and the element the line snaps to
     */
    drawTo(draft: PlanConnectDraft | null): void {
        if (draft === null && this.connectDraft === null) return;
        // A line is drawn only while the press that started it is down: the drop's own last look at where it lands
        // comes after the press has ended, and draws none.
        if (draft !== null && this.release === undefined) return;
        this.connectDraft = draft;
        for (const l of [...this.draftListeners]) l();
    }

    /**
     * A pointer pressed an element — arm its drag. Shift is followed from here
     * until the press ends.
     *
     * @param grab - The element, what it moves and where it was pressed
     * @param doc - The document the press is in
     */
    arm(grab: PlanGrab, doc: Document): void {
        this.release?.();
        this.grab = grab;
        this.proposal = null;
        this.shift = false;
        const follow = (e: KeyboardEvent | PointerEvent) => { this.shift = e.shiftKey; };
        // The press over, Connect's draft line goes with it, landed or not.
        const end = () => { this.release?.(); this.drawTo(null); };
        doc.addEventListener("keydown", follow, true);
        doc.addEventListener("keyup", follow, true);
        doc.addEventListener("pointermove", follow, true);
        this.release = () => {
            doc.removeEventListener("keydown", follow, true);
            doc.removeEventListener("keyup", follow, true);
            doc.removeEventListener("pointermove", follow, true);
            doc.removeEventListener("pointerup", end, true);
            doc.removeEventListener("pointercancel", end, true);
            this.release = undefined;
        };
        doc.addEventListener("pointerup", end, true);
        doc.addEventListener("pointercancel", end, true);
    }

    /** The drag ended — its grab and proposal go. */
    disarm(): void {
        this.release?.();
        this.drawTo(null);
        if (this.grab === null && this.proposal === null) return;
        this.grab = null;
        this.proposal = null;
        this.emit();
    }

    /**
     * Where the pointer drag would land now — told only when it moved.
     *
     * @param p - The row and the extent
     */
    propose(p: PlanProposal): void {
        if (sameProposal(this.proposal, p)) return;
        this.proposal = p;
        this.emit();
    }

    /**
     * Start, move or end the keyboard carry.
     *
     * @param carry - The carry, or `null` when it ends
     */
    setCarry(carry: PlanCarry | null): void {
        this.carry = carry;
        this.emit();
    }

    /**
     * The carry, when it lands on this row — the row draws its landing band.
     *
     * @param rowKey - The row
     * @returns The carry, or `null`
     */
    carryOn(rowKey: RowKey): PlanCarry | null {
        return this.carry !== null && this.carry.to.rowKey === rowKey ? this.carry : null;
    }

    /**
     * Whether the keyboard carries this element now.
     *
     * @param rowKey - Its row
     * @param key - Its key
     * @returns Whether it is carried
     */
    carries(rowKey: RowKey, key: string): boolean {
        return this.carry !== null && this.carry.movable.rowKey === rowKey && this.carry.movable.key === key;
    }

    /**
     * Put words in the live region.
     *
     * @param text - The words
     */
    say(text: string): void {
        this.said = { text, seq: (this.said?.seq ?? 0) + 1 };
        this.emit();
    }

    /**
     * Record an element's node, so a key pressed on it finds what it moves.
     *
     * @param node - The element's node
     * @param movable - What it moves
     */
    register(node: Element, movable: PlanMovable): void {
        this.nodes.set(node, movable);
    }

    /**
     * What a node moves — `undefined` for a node that moves nothing.
     *
     * @param node - The focused node
     * @returns Its movable
     */
    movableOf(node: Element): PlanMovable | undefined {
        return this.nodes.get(node);
    }

    /**
     * Ask for an element to be focused once the canvas has drawn — where a
     * keyboard drop leaves it.
     *
     * @param rowKey - Its row
     * @param key - Its key
     */
    focusAfterDraw(rowKey: RowKey, key: string): void {
        this.focusAfter = { rowKey, key };
    }

    /**
     * The element to focus now the canvas has drawn, once.
     *
     * @returns The element, or `null`
     */
    takeFocus(): { rowKey: RowKey; key: string } | null {
        const f = this.focusAfter;
        this.focusAfter = null;
        return f;
    }
}

/** What the canvas's rows and elements need to move one (#825). */
export interface PlanEditContextValue {
    /** The moves in flight. */
    store: PlanEditStore;
    /** The canvas's drag surface — `undefined` while nothing can move (no session, no id, the narrow layout). */
    surface: string | undefined;
    /** Whether `data`'s rows take a move now: the root edits them, and its session takes a gesture (#880). */
    dataMoves: boolean;
    /**
     * Why a row of `data`'s takes no edit, whatever its series edits (east-workspace#2063): loads write its entry's
     * source. The lock's own reason, which its elements word as they do their own; `undefined` for a row that takes
     * edits, and for one whose series edits nothing. A new function as a redeploy moves the lock.
     */
    rowLock: ((row: PlanRowValue) => string | undefined) | undefined;
    /**
     * Where a row of `data`'s came from, where a load wrote its entry (east-workspace#2079): what its tag names, whether
     * or not its series edits anything, and on a Plan read only too. A new function as a redeploy moves the sources loads
     * write.
     */
    rowOrigin: (row: PlanRowValue) => RowOrigin | undefined;
    /** Where an event came from, where a load wrote it, by its element's key: an event kind's, which its own record locks. */
    eventOrigin: (key: string) => RowOrigin | undefined;
    /**
     * Typing a number into a table cell (#1436, #1438) — `undefined` while
     * `data`'s rows take no gesture: no session, or one that takes none now.
     */
    typing: PlanTyping | undefined;
    /**
     * How an event kind's row's elements move (#1196) — `undefined` for a row
     * that is no event kind's, and while the canvas takes no event's drag.
     */
    eventMove: ((row: PlanRowValue) => PlanRowMove | undefined) | undefined;
    /**
     * The link kind Connect draws while its tool is held (#1541, U10), by its name: an element's ghost says the link
     * it draws, where it says where a move would land — `undefined` while Select is held.
     */
    connecting: string | undefined;
    /** The id of the words that tell a keyboard reader how to move an element. */
    helpId: string;
    /** The Plan recipe's styles — the ghost's look. */
    styles: Record<string, Record<string, unknown>>;
    /** The canvas's words. */
    words: PlanWords;
    /** The shared scale. */
    scale: PlanScale;
}

/** The canvas's moves (#825) — `null` outside a canvas that takes them. */
export const PlanEditContext = createContext<PlanEditContextValue | null>(null);

/**
 * The canvas's moves.
 *
 * @returns What its rows and elements move with, or `null`
 */
export function usePlanEdit(): PlanEditContextValue | null {
    return useContext(PlanEditContext);
}
