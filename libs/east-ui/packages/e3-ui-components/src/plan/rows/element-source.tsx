/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which source a load wrote a row or an element from, as the canvas says it
 * (east-workspace#2079): by the shared tag (`shared/source-tag.tsx`).
 *
 * - **A row of the Plan's own** is drawn from an entry of its record: its head
 *   names the entry's source — on the canvas, on the header pinned over its
 *   rows and on a phone's card — and each run, chip, tile and mark it draws of
 *   its own names it too. A table's cells hold numbers alone: its head says it.
 * - **An event's element**, on whichever row it is drawn, names its own
 *   record's source, never the row's.
 *
 * It says so whether or not its series takes edits, on a Plan read only too, and
 * never in a strip, whose marks carry no words. The tag has the room the item's own words leave (the
 * Plan recipe's `sourceRoom`), and is not drawn where they leave too little.
 *
 * @packageDocumentation
 */

import { createContext, useContext } from "react";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import type { RowOrigin } from "../../shared/lock.js";
import { SourceTag } from "../../shared/source-tag.js";
import { usePlanEdit } from "../edit/store.js";
import type { PlanRowValue } from "../model.js";
import { usePlanWords } from "../words.js";
import { PlanSelectableContext } from "./element-select.js";

type Styles = Record<string, Record<string, unknown>>;

/** Where the row an element is drawn on came from; `undefined` for a row no load wrote. */
export const PlanRowOriginContext = createContext<RowOrigin | undefined>(undefined);

/**
 * Where a row of the Plan's own came from.
 *
 * @param row - The row
 * @param ctx - Whether it is drawn as a strip, which says none
 * @returns Its origin; `undefined` for a row no load wrote
 */
export function usePlanRowOrigin(row: PlanRowValue, ctx?: boolean): RowOrigin | undefined {
    const edit = usePlanEdit();
    return ctx === true ? undefined : edit?.rowOrigin(row);
}

/**
 * Where an element came from: an event's own record's source, else its row's.
 *
 * @param key - The element's key
 * @param ctx - Whether it is drawn in a strip, which says none
 * @returns Its origin; `undefined` for one no load wrote
 */
export function usePlanElementOrigin(key: string, ctx?: boolean): RowOrigin | undefined {
    const edit = usePlanEdit();
    const ofRow = useContext(PlanRowOriginContext);
    const isEvent = useContext(PlanSelectableContext);
    if (ctx === true) return undefined;
    return isEvent(key) ? edit?.eventOrigin(key) : ofRow;
}

/**
 * The tag of a row or an element a load wrote; nothing, for any other.
 *
 * @param props.origin - Where it came from
 * @param props.styles - The Plan's slot styles, for the room the tag has beside the item's words; left out for an item
 *   whose own rule says which of its parts fit, as a tile's does
 * @returns The tag
 */
export function PlanSourceTag({ origin, styles }: { origin: RowOrigin | undefined; styles?: Styles | undefined }) {
    return origin === undefined ? null : <LoadedTag origin={origin} styles={styles} />;
}

/** The tag of one a load wrote. A component of its own, so no other row or element works out words or a class for it. */
function LoadedTag({ origin, styles }: { origin: RowOrigin; styles: Styles | undefined }) {
    const words = usePlanWords();
    const slot = useSlotClass();
    const tag = <SourceTag origin={origin} says={words.m.lockReason({ by: "source", source: origin.source })} size="item" />;
    return styles === undefined ? tag : <span className={slot(styles.sourceRoom)}>{tag}</span>;
}
