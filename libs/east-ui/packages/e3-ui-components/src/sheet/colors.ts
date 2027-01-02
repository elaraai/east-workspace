/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a Sheet's and a Record's rows show the colouring that is on
 * (east-workspace#2172, `../shared/color/`), and what the cell it shows in
 * wears. Nothing here is a colour's own: what a value is coloured, and what is
 * said of it, are the shared layer's looks.
 *
 * | The colouring's column is | The colour shows |
 * |---|---|
 * | drawn, its cells words | a value as its swatch before them; a number's step as the cell's fill |
 * | drawn, its cells numbers | as the cell's fill, a value's at 32% |
 * | drawn with colours or parts of its own, hidden, folded away, or none | as a swatch beside the row's number; on a grid with no numbers — a Record's, a phone's — before the row's first words |
 * | drawn, and out of a phone's view | as a swatch before the first words in view, until it is paged back into view |
 *
 * A phone shows its columns a few at a time ({@link SheetColorWindow}): a row's
 * first words are those of its pinned column, else of the first column in view
 * that holds data. A group's own row stands across the view whichever columns
 * it shows, so it is the same as on any other grid with no numbers.
 *
 * A group's own row is the same over its own cells: the one that shows the
 * field, else beside the group's number. A cell a state fills — its row picked
 * or unsaved, its value refused — keeps that fill, and the swatch alone shows
 * the colour.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import type { ItemColorProps, ItemSwatchProps } from "@elaraai/east-ui-components/internal";
import type { ItemLook } from "../shared/color/look.js";
import type { ColoringValue } from "../shared/color/join.js";
import { calculatedKindOf, isCalculatedNumeric } from "./calculated.js";
import type { SheetColumnIndex, SheetColumnMeta, SheetKind } from "./model.js";
import { holdsData } from "./RowSource.js";
import type { SheetGroupValue } from "./values.js";

const stringEqual = equalFor(StringType);

/** The swatch beside a row's number, and the room it takes before it: 9 wide, 8 clear of the number. */
export const COLOR_SWATCH_PX = 17;

/** The kinds of column whose cells take a colour: words, dates, numbers and ticks. Every other draws colours or parts of its own. */
const TAKES_COLOR: ReadonlySet<SheetKind> = new Set<SheetKind>([
    "text", "date", "stamped", "quantity", "integer", "reference", "lookup", "boolean", "custom", "calculated",
]);

/** Where a row shows the colouring that is on. */
export interface SheetColorPlace {
    /** The cell it shows in, by its column's place among those drawn; `undefined` for a swatch beside the row's number. A group's title is the first. */
    readonly c: number | undefined;
    /** Whether that cell is the colouring's own column's, which takes the colour; else a swatch alone stands before the row's first words. */
    readonly own: boolean;
    /** Whether the cell holds a number, which a value fills in place of a swatch. */
    readonly number: boolean;
}

/**
 * The columns a phone's frame shows, by their places among those drawn, in
 * order: its pinned one, where it has one, and those its window rests on.
 */
export type SheetColorWindow = readonly number[];

/** Beside the row's number. */
const BY_NUMBER: SheetColorPlace = { c: undefined, own: false, number: false };

/** What a row is drawn with while a colouring is on. */
export interface SheetRowColor {
    /** What marks the row while no cell of it says its colour: how strongly it shows while the legend holds a colour up. */
    readonly mark: ItemColorProps;
    /** Its look; `undefined` for a row whose kind lists no such colouring. */
    readonly look: ItemLook | undefined;
    /** Its look where a state fills the cell it shows in. */
    readonly held: ItemLook | undefined;
    /** Where it shows. */
    readonly place: SheetColorPlace;
}

/** What the cell a colour shows in wears, or the swatch beside a row's number. */
export interface SheetCellColor {
    /** The look it wears, which marks its row too. */
    readonly look: ItemLook;
    /** Whether the cell is filled with the colour: it carries the look's marks, over the `itemColor` recipe's `cell`. */
    readonly fills: boolean;
    /** What its swatch is marked by; `undefined` where it draws none. */
    readonly swatch: ItemSwatchProps | undefined;
}

/** Whether a column's cells hold numbers, drawn at their end. */
function holdsNumber(meta: SheetColumnMeta): boolean {
    return meta.kind === "quantity" || meta.kind === "integer" || (meta.kind === "calculated" && isCalculatedNumeric(calculatedKindOf(meta)));
}

/** Where a colour shows that no cell of its own takes: beside the number, or on a grid with none, before the first words in view. */
function standsAlone(columns: SheetColumnIndex, numbered: boolean, view: SheetColorWindow | undefined): SheetColorPlace {
    if (numbered) return BY_NUMBER;
    const seen = view ?? columns.list.map((_meta, c) => c);
    return { c: seen.find((c) => holdsData(columns.list[c]!)) ?? seen[0] ?? 0, own: false, number: false };
}

/**
 * Where a row — a flat sheet's, a line, a loose row or a Record's — shows a colouring.
 *
 * @param coloring - The colouring, as its rows list it
 * @param columns - The columns the grid draws
 * @param numbered - Whether the grid draws its rows' numbers
 * @param view - The columns a phone's frame shows; `undefined` for a grid that shows them all, or scrolls them under numbers that stay
 * @returns The place
 */
export function rowColorPlace(coloring: ColoringValue, columns: SheetColumnIndex, numbered: boolean, view?: SheetColorWindow): SheetColorPlace {
    const key = getSomeorUndefined(coloring.column);
    const c = key === undefined ? -1 : columns.list.findIndex((meta) => meta.fold === undefined && stringEqual(meta.key, key));
    const meta = columns.list[c];
    return meta !== undefined && TAKES_COLOR.has(meta.kind) && view?.includes(c) !== false ? { c, own: true, number: holdsNumber(meta) } : standsAlone(columns, numbered, view);
}

/**
 * Whether two places are one: a phone's window that moves with a row's colour still where it was draws no row again.
 *
 * @param a - One
 * @param b - The other
 * @returns Whether they are
 */
export function sameColorPlace(a: SheetColorPlace | undefined, b: SheetColorPlace | undefined): boolean {
    return a?.c === b?.c && a?.own === b?.own && a?.number === b?.number;
}

/**
 * Where a group's own row shows a colouring of the groups': the cell of its
 * band that shows the field, else beside its number.
 *
 * @param coloring - The colouring, as the groups list it
 * @param group - The group declaration, whose cells each name the field they show
 * @param cells - The band's cells as they are drawn, by the column each sits under
 * @param columns - The columns the grid draws
 * @param numbered - Whether the grid draws its rows' numbers
 * @returns The place
 */
export function groupColorPlace(coloring: ColoringValue, group: SheetGroupValue, cells: ReadonlyMap<string, SheetColumnMeta>, columns: SheetColumnIndex, numbered: boolean): SheetColorPlace {
    const field = getSomeorUndefined(coloring.column);
    for (const cell of field === undefined ? [] : group.cells) {
        const c = stringEqual(cell.field, field!) ? columns.list.findIndex((column) => stringEqual(column.key, cell.key)) : -1;
        const meta = c < 0 ? undefined : cells.get(cell.key);
        if (meta !== undefined && TAKES_COLOR.has(meta.kind)) return { c, own: true, number: holdsNumber(meta) };
    }
    return numbered ? BY_NUMBER : { c: 0, own: false, number: false };
}

/**
 * What the cell a row's colour shows in wears.
 *
 * @param color - The row's colour; `undefined` with no colouring on
 * @param filled - Whether a state fills that cell
 * @returns What it wears; `undefined` for a row no colouring of its own is on
 */
export function cellColorOf(color: SheetRowColor | undefined, filled: boolean): SheetCellColor | undefined {
    const { look, held, place } = color ?? {};
    if (look === undefined || held === undefined || place === undefined) return undefined;
    if (!place.own) {
        // A swatch alone: a value's, and a number's in its step's fill.
        const worn = look.swatch === undefined ? held : look;
        return { look: worn, fills: false, swatch: worn.swatch };
    }
    if (filled) return { look: held, fills: false, swatch: held.swatch };
    const fills = look.props["data-item-color"] === "step" || (place.number && look.props["data-item-color"] === "value");
    return { look, fills, swatch: fills ? undefined : look.swatch };
}

/**
 * A title with a colour's words on its last line.
 *
 * @param title - What it says without them
 * @param said - The colour in words; `undefined` with none to say
 * @returns The title
 */
export function withColorWords(title: string | undefined, said: string | undefined): string | undefined {
    return said === undefined ? title : title === undefined ? said : `${title}\n${said}`;
}
