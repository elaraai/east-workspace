/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The resting calculated cell: formatted stored value (with optional unit) and
 * a subtle calculator cue when editable. Clicking anywhere on an editable
 * calculated cell opens the calculator popover on desktop or the bottom cell
 * editor on mobile (`data-calculated-trigger`).
 *
 * Zero inline styles — every visual token comes from `CALCULATED_CELL_SLOTS`
 * in `sheet.ts` / `record.ts`.
 *
 * @packageDocumentation
 */

import { memo } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalculator } from "@fortawesome/free-solid-svg-icons";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import {
    calculatedKindOf,
    formatCalculatedCell,
    isCalculatedMono,
    isCalculatedNumeric,
} from "../calculated.js";
import { cellIsBlank, type SheetColumnMeta } from "../model.js";
import type { SheetCellValue } from "../values.js";
import { useSheetWords } from "../words.js";

type Styles = Record<string, Record<string, unknown>>;

export interface CalculatedCellProps {
    /** Sheet or Record slot styles (both spread `CALCULATED_CELL_SLOTS`). */
    styles: Styles;
    /** The calculated column meta. */
    meta: SheetColumnMeta;
    /** The stored cell value (`Null` when unset). */
    cell: SheetCellValue | undefined;
    /** Whether the row is a blank padding row. */
    rowBlank: boolean;
    /** Whether the cell is currently editable. */
    editable: boolean;
    /** Resolved unit suffix (driver `uom` or static `unit`). */
    unit: string | undefined;
    /** Whether the cell's calculator popover is currently open. */
    open?: boolean | undefined;
    /** Whether the cell carries an optimiser mark. */
    marked?: boolean | undefined;
}

/** Renders a resting calculated cell (`Value [unit] [calc-icon]`). */
export const CalculatedCell = memo(function CalculatedCell({
    styles,
    meta,
    cell,
    rowBlank,
    editable,
    unit,
    open,
    marked,
}: CalculatedCellProps) {
    const classOf = useSlotClass();
    const words = useSheetWords();
    const kind = calculatedKindOf(meta);
    const mark = marked === true ? "" : undefined;
    if (kind === undefined) return null;

    const blank = cellIsBlank(cell);
    if (blank && rowBlank) return null;

    const numeric = isCalculatedNumeric(kind);
    const mono = isCalculatedMono(kind);
    const invalid = cell?.type === "Invalid";
    const formatted = blank ? "" : formatCalculatedCell(cell, kind, words, unit, false);
    const showUnit = !blank && !invalid && kind.print.type === "none" && unit !== undefined && unit !== "" && (cell?.type === "Float" || cell?.type === "Integer");

    return (
        <div
            className={classOf(styles.calculatedCell)}
            data-slot="calculatedCell"
            data-calculated-trigger={editable ? "" : undefined}
            data-editable={editable ? "" : undefined}
            data-open={open === true ? "" : undefined}
            data-op-value={mark}
        >
            <span
                className={classOf(styles.calculatedValue)}
                data-slot="calculatedValue"
                data-numeric={!blank && numeric ? "" : undefined}
                data-mono={!blank && !numeric && mono ? "" : undefined}
                data-empty={blank ? "" : undefined}
                data-invalid={invalid ? "" : undefined}
            >
                {blank ? (editable ? words.m.calculatedEmpty() : "—") : formatted}
                {showUnit && (
                    <span className={classOf(styles.calculatedUnit)} data-slot="calculatedUnit">
                        {unit}
                    </span>
                )}
            </span>
            {editable && (
                <span className={classOf(styles.calculatedEditIcon)} data-slot="calculatedEditIcon" aria-hidden="true">
                    <FontAwesomeIcon icon={faCalculator} />
                </span>
            )}
        </div>
    );
});
