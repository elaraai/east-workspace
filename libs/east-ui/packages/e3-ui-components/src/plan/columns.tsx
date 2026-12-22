/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The columns a host sets between a row's name and its plot: each a title in
 * the ruler, a width, and what it draws for a row.
 *
 * They are the React component's alone (`EastChakraPlan`'s `columns`): the
 * Plan's payload carries none, so a Plan authored in East draws as it always
 * has. They stand inside the gutter's one track, after the name's cell, so the
 * rows' template, the plot and the links beside them know only a wider gutter
 * — and with no column the name's cell is that track, as it is without them.
 *
 * Every row but a group's band, a run of rows not read and a focus's strips
 * draws them. The narrow layout's cards draw none.
 *
 * @packageDocumentation
 */

import { createContext, useContext, type ReactNode } from "react";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import type { PlanRowValue } from "./model.js";

type Styles = Record<string, Record<string, unknown>>;

/** A column a host sets beside the rows' names. */
export interface PlanColumn {
    /** The column's identity among the Plan's columns. */
    readonly key: string;
    /** Its title, in the ruler. */
    readonly title: string;
    /** Its width, in px. */
    readonly width: number;
    /** Which side its title and its cells stand at; left out, its start. */
    readonly align?: "start" | "end" | undefined;
    /** What it draws for a row; nothing for `null`. */
    readonly cell: (row: PlanRowValue) => ReactNode;
}

/** No columns: a Plan's gutter is its rows' names alone. */
export const NO_PLAN_COLUMNS: readonly PlanColumn[] = [];

/**
 * The room the columns take of the gutter.
 *
 * @param columns - The columns
 * @returns Their widths together, in px
 */
export function planColumnsWidth(columns: readonly PlanColumn[]): number {
    return columns.reduce((sum, column) => sum + column.width, 0);
}

/** The columns every row draws, given once by the canvas. */
export const PlanColumnsContext = createContext<readonly PlanColumn[]>(NO_PLAN_COLUMNS);

/** The gutter's track with columns: its name's cell, then theirs. */
function ColumnsGutter({ styles, columns, children, cells }: {
    styles: Styles; columns: readonly PlanColumn[]; children: ReactNode; cells: ReactNode;
}) {
    const slot = useSlotClass();
    return (
        <div className={slot(styles.columnsGutter)} role="presentation" data-plan-columns=""
            style={{ gridTemplateColumns: `minmax(0, 1fr) ${planColumnsWidth(columns)}px` }}>
            {children}
            {cells}
        </div>
    );
}

/**
 * A row's gutter: its name's cell and, where the Plan has columns, the row's cell of each.
 *
 * @param props.styles - The Plan's slot styles
 * @param props.row - The row
 * @param props.height - How tall its cells are, in px: the row, or the band an expanded row keeps for its own marks
 * @param props.strip - Whether the row is a focus's strip, which draws none
 * @param props.children - The name's cell
 * @returns The name's cell alone where the Plan has no columns
 */
export function PlanRowGutter({ styles, row, height, strip, children }: {
    styles: Styles; row: PlanRowValue; height: number; strip: boolean; children: ReactNode;
}) {
    const columns = useContext(PlanColumnsContext);
    const slot = useSlotClass();
    if (columns.length === 0 || strip) return <>{children}</>;
    return (
        <ColumnsGutter styles={styles} columns={columns} cells={(
            <div className={slot(styles.columnsCells)} role="presentation" style={{ height: `${height}px` }}>
                {columns.map((column) => (
                    <div key={column.key} className={slot(styles.columnCell)} role="gridcell" data-plan-column={column.key}
                        data-align={column.align} style={{ width: `${column.width}px` }}>
                        {column.cell(row)}
                    </div>
                ))}
            </div>
        )}>
            {children}
        </ColumnsGutter>
    );
}

/**
 * The ruler's gutter: its caption and, where the Plan has columns, each one's title.
 *
 * @param props.styles - The Plan's slot styles
 * @param props.children - The caption
 * @returns The caption alone where the Plan has no columns
 */
export function PlanRulerGutter({ styles, children }: { styles: Styles; children: ReactNode }) {
    const columns = useContext(PlanColumnsContext);
    const slot = useSlotClass();
    if (columns.length === 0) return <>{children}</>;
    return (
        <ColumnsGutter styles={styles} columns={columns} cells={(
            <div className={slot(styles.columnsCells)}>
                {columns.map((column) => (
                    <div key={column.key} className={slot(styles.columnTitle)} data-plan-column-title={column.key}
                        data-align={column.align} style={{ width: `${column.width}px` }}>
                        {column.title}
                    </div>
                ))}
            </div>
        )}>
            {children}
        </ColumnsGutter>
    );
}
