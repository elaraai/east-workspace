/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Roster's duties while Colour by is on (east-workspace#2172,
 * `../shared/color/`): which of a week's rows a duty's look is read from, and
 * what its hover text ends by saying. A request is given no colour: nobody is
 * on it.
 *
 * | Drawn as | With a colouring on |
 * |---|---|
 * | A Shifts chip, a phone's card | The `itemColor` recipe's card, its swatch before its name. |
 * | A People tile, a month's mark | The recipe's tile, and no swatch; its shift's own colour shows no more. |
 * | A pattern's strip, the Assign menu's shifts, the work requirement's lanes | Their shifts' colours stand back to slate (`data-slate`). |
 *
 * @packageDocumentation
 */

import type { ItemColors, ItemLook } from "../shared/color/look.js";
import type { ColorBy } from "../shared/color/use-color-by.js";
import type { Assignment, WeekState } from "./model.js";

/** A duty as a view draws it: the week's, or one the draft removed. */
export interface DrawnDuty {
    readonly id: string;
    readonly a: Assignment;
    readonly removed: boolean;
}

/** What the Roster's views read of Colour by. */
export interface RosterColor {
    /** Whether the duties are drawn by a colouring: a shift's own colour then stands back to slate wherever it names the shift alone. */
    readonly on: boolean;
    /**
     * A duty's look in its week; `undefined` with nothing on: it is then drawn in its shift's own colour. A Roster that
     * opens with a colouring on draws it plain until the values are known, and never in its shift's colour first.
     *
     * @param week - The week it stands in, whose rows hold its values
     * @param duty - The duty
     * @param filled - Whether its state fills it, and keeps that fill
     */
    readonly look: (week: Pick<WeekState, "duties" | "heldDuties">, duty: DrawnDuty, filled: boolean) => ItemLook | undefined;
}

/** What a request answers: nobody is on it, so it is given no colour. */
const NOBODY: ItemColors = [];

/**
 * What the Roster's views draw by, from the shared layer's.
 *
 * @param color - Whether the items are drawn by a colouring, and each one's look
 * @param kind - The duty kind's key
 * @returns The Roster's colours
 */
export function rosterColor({ colored, look }: Pick<ColorBy, "colored" | "look">, kind: string): RosterColor {
    return {
        on: colored,
        // Every duty a week draws has its row beside it: as drafted, or as stored for one the draft removed.
        look: (week, { id, a, removed }, filled) =>
            look(kind, a.who.type === "request" ? NOBODY : (removed ? week.heldDuties : week.duties).rows.get(id)!.colors, { filled }),
    };
}

/**
 * A duty's hover text: what it says, and then, on a line of its own, its colour in words.
 *
 * @param words - What it says with no colouring on; `undefined` for nothing
 * @param look - Its look
 * @returns The text; `undefined` for none
 */
export function colorSaid(words: string | undefined, look: ItemLook | undefined): string | undefined {
    if (look?.said === undefined) return words;
    return words === undefined ? look.said : `${words}\n${look.said}`;
}
