/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The clipboard matrix (B§10): copy is tab-separated — dates `d/m/yyyy`,
 * numbers bare with the viewer's decimal separator (`1234,5` in German, what
 * a spreadsheet in that language reads, #852), a series its numbers so, between
 * separators that are never the decimal one (`12, 14.5`, `12; 14,5` in German —
 * a Record's trace and sparkline cells, east-workspace#1726), a link cell as TWO
 * columns (From, To) printed through the grammar; paste lands at the selection, each
 * cell parsed by its kind — a stamped or read-only column's left as it was,
 * and said so — a link column consuming two clipboard cells.
 *
 * @packageDocumentation
 */

import type { Formatters } from "@elaraai/east-ui-components";
import { formatDateClipboard } from "./parse/date.js";
import { formatNumberBare } from "./parse/quantity.js";
import { linkHalvesText } from "./parse/index.js";
import { seriesText, type SheetColumnMeta } from "./model.js";
import { variantExportText } from "./variant.js";
import type { SheetCellValue } from "./values.js";

/**
 * A cell's clipboard text — one column, or two for a link.
 *
 * @param cell - The cell
 * @param meta - Its column
 * @param words - The viewer's formatters (a number's decimal separator)
 * @returns The clipboard cells
 */
export function exportCell(cell: SheetCellValue | undefined, meta: SheetColumnMeta, words: Formatters): string[] {
    if (meta.kind === "variant") return [variantExportText(cell, meta, words)];
    if (meta.kind === "link" || meta.kind === "set") {
        if (cell === undefined || cell.type !== "Link") return meta.kind === "link" ? ["", ""] : [""];
        const [from, to] = linkHalvesText(cell.value);
        return meta.kind === "link" ? [from, to] : [to];
    }
    if (cell === undefined || cell.type === "Null") return [""];
    switch (cell.type) {
        case "DateTime": return [formatDateClipboard(cell.value)];
        case "Float": return [formatNumberBare(cell.value, words)];
        case "Integer": return [String(cell.value)];
        case "Invalid":
        case "String": return [cell.value];
        case "Boolean": return [String(cell.value)];
        case "Link": return [linkHalvesText(cell.value).join(" > ")];
        case "Series": return [seriesText(cell.value, words)];
    }
    return [""];
}

/**
 * A block of cells as tab-separated lines; `skipRow` leaves rows out (a
 * group's band, #740 G9).
 *
 * @param cellAt - The cell at a row and column
 * @param columns - The columns
 * @param rect - The block
 * @param words - The viewer's formatters (a number's decimal separator)
 * @param skipRow - Rows to leave out
 * @returns The clipboard text
 */
export function exportMatrix(
    cellAt: (r: number, c: number) => SheetCellValue | undefined,
    columns: readonly SheetColumnMeta[],
    rect: { r0: number; r1: number; c0: number; c1: number },
    words: Formatters,
    skipRow?: (r: number) => boolean,
): string {
    const lines: string[] = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
        if (skipRow?.(r) === true) continue;
        const cells: string[] = [];
        for (let c = rect.c0; c <= rect.c1; c++) {
            const meta = columns[c];
            if (meta === undefined) continue;
            for (const text of exportCell(cellAt(r, c), meta, words)) cells.push(text);
        }
        lines.push(cells.join("\t"));
    }
    return lines.join("\n");
}

/** Clipboard text to a matrix of cells (a trailing newline drops). */
export function parseMatrix(text: string): string[][] {
    return text.replace(/\r/g, "").split("\n")
        .filter((x, i, a) => !(i === a.length - 1 && x === ""))
        .map((x) => x.split("\t"));
}

/** Two clipboard columns (From, To) become one link text — a lone cell is taken as typed. */
export function joinHalves(a: string, b: string | undefined): string {
    const A = a.trim();
    const B = (b ?? "").trim();
    if (b === undefined) return A;
    if (A === "") return B;
    if (B === "") return /\s*(?:->|=>|→|>)\s*|\s+[-–]\s+/.test(A) ? A : `${A} >`;
    return `${A} > ${B}`;
}

/** One pasted cell, resolved against the column it lands on. */
export interface PastedCell {
    /** Row offset from the paste anchor. */
    dr: number;
    /** The column index. */
    c: number;
    /** The text to parse. */
    text: string;
}

/**
 * Lay a clipboard matrix over the columns from an anchor column: a link
 * column consumes two cells. A stamped or read-only column's cell is laid
 * too: the paste leaves it as it was, and says why (#1585).
 */
export function layoutPaste(matrix: readonly (readonly string[])[], columns: readonly SheetColumnMeta[], c0: number): { cells: PastedCell[]; width: number } {
    const cells: PastedCell[] = [];
    let width = 1;
    matrix.forEach((line, dr) => {
        let k = 0;
        let c = c0;
        while (k < line.length && c < columns.length) {
            const meta = columns[c]!;
            let text = line[k++] ?? "";
            if (meta.kind === "link") text = joinHalves(text, k < line.length ? line[k++] : undefined);
            cells.push({ dr, c, text });
            c++;
        }
        width = Math.max(width, c - c0);
    });
    return { cells, width };
}
