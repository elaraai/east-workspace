/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The ledger's rows (#2096), pure: the Table of a panel that holds. A row a
 * resource, and under an open one what was there before anything moved, then
 * each move in time order with what is there after it — the figures its stock's
 * view already has (`stock.ts`), none worked out here.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, printFor, ArrayType } from "@elaraai/east";
import { compareFloat } from "./model.js";
import type { StockMove, StockView } from "./stock.js";

const sameKey = equalFor(StringType);
const printParts = printFor(ArrayType(StringType));

/** One row of the ledger: a resource, what it had before its first move, or one of its moves. */
export type LedgerRow =
    | { readonly kind: "resource"; readonly key: string; readonly open: boolean; readonly moves: number }
    | { readonly kind: "before"; readonly resource: string; readonly quantity: number }
    | { readonly kind: "move"; readonly resource: string; readonly move: StockMove; readonly after: number; readonly last: boolean };

/**
 * The ledger's rows: each resource's, and under an open one with moves, what was there and its moves.
 *
 * @param resources - The resources that show, in the board's order
 * @param open - The resources opened
 * @param views - Each one's stock over the period; one with no view keeps none, and opens to nothing
 * @returns The rows, in order
 */
export function ledgerRows(resources: readonly string[], open: ReadonlySet<string>, views: ReadonlyMap<string, StockView>): readonly LedgerRow[] {
    return resources.flatMap((key): LedgerRow[] => {
        const view = views.get(key), moves = view?.steps.length ?? 0, opened = moves > 0 && open.has(key);
        const row: LedgerRow = { kind: "resource", key, open: opened, moves };
        if (view === undefined || !opened) return [row];
        return [row, { kind: "before", resource: key, quantity: view.opening },
            ...view.steps.map(({ move, after }, i): LedgerRow => ({ kind: "move", resource: key, move, after, last: i === moves - 1 }))];
    });
}

/** A row's identity: a booking has one allocation on a resource, so one move there. */
export const ledgerKey = (row: LedgerRow): string => row.kind === "resource" ? `resource:${row.key}` : row.kind === "before" ? `before:${row.resource}`
    : `move:${printParts([row.resource, row.move.kind, row.move.booking])}`;

/** What moved on a resource over the period: how much landed, how much was drawn, and how many moves each kind made. */
export interface LedgerTotals {
    readonly in: number;
    readonly out: number;
    /** The moves of each kind, by its `events` slot, in the order each first moves. */
    readonly kinds: ReadonlyMap<string, number>;
}

/**
 * What moved on a resource over the period.
 *
 * @param view - Its stock over the period
 * @returns The totals; zeros and no kinds with no moves
 */
export function ledgerTotals(view: Pick<StockView, "steps">): LedgerTotals {
    const kinds = new Map<string, number>();
    let landed = 0, drawn = 0;
    for (const { move } of view.steps) {
        if (move.flow.type === "in") landed += move.quantity; else drawn += move.quantity;
        kinds.set(move.kind, (kinds.get(move.kind) ?? 0) + 1);
    }
    return { in: landed, out: drawn, kinds };
}

/** How full a meter is, of 1: what is there against the most, never under nothing nor over full. */
export const meterFill = (value: number, max: number): number => compareFloat(max, 0) > 0 ? Math.max(0, Math.min(1, value / max)) : compareFloat(value, 0) > 0 ? 1 : 0;

/**
 * The most each resource takes, where every one takes the same: what the meter's heading says it is of.
 *
 * @param resources - The panel's resources
 * @returns The most; `undefined` where they differ, or there are none
 */
export function sameMost(resources: readonly { readonly max: number }[]): number | undefined {
    const first = resources[0]?.max;
    return first !== undefined && resources.every(({ max }) => compareFloat(max, first) === 0) ? first : undefined;
}

/**
 * The ledger's row a selection, or a thing brought into view, is at: the booking's own move on an open resource, else the
 * first of the resources.
 *
 * @param rows - The ledger's rows
 * @param resources - The resources it is on, the first named first
 * @param booking - The booking, by its kind and its key; `undefined` for a resource alone
 * @returns The row's place; `-1` with none
 */
export function ledgerPlace(rows: readonly LedgerRow[], resources: Iterable<string>, booking: { readonly kind: string; readonly id: string } | undefined): number {
    for (const key of resources) {
        const at = booking === undefined ? -1
            : rows.findIndex(row => row.kind === "move" && sameKey(row.resource, key) && sameKey(row.move.kind, booking.kind) && sameKey(row.move.booking, booking.id));
        const place = at >= 0 ? at : rows.findIndex(row => row.kind === "resource" && sameKey(row.key, key));
        if (place >= 0) return place;
    }
    return -1;
}
