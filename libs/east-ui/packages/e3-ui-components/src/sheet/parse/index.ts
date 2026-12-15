/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Parse / print dispatch by column kind (`Sheet Spec.md` §6): typed text to
 * a wire cell, and a cell back to its edit form. A custom kind calls the
 * factory's compiled East pair; the register kinds resolve through the
 * scored candidates — a member named whole by its key, an alias or its label,
 * else the top candidate — and keep the typed text where nothing matches; a
 * closed register's non-match (an enum's, a person's, a cycle's) remains
 * invalid. A register member opens for editing in the words its cell shows.
 *
 * @packageDocumentation
 */

import { variant } from "@elaraai/east";
import type { Formatters } from "@elaraai/east-ui-components";
import { parseDate, formatWhenEdit, type WhenLevel } from "./date.js";
import { parseQuantity, formatNumberBare } from "./quantity.js";
import { candidateFor, type CandidateContext } from "../candidates.js";
import { cellText, memberLabel, printLinkText, type SheetColumnMeta } from "../model.js";
import { parseLinkText, type LinkVocabulary } from "../link/grammar.js";
import { booleanOf } from "../steps.js";
import { parseVariantText } from "../variant.js";
import type { SheetCellValue, SheetContextValue, SheetLinkValue, SheetRegisterMemberValue } from "../values.js";

/** The outcome of parsing an editor buffer. */
export type ParseOutcome =
    /** An empty buffer — the blank cell. */
    | { kind: "blank" }
    /** A recognised value. */
    | { kind: "cell"; cell: SheetCellValue }
    /** Unrecognised — retained as invalid draft text at the gesture boundary. */
    | { kind: "unrecognised" };

/** What a parse may need beside the text and the column. */
export interface ParseContext extends CandidateContext {
    /** The viewer's formatters — a number reads with their separators, as the cells print (#852). */
    words: Formatters;
    /** Today, UTC midnight. */
    today: Date;
    /** The base column's date for a date column with `base`, when the row holds one. */
    baseDate?: Date | undefined;
    /** The wire copilot context for a custom kind's `parse`. */
    wireContext?: SheetContextValue | undefined;
    /** A link / set column's vocabulary — the grammar resolves against it. */
    linkVocab?: LinkVocabulary | undefined;
    /** The cell's current value (used by variant columns so plain-value paste parses under the active tag). */
    currentCell?: SheetCellValue | undefined;
}

/** A cell of one arm — built through `variant()`, so it carries the brand the encoder needs. */
export function cellOf(tag: "Null", value: null): SheetCellValue;
export function cellOf(tag: "Boolean", value: boolean): SheetCellValue;
export function cellOf(tag: "String", value: string): SheetCellValue;
export function cellOf(tag: "Float", value: number): SheetCellValue;
export function cellOf(tag: "Integer", value: bigint): SheetCellValue;
export function cellOf(tag: "DateTime", value: Date): SheetCellValue;
export function cellOf(tag: "Link", value: SheetLinkValue): SheetCellValue;
export function cellOf(tag: string, value: unknown): SheetCellValue {
    return variant(tag, value) as SheetCellValue;
}

/** Parse the editor buffer for a column. */
export function parseCell(meta: SheetColumnMeta, text: string, ctx: ParseContext): ParseOutcome {
    const trimmed = text.trim();
    switch (meta.kind) {
        case "text":
        case "stamped":
        case "title":
            return trimmed === "" ? { kind: "blank" } : { kind: "cell", cell: cellOf("String", text) };
        case "date": {
            const d = parseDate(text, { today: ctx.today, base: ctx.baseDate });
            if (d === undefined) return { kind: "blank" };
            if (d === null) return { kind: "unrecognised" };
            return { kind: "cell", cell: cellOf("DateTime", d) };
        }
        case "quantity": {
            const n = parseQuantity(text, ctx.words.separators);
            if (n === undefined) return { kind: "blank" };
            if (n === null) return { kind: "unrecognised" };
            return { kind: "cell", cell: cellOf("Float", n) };
        }
        case "integer": {
            const n = parseQuantity(text, ctx.words.separators);
            if (n === undefined) return { kind: "blank" };
            if (n === null || !Number.isSafeInteger(n)) return { kind: "unrecognised" };
            return { kind: "cell", cell: cellOf("Integer", BigInt(n)) };
        }
        case "lookup":
        case "reference": {
            // An open register: the member the text names, else its best match, else the text as typed.
            if (trimmed === "") return { kind: "blank" };
            return { kind: "cell", cell: cellOf("String", candidateFor(meta, text, ctx)?.key ?? trimmed) };
        }
        case "enum":
        case "person":
        case "cycle": {
            // A closed register: the member the text names, else its best match; an unmatched text stays invalid draft text.
            if (trimmed === "") return { kind: "blank" };
            const pick = candidateFor(meta, text, ctx);
            return pick === undefined ? { kind: "unrecognised" } : { kind: "cell", cell: cellOf("String", pick.key) };
        }
        case "toggle":
        case "boolean": {
            if (trimmed === "") return { kind: "blank" };
            const on = booleanOf(meta, trimmed);
            return on === undefined ? { kind: "unrecognised" } : { kind: "cell", cell: cellOf("Boolean", on) };
        }
        case "set":
        case "link": {
            if (trimmed === "") return { kind: "blank" };
            // The grammar against the column's register; entry is never blocked —
            // without a vocabulary the text is kept as a text member.
            const link: SheetLinkValue = ctx.linkVocab !== undefined
                ? parseLinkText(trimmed, ctx.linkVocab)
                : { from: [], to: [variant("text", trimmed)] };
            if (meta.kind === "set" && link.from.length > 0) {
                return { kind: "cell", cell: cellOf("Link", { from: [], to: [...link.from, ...link.to] }) };
            }
            if (link.from.length === 0 && link.to.length === 0) return { kind: "blank" };
            return { kind: "cell", cell: cellOf("Link", link) };
        }
        case "custom": {
            if (trimmed === "") return { kind: "blank" };
            if (meta.customParse === undefined || ctx.wireContext === undefined) return { kind: "unrecognised" };
            try {
                const out = meta.customParse(text, ctx.wireContext);
                if (out.type !== "some") return { kind: "unrecognised" };
                return { kind: "cell", cell: out.value };
            } catch (err) {
                // Fail-open: a throwing parse reads as unrecognised, never a stuck editor.
                console.error(`[Sheet] custom parse failed on column "${meta.key}":`, err);
                return { kind: "unrecognised" };
            }
        }
        case "variant":
            return parseVariantText(meta, text, ctx.currentCell, ctx);
        case "calculated":
            return trimmed === "" ? { kind: "blank" } : { kind: "unrecognised" };
    }
    return { kind: "unrecognised" };
}

/**
 * A cell's EDIT form — what the editor opens with: a register member in the
 * words its cell shows, its label (#1536); dates `17/11/26`, numbers bare
 * with the viewer's decimal separator (`1234,5` in German — the grammar reads
 * it back, #852); a date at the time level, or one carrying a time of day,
 * keeps it (`17/11/26 19:00`).
 *
 * @param cell - The cell
 * @param meta - Its column
 * @param words - The viewer's formatters
 * @param level - A date column's level for the row
 * @param member - The register member the cell holds the key of, where it holds one
 * @returns The text
 */
export function editText(cell: SheetCellValue | undefined, meta: SheetColumnMeta, words: Formatters, level?: WhenLevel, member?: SheetRegisterMemberValue): string {
    if (cell === undefined || cell.type === "Null") return "";
    switch (cell.type) {
        case "DateTime": return formatWhenEdit(cell.value, level);
        case "Float": return formatNumberBare(cell.value, words);
        case "Integer": return String(cell.value);
        case "Invalid": return cell.value;
        case "String": return member !== undefined && member.label !== "" ? member.label : cell.value;
        case "Boolean": return cellText(cell, meta, words);
        case "Link": return printLinkText(cell.value);
    }
    return cellText(cell, meta, words);
}

/** The labels of a link's members, for the clipboard's two-column form. */
export function linkHalvesText(link: SheetLinkValue): [string, string] {
    return [link.from.map(memberLabel).join(", "), link.to.map(memberLabel).join(", ")];
}
