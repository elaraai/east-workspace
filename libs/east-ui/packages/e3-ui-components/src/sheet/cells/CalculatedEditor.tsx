/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Desktop in-grid editor for standalone `Sheet.column.calculated` and
 * `Record.column.calculated` cells.
 *
 * Keeps the active cell framed in the sheet's focus ring (`styles.editor`) and
 * opens the shared `SliceEditPopover` (`CalculatedPopover`) anchored to the
 * cell rect. Clicking outside or pressing Escape closes without writing; only
 * Apply (or Enter when the formula output is valid) writes the calculated value
 * as one undoable transaction.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useRef, type MouseEvent } from "react";
import { Box } from "@chakra-ui/react";
import { calculatedKindOf } from "../calculated.js";
import type { SheetColumnMeta, SheetRegisterIndex } from "../model.js";
import type { SheetCellValue, SheetContextValue } from "../values.js";
import { CalculatedCell } from "./CalculatedCell.js";
import { CalculatedPopover } from "./CalculatedForm.js";

type Styles = Record<string, Record<string, unknown>>;

/** Whether a click target belongs to a portalled Ark/Chakra popup spawned inside a form field. */
export function isInsideNestedFieldPopup(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return target.closest(
        '[data-scope="select"][data-part="content"], '
        + '[data-scope="combobox"][data-part="content"], '
        + '[data-scope="date-picker"][data-part="content"], '
        + '[data-scope="popover"][data-part="content"], '
        + '[role="listbox"]',
    ) !== null;
}

export interface CalculatedEditorProps {
    styles: Styles;
    meta: SheetColumnMeta;
    initialCell: SheetCellValue | undefined;
    unit: string | undefined;
    registers: SheetRegisterIndex;
    wireCtx: SheetContextValue | undefined;
    onCommit: (cell: SheetCellValue, move?: "down" | "right" | "left" | "stay" | "blur") => void;
    onCancel: () => void;
}

/** Desktop `SliceEditPopover` calculator editor anchored to the active cell. */
export const CalculatedEditor = memo(function CalculatedEditor({
    styles,
    meta,
    initialCell,
    unit,
    registers,
    wireCtx,
    onCommit,
    onCancel,
}: CalculatedEditorProps) {
    const kind = calculatedKindOf(meta);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const committedRef = useRef(false);

    const hangFrom = useCallback(() => {
        const box = rootRef.current?.getBoundingClientRect();
        return box === undefined ? null : { x: box.x, y: box.y, width: box.width, height: box.height };
    }, []);

    const handleApply = useCallback((nextCell: SheetCellValue) => {
        if (committedRef.current) return;
        committedRef.current = true;
        onCommit(nextCell, "stay");
    }, [onCommit]);

    const handleCancel = useCallback(() => {
        if (committedRef.current) return;
        committedRef.current = true;
        onCancel();
    }, [onCancel]);

    // Dismiss on clicks outside the cell + popover (skipping nested FieldForm popups and grid cells, which close via cell.down).
    useEffect(() => {
        const onDocDown = (ev: globalThis.MouseEvent) => {
            const target = ev.target as Node | null;
            if (target === null) return;
            if (rootRef.current?.contains(target)) return;
            if (popoverRef.current?.contains(target)) return;
            if (isInsideNestedFieldPopup(target)) return;
            if (target instanceof Element && target.closest('[role="gridcell"], [data-row-number]') !== null) return;
            handleCancel();
        };
        document.addEventListener("mousedown", onDocDown, true);
        return () => document.removeEventListener("mousedown", onDocDown, true);
    }, [handleCancel]);

    if (kind === undefined) return null;

    const stopDown = (e: MouseEvent) => e.stopPropagation();

    return (
        <Box
            ref={rootRef}
            css={styles.editor}
            data-slot="editor"
            data-kind="calculated"
            data-calculated-editor=""
            onMouseDown={stopDown}
            onClick={stopDown}
            onDoubleClick={stopDown}
        >
            <CalculatedCell
                styles={styles}
                meta={meta}
                cell={initialCell}
                rowBlank={false}
                editable
                unit={unit}
                open
            />

            <CalculatedPopover
                open
                hangFrom={hangFrom}
                contentRef={popoverRef}
                styles={styles}
                kind={kind}
                title={meta.header}
                currentCell={initialCell}
                unit={unit}
                registers={registers}
                wireCtx={wireCtx}
                writable
                onApply={handleApply}
                onCancel={handleCancel}
            />
        </Box>
    );
});
