/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The split variant cell (east-workspace#1955): `[● Tag ▾] | Value`.
 *
 * - Left zone: compact select trigger showing valence dot + `short ?? label` + chevron
 *   (or `Not set ▾` when an `Option<V>` cell is `Null`).
 * - Divider: `1px` vertical hairline (`border.strong`), omitted for `NullType` cases
 *   and unset `Option<V>` cells.
 * - Right zone: conditional value subcell delegating to `SheetCellContent` (or
 *   `recordCell` on `<Record>` for `boolean`, `toggle`, `cycle`, `person`), or
 *   showing `summary` + edit glyph for `StructType` / nested `VariantType` cases.
 *
 * Zero inline styles — every visual token comes from `sheet.ts` / `record.ts`
 * slot recipes.
 *
 * @packageDocumentation
 */

import { memo, type CSSProperties, type ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalculator, faCaretDown, faSliders } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import { resolveMember, unitOf, type SheetColumnMeta, type SheetRegisterIndex } from "../model.js";
import {
    subcellMetaOf,
    variantCaseOf,
    variantFormSummary,
    variantInvalidText,
    variantKindOf,
    variantSubcellStepsInPlace,
    variantTagWidth,
    variantValueToCell,
    type SheetVariantCaseValue,
} from "../variant.js";
import { formatCalculatedCell, isCalculatedMono } from "../calculated.js";
import { SheetCellContent, type LinkCellContext } from "./Cell.js";
import type { SheetCellValue, SheetContextValue, SheetRowValue } from "../values.js";
import { useSheetWords } from "../words.js";

type Styles = Record<string, Record<string, unknown>>;

const stringEqual = equalFor(StringType);

/** Optional callback for rendering Record-only subcells (`boolean`, `toggle`, `cycle`, `person`). */
export type VariantRecordSubcellRenderer = (
    subMeta: SheetColumnMeta,
    subCell: SheetCellValue,
    caseDef: SheetVariantCaseValue,
) => ReactNode | undefined;

export interface VariantCellProps {
    /** Sheet or Record slot styles (both define `variantCell`, `variantTrigger`, `variantDot`, `variantCaret`, `variantSep`, `variantValue`, `variantEditIcon`). */
    styles: Styles;
    /** Sheet slot styles passed through to `SheetCellContent` for Sheet-kind subcells. */
    sheetStyles: Styles;
    /** The variant column meta. */
    meta: SheetColumnMeta;
    /** The wire cell (`Variant`, `Null`, or `Invalid`). */
    cell: SheetCellValue | undefined;
    /** Whether the row is a blank padding row. */
    rowBlank: boolean;
    /** Whether the cell is currently editable. */
    editable: boolean;
    /** The row's cells (used for `$summary:<key>` rule cells). */
    rowCells?: ReadonlyMap<string, SheetCellValue> | undefined;
    /** The sheet's registers (for resolving enum/reference/person/cycle subcell labels & tones). */
    registers: SheetRegisterIndex;
    /** The row's driver key (for quantity `uom` subcells). */
    driverKey: string | undefined;
    /** Optional wire context for live struct `summary` callbacks. */
    wireCtx?: SheetContextValue | undefined;
    /** Optional link context lookup for `link` subcells. */
    linkCtx?: ((row: SheetRowValue | undefined, meta: SheetColumnMeta) => LinkCellContext | undefined) | undefined;
    /** Optional Record subcell renderer (provided by `RecordRow` for `boolean`/`toggle`/`cycle`/`person`). */
    renderRecordSubcell?: VariantRecordSubcellRenderer | undefined;
    /** Whether the cell carries an optimiser mark. */
    marked?: boolean | undefined;
    /** Row value (for link context resolution in `link` / `set` subcells). */
    row?: SheetRowValue | undefined;
}

/** Renders the calm select-mode split variant cell (`[● Tag ▾] | Value`). */
export const VariantCell = memo(function VariantCell({
    styles,
    sheetStyles,
    meta,
    cell,
    rowBlank,
    editable,
    rowCells,
    registers,
    driverKey,
    wireCtx,
    linkCtx,
    renderRecordSubcell,
    marked,
    row,
}: VariantCellProps) {
    const classOf = useSlotClass();
    const words = useSheetWords();
    const { m } = words;
    const kind = variantKindOf(meta);
    const mark = marked === true ? "" : undefined;
    if (kind === undefined) return null;

    if (cell?.type === "Invalid") {
        return (
            <span className={classOf(sheetStyles.cellText)} data-op-value={mark} data-slot="cellText">
                {cell.value}
            </span>
        );
    }

    // Blank padding rows and blank required (non-optional) variant cells stay empty (behind required wash).
    // Only unset `Option<V>` on a real row shows `Not set ▾`.
    if (cell === undefined || cell.type === "Null") {
        if (rowBlank || !kind.optional) return null;
        return (
            <div className={classOf(styles.variantCell)} data-slot="variantCell" data-unset="" data-op-value={mark}>
                <span
                    className={classOf(styles.variantTrigger)}
                    data-slot="variantTrigger"
                    data-variant-zone="tag"
                    data-unset=""
                    data-disabled={!editable ? "" : undefined}
                >
                    <span>{m.variantNotSet()}</span>
                    {editable && (
                        <span className={classOf(styles.variantCaret)} data-slot="variantCaret" aria-hidden="true">
                            <FontAwesomeIcon icon={faCaretDown} />
                        </span>
                    )}
                </span>
            </div>
        );
    }

    if (cell.type !== "Variant") return null;
    const active = variantCaseOf(kind, cell.value.tag);
    if (active === undefined) {
        return (
            <span className={classOf(sheetStyles.cellText)} data-op-value={mark} data-slot="cellText">
                {cell.value.tag}
            </span>
        );
    }

    const triggerLabel = getSomeorUndefined(active.short) ?? active.label;
    const tone = getSomeorUndefined(active.tone)?.type;
    const sub = active.subcell;
    const hasValue = sub.type !== "empty";
    const val = cell.value.value;
    const isEmptyVal = val.type === "Null";
    const invalidText = variantInvalidText(cell);
    const isInvalidVal = invalidText !== undefined;

    let valueNode: ReactNode = null;
    if (hasValue) {
        if (isInvalidVal) {
            valueNode = (
                <span className={classOf(sheetStyles.cellText)} data-slot="cellText">
                    {invalidText}
                </span>
            );
        } else if (sub.type === "form") {
            const summary = val.type === "Blob"
                ? variantFormSummary(kind, active, val.value, rowCells, wireCtx)
                : "";
            const emptySummary = stringEqual(summary, "");
            valueNode = (
                <>
                    <span className={classOf(emptySummary ? sheetStyles.cellGhost : sheetStyles.cellMono)} data-slot="cellMono">
                        {emptySummary ? m.variantSet() : summary}
                    </span>
                    {editable && (
                        <span className={classOf(styles.variantEditIcon)} data-slot="variantEditIcon" aria-hidden="true">
                            <FontAwesomeIcon icon={faSliders} />
                        </span>
                    )}
                </>
            );
        } else if (sub.type === "calculated") {
            const subMeta = subcellMetaOf(meta, active);
            const subCell = variantValueToCell(val);
            const subUnit = unitOf(subMeta, driverKey);
            const text = isEmptyVal ? "" : formatCalculatedCell(subCell, sub.value, words, subUnit, true);
            const emptyCalc = stringEqual(text, "");
            const valueStyle = emptyCalc
                ? sheetStyles.cellGhost
                : (isCalculatedMono(sub.value) ? sheetStyles.cellMono : sheetStyles.cellText);
            const valueSlot = emptyCalc
                ? "cellGhost"
                : (isCalculatedMono(sub.value) ? "cellMono" : "cellText");
            valueNode = (
                <>
                    <span className={classOf(valueStyle)} data-slot={valueSlot}>
                        {emptyCalc ? m.calculatedEmpty() : text}
                    </span>
                    {editable && (
                        <span className={classOf(styles.variantEditIcon)} data-slot="variantEditIcon" aria-hidden="true">
                            <FontAwesomeIcon icon={faCalculator} />
                        </span>
                    )}
                </>
            );
        } else {
            const subMeta = subcellMetaOf(meta, active);
            const subCell = variantValueToCell(val);
            const recordNode = renderRecordSubcell?.(subMeta, subCell, active);
            if (recordNode !== undefined) {
                valueNode = recordNode;
            } else if (isEmptyVal) {
                valueNode = <span className={classOf(sheetStyles.cellGhost)} data-slot="cellGhost">—</span>;
            } else {
                const subMember = subMeta.register !== undefined && subCell.type === "String"
                    ? resolveMember(registers, subMeta.register, subCell.value)
                    : undefined;
                const subUnit = sub.type === "quantity" ? unitOf(subMeta, driverKey) : undefined;
                valueNode = (
                    <SheetCellContent
                        styles={sheetStyles}
                        meta={subMeta}
                        cell={subCell}
                        rowBlank={false}
                        unit={subUnit}
                        member={subMember}
                        ghost={undefined}
                        link={sub.type === "link" || sub.type === "set" ? linkCtx?.(row, subMeta) : undefined}
                        marked={marked}
                    />
                );
            }
        }
    }

    const isStep = variantSubcellStepsInPlace(sub);
    const cellStyle = { "--variant-tag-w": variantTagWidth(kind, editable) } as CSSProperties;

    return (
        <div
            className={classOf(styles.variantCell)}
            style={cellStyle}
            data-slot="variantCell"
            data-tag={active.case}
            data-subcell={sub.type}
            data-op-value={mark}
        >
            <span
                className={classOf(styles.variantTrigger)}
                data-slot="variantTrigger"
                data-variant-zone="tag"
                data-tone={tone}
                data-disabled={!editable ? "" : undefined}
                title={active.label}
            >
                <span className={classOf(styles.variantTriggerLabel)} data-slot="variantTriggerLabel">
                    {tone !== undefined && (
                        <span className={classOf(styles.variantDot)} data-slot="variantDot" data-tone={tone} aria-hidden="true" />
                    )}
                    <span>{triggerLabel}</span>
                </span>
                {editable && (
                    <span className={classOf(styles.variantCaret)} data-slot="variantCaret" aria-hidden="true">
                        <FontAwesomeIcon icon={faCaretDown} />
                    </span>
                )}
            </span>
            {hasValue && (
                <>
                    <span className={classOf(styles.variantSep)} data-slot="variantSep" aria-hidden="true" />
                    <div
                        className={classOf(styles.variantValue)}
                        data-slot="variantValue"
                        data-variant-zone="value"
                        data-form={sub.type === "form" || sub.type === "calculated" ? "" : undefined}
                        data-step={isStep ? "" : undefined}
                        data-step-value={isStep ? "" : undefined}
                        data-empty={isEmptyVal ? "" : undefined}
                        data-invalid={isInvalidVal ? "" : undefined}
                    >
                        {valueNode}
                    </div>
                </>
            )}
        </div>
    );
});
