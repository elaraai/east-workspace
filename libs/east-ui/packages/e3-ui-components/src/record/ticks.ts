/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The rows a Record's select column ticks (`Record - DX Proposal.md` SL1,
 * P5), by row id, read through `useSyncExternalStore` — a row by its own tick,
 * so a tick draws that row and the header again, and no other. A box pressed
 * that ticks its row puts the grid's ring on it, at the ring's column, so the
 * ring, the row's look and Details name one row (P5 as a hand test ruled it,
 * 8 Dec 2026: before, ticking never moved the ring); a box that unticks its row, the
 * header's box and every other change of the ticks leave the ring where it is.
 *
 * A tick outlives its row's place among the rows read (#1579): a paged record
 * drops a row as the grid scrolls far from it, and its tick stays, holding
 * what the Sheet held of the row as it was ticked — so Delete takes it still.
 * A tick follows its row as an edit moves it under another key (`rowKey`), and
 * as an Undo puts it back (east-workspace#1737) — and as the drafts' carry-over
 * gives a new row another key, another Save having taken its own; and an Undo
 * or a Redo that takes a ticked row away takes its tick with it
 * (east-workspace#1738's review).
 *
 * A press on a box with ⇧ held ticks every row from the box last pressed to
 * this one, as the grid draws them, or unticks them where this one is ticked
 * (east-workspace#1915, B5-11): one change, so the rows take the ticked look
 * together. Where the grid cannot say which rows stand between the two — the
 * box last pressed scrolled out of the rows read, or rows not read between
 * them — the press ticks this box alone, as a press with no ⇧ does. The box
 * last pressed keeps its focus ring until the grid's next press elsewhere or
 * key, or until the keyboard leaves the grid: the grid is one tab stop, and that
 * ring is the box's, never the keyboard's.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import type { SheetEntryHold } from "../sheet/index.js";

const stringEqual = equalFor(StringType);

/** What a tick holds of its row: what the Sheet held of it as it was ticked, or `undefined` for a row not read. */
type Held = SheetEntryHold | undefined;

/**
 * The rows from one row to another as the grid draws them, both ends included, in the order from the first to the
 * second — or `undefined` where the grid cannot say: either is not drawn, or rows not read stand between them.
 */
export type RecordTickRun = (from: string, to: string) => readonly string[] | undefined;

/** The rows ticked, and the calls that change them. */
export interface RecordTicks {
    /** Hears every change: of the ticks, and of the box that keeps the ring. Returns the call that stops it. */
    subscribe: (listener: () => void) => () => void;
    /** Whether a row is ticked. */
    has: (id: string) => boolean;
    /** Moves with every change of the ticks — never with the ring alone: what the header reads. */
    version: () => number;
    /** Ticks a row, or unticks it. */
    toggle: (id: string) => void;
    /**
     * A press on a row's box (B5-11): with `run`, every row from the box last pressed to this one is ticked — or
     * unticked, where this one is ticked — as one change; else, or where the grid cannot say which rows stand between
     * them, this row is ticked or unticked alone. Either way the box pressed is the one the next run starts from, and it
     * keeps its focus ring; and where its row is ticked now, the grid's ring goes to it ({@link ringWith}).
     */
    press: (id: string, run: boolean) => void;
    /** Ticks these rows, and only them. */
    set: (ids: readonly string[]) => void;
    /** Unticks these rows, and only them, in one change (B5-7). */
    untick: (ids: readonly string[]) => void;
    /** Unticks every row; no run starts from a box, and none keeps the ring. */
    clear: () => void;
    /** How many of these rows are ticked. */
    count: (ids: readonly string[]) => number;
    /** How many rows are ticked: those the rows read no longer hold among them. */
    size: () => number;
    /** Each row ticked, in the order ticked, and what the Sheet held of it as it was ticked. */
    held: () => ReadonlyMap<string, Held>;
    /** Where a tick takes what the Sheet holds of its row: the frame's, as the Sheet's rows stand. */
    holdWith: (hold: (id: string) => Held) => void;
    /** Where a press with ⇧ finds the rows of its run: the frame's, as the grid draws them. */
    runWith: (run: RecordTickRun) => void;
    /** Where a box pressed that ticks its row puts the grid's ring on it: the frame's, by the row's id (ruled 8 Dec 2026). */
    ringWith: (ring: (id: string) => void) => void;
    /** Whether a row's box keeps the focus ring: the box last pressed, until the grid's next press elsewhere or key. */
    rings: (id: string) => boolean;
    /** The focus ring goes from the box that keeps it: a press elsewhere in the grid, a key, or the keyboard leaving the grid. */
    unring: () => void;
    /** Moves the tick of each row a gesture, or the drafts' carry-over, put under another key to the key it stands under now: each by the key it left. */
    follow: (moves: ReadonlyMap<string, string>) => void;
    /** Unticks each row `gone` says no longer stands — one an Undo or a Redo took away — in one change. */
    drop: (gone: (id: string) => boolean) => void;
}

/**
 * Makes a Record's ticks, none ticked.
 *
 * @returns The ticks
 */
export function createRecordTicks(): RecordTicks {
    let ticked: ReadonlyMap<string, Held> = new Map();
    let version = 0;
    let hold: (id: string) => Held = () => undefined;
    let runOf: RecordTickRun = () => undefined;
    let ringRow: (id: string) => void = () => undefined;
    // The box a run starts from, and the box that keeps the focus ring: the box last pressed, each until it goes.
    let anchor: string | undefined;
    let ring: string | undefined;
    const listeners = new Set<() => void>();
    const tell = () => { for (const listener of listeners) listener(); };
    const change = (next: ReadonlyMap<string, Held>) => {
        ticked = next;
        version += 1;
        tell();
    };
    const toggled = (id: string): ReadonlyMap<string, Held> => {
        const next = new Map(ticked);
        if (!next.delete(id)) next.set(id, hold(id));
        return next;
    };
    return {
        subscribe: (listener) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        has: (id) => ticked.has(id),
        version: () => version,
        toggle: (id) => change(toggled(id)),
        press: (id, run) => {
            const from = anchor;
            const ids = run && from !== undefined && !stringEqual(from, id) ? runOf(from, id) : undefined;
            anchor = id;
            ring = id;
            if (ids === undefined) change(toggled(id));
            else {
                // The box pressed says which way the run goes: ticked, it unticks the run; else it ticks it.
                const on = !ticked.has(id);
                const next = new Map(ticked);
                for (const each of ids) {
                    if (!on) next.delete(each);
                    else if (!next.has(each)) next.set(each, hold(each));
                }
                change(next);
            }
            // A box that ticked its row puts the grid's ring on it: the row last ticked is the one the ring and Details name.
            if (ticked.has(id)) ringRow(id);
        },
        set: (ids) => change(new Map(ids.map((id) => [id, ticked.has(id) ? ticked.get(id) : hold(id)] as const))),
        untick: (ids) => {
            const next = new Map(ticked);
            let any = false;
            for (const id of ids) any = next.delete(id) || any;
            if (any) change(next);
        },
        clear: () => {
            const rung = ring !== undefined;
            anchor = undefined;
            ring = undefined;
            if (ticked.size > 0) change(new Map());
            else if (rung) tell();
        },
        count: (ids) => ids.reduce((n, id) => (ticked.has(id) ? n + 1 : n), 0),
        size: () => ticked.size,
        held: () => ticked,
        holdWith: (next) => { hold = next; },
        runWith: (next) => { runOf = next; },
        ringWith: (next) => { ringRow = next; },
        rings: (id) => ring !== undefined && stringEqual(ring, id),
        unring: () => {
            if (ring === undefined) return;
            ring = undefined;
            tell();
        },
        drop: (gone) => {
            if (anchor !== undefined && gone(anchor)) anchor = undefined;
            const rung = ring !== undefined && gone(ring);
            if (rung) ring = undefined;
            const kept = [...ticked].filter(([id]) => !gone(id));
            if (kept.length < ticked.size) change(new Map(kept));
            else if (rung) tell();
        },
        follow: (moves) => {
            const anchorTo = anchor === undefined ? undefined : moves.get(anchor);
            if (anchorTo !== undefined) anchor = anchorTo;
            const ringTo = ring === undefined ? undefined : moves.get(ring);
            if (ringTo !== undefined) ring = ringTo;
            if (![...ticked.keys()].some((id) => moves.has(id))) {
                if (ringTo !== undefined) tell();
                return;
            }
            change(new Map([...ticked].map(([id, held]) => {
                const to = moves.get(id);
                return to === undefined ? [id, held] as const : [to, hold(to)] as const;
            })));
        },
    };
}
