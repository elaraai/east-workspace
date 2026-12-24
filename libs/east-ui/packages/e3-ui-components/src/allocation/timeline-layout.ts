/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Timeline's sizes (`Allocation Spec.md` §8), the `allocationBuilder`
 * recipe's: what the panels virtualise and scroll their rows by, and what a
 * link leaves a card and enters a row at (`panel-links.ts`).
 *
 * @packageDocumentation
 */

/** A row's height, a lane panel's as a resource's. */
export const ROW_H = 36;
/** A lane panel's hour column, and a card's inset in its lane and its row. */
export const HOUR_W = 48;
export const CARD_INSET = 4;
/** A resource's label column: its plot starts after it. */
export const LABEL_W = 152;
