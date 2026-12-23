/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Says at a row a builder draws that it takes no edit, and why
 * (east-workspace#2079): the shared refusal (`refuseEdit`) at the row found by
 * the attribute the builder names its rows by. For a gesture made from the
 * keyboard, whose handler holds the row's key and not its element; a drag, whose
 * row is pressed, is `useRefusedDrag`'s.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import { refuseEdit } from "@elaraai/east-ui-components/internal";

const stringEqual = equalFor(StringType);

/**
 * Refuses an edit at a row as it is drawn.
 *
 * @param root - The builder's main: what draws its rows
 * @param attributes - The attributes a row's element may name it by, the first that finds one taken
 * @param id - The row, as they name it
 * @param words - Why, in the builder's words
 * @returns Nothing: a row not drawn, scrolled off or folded away, says nothing here, and the footer says it still
 */
export function refuseRow(root: Element | null | undefined, attributes: readonly string[], id: string, words: string): void {
    for (const attribute of attributes) {
        const row = [...(root?.querySelectorAll(`[${attribute}]`) ?? [])].find((el) => stringEqual(el.getAttribute(attribute) ?? "", id));
        if (row !== undefined) {
            refuseEdit(row, words);
            return;
        }
    }
}
