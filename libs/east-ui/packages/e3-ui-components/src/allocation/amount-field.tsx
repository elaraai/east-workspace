/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An amount typed where it is drawn, over one bin of a panel that runs across:
 * in a booking's bar (`row-panel.tsx`), and in a move's under an open resource
 * (`holder-panel.tsx`). The field is the one a Plan's cells are typed in
 * (`shared/cell-field.tsx`), at the bar's own height; what opens it is the
 * same in both, a double click on an amount, or Enter, F2 or a digit on what
 * has it, and the bin typed in is brought into view.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useMemo, type KeyboardEvent } from "react";
import { Box } from "@chakra-ui/react";
import { CellField, type CellFieldMove, type CellFieldWords } from "../shared/cell-field.js";
import { parseQuantity } from "../sheet/parse/quantity.js";
import { cardStyle } from "./bin-bar.js";
import { compareFloat } from "./model.js";
import type { AcrossPane } from "./panel-across.js";
import type { AcrossCard } from "./panel-rows.js";
import type { PanelsBoard } from "./panels-board.js";

/** Whether a key opens the field, and what it types there in place of the amount: a digit itself; nothing for Enter and F2. `undefined` for any other key. */
export function typedKey(event: KeyboardEvent): { readonly seed: string | undefined } | undefined {
    if (event.ctrlKey || event.metaKey || event.altKey) return undefined;
    return /^\d$/.test(event.key) ? { seed: event.key } : event.key === "Enter" || event.key === "F2" ? { seed: undefined } : undefined;
}

/**
 * Brings the bin typed in into view, clear of the labels.
 *
 * @param of - The panel as it is laid out
 * @param count - How many bins it has
 * @param bin - The bin; under nothing where none is typed in
 */
export function useTypedInView({ pane, room, plot }: Pick<AcrossPane, "pane" | "room" | "plot">, count: number, bin: number): void {
    useLayoutEffect(() => {
        const el = pane.current;
        if (el === null || bin < 0 || count === 0) return;
        const wide = plot / count, left = bin * wide;
        if (left < el.scrollLeft) el.scrollLeft = left;
        else if (left + wide > el.scrollLeft + room) el.scrollLeft = left + wide - room;
    }, [pane, bin, count, plot, room]);
}

/** Props of {@link AmountField}. */
export interface AmountFieldProps {
    readonly board: PanelsBoard;
    /** What it is typed over: its bins, and its place among those it overlaps; and how many bins the panel has. */
    readonly over: Pick<AcrossCard, "from" | "to" | "stack">;
    readonly count: number;
    /** Which of those bins, from the first. */
    readonly at: number;
    /** The amount there, and the key that opened the field. */
    readonly now: number;
    readonly seed: string | undefined;
    readonly step: number;
    /** What is under it is out of sight: it says a refusal over itself. */
    readonly above: boolean;
    readonly name: string;
    /** Why an amount is not taken; `undefined` for one that is. */
    readonly refuse: (amount: number) => string | undefined;
    /** It was left with an amount in it, none where it was cleared. */
    readonly onWrite: (amount: number, move: CellFieldMove) => void;
    readonly onCancel: () => void;
}

/** The field (see the module docs). */
export function AmountField({ board: { styles, format }, over, count, at, now, seed, step, above, name, refuse, onWrite, onCancel }: AmountFieldProps) {
    const wide = over.to - over.from, bin = over.from + at;
    const words = useMemo((): CellFieldWords => ({ locale: format.locale, notNumber: "Type a number", notWhole: "Type a whole number" }), [format.locale]);
    return <Box css={styles.rowTyping} style={cardStyle(over, count)} onClick={event => event.stopPropagation()}>
        <CellField words={words} x0={at / wide} x1={(at + 1) / wide} text={compareFloat(now, 0) === 0 ? "0" : format.bare(now)} seed={seed} whole={false} step={step} above={above}
            // Past the middle of the panel a refusal's words run back over it, never out of it.
            end={count > 1 && bin >= count / 2} name={name} read={text => parseQuantity(text, format.separators)} refuse={refuse}
            onWrite={(value, move) => onWrite(value ?? 0, move)} onCancel={onCancel} />
    </Box>;
}
