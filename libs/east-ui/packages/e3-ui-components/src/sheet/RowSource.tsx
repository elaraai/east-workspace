/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a loaded row came from, as a Sheet's rows and a Record's draw it (east-workspace#2079): its source's tag
 * (`shared/source-tag.tsx`) at the end of the row's first cell that holds data ({@link tagColumnOf}), and for a group
 * after the title on its band alone, never again on its lines. It stands in a room of its own (the recipes' `tagRoom`),
 * which the cell's words come before: they keep their width until the tag is at its least, and a cell with no room for
 * both draws its words alone.
 *
 * @packageDocumentation
 */

import { memo } from "react";
import { useSlotClass, type SlotStyle } from "@elaraai/east-ui-components/internal";
import { lockOrigin } from "../shared/lock.js";
import { SourceTag } from "../shared/source-tag.js";
import { controlCellOf, type SheetColumnIndex, type SheetColumnMeta } from "./model.js";

/**
 * Whether a column's cells hold data: never a folded group's stand-in's, which counts the columns behind it, nor those
 * of a column of controls.
 *
 * @param meta - The column
 * @returns Whether they do
 */
export function holdsData(meta: SheetColumnMeta): boolean {
    return meta.fold === undefined && controlCellOf(meta.kind) === undefined;
}

/**
 * The column whose cell a loaded row's tag stands in: the first the grid draws that holds data.
 *
 * @param columns - The columns the grid draws
 * @returns Its place among them; `-1` with none
 */
export function tagColumnOf(columns: SheetColumnIndex): number {
    return columns.list.findIndex(holdsData);
}

/** Props of {@link RowSource}. */
export interface RowSourceProps {
    /** The room's style: the recipe's `tagRoom`. */
    room: SlotStyle | undefined;
    /** The record the row is of, as the sheet's editing names it. */
    sourceId: string;
    /** Why the row is locked, as it carries it; none, for a row that takes edits. */
    reason: string | undefined;
    /** The reason in the sheet's words: what hovering the tag says. */
    says: string | undefined;
    /** The cell is filled with the row's colour (east-workspace#2172), over which the tag keeps its own ground and ink. */
    onColor?: boolean | undefined;
}

/**
 * A row's source's tag, in its room.
 *
 * @param props - {@link RowSourceProps}
 * @returns The tag; nothing for a row no load wrote, one the app's own rule locks among them
 */
export const RowSource = memo(function RowSource({ room, sourceId, reason, says, onColor }: RowSourceProps) {
    const classOf = useSlotClass();
    const origin = lockOrigin(sourceId, reason);
    return origin === undefined ? null : <span className={classOf(room)} data-slot="tagRoom" data-item-ground={onColor === true ? "" : undefined}><SourceTag origin={origin} says={says} /></span>;
});
