/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pure model, codec, parsing, printing, and inspector helpers for variant
 * columns (`Sheet.column.variant` / `Record.column.variant`,
 * east-workspace#1955).
 *
 * Zero React, zero DOM — shared by `VariantCell`, `VariantEditor`, `model.ts`,
 * `clipboard.ts`, `parse/index.ts`, `record/cells.tsx`, and `inspector.tsx`.
 *
 * @packageDocumentation
 */

import {
    BooleanType,
    NullType,
    OptionType,
    StringType,
    decodeBeast2For,
    encodeBeast2For,
    equalFor,
    fromEastTypeValue,
    isTypeEqual,
    isVariant,
    none,
    parseFor,
    printFor,
    some,
    toEastTypeValue,
    variant,
    type EastType,
    type ValueTypeOf,
    type option,
} from "@elaraai/east";
import type { FieldEditorValue, FieldSpecValue } from "@elaraai/east-ui/internal";
import { Sheet } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined, type Formatters } from "@elaraai/east-ui-components";
import { NULL_CELL, cellText, printLinkText, resolveMember, type SheetColumnMeta, type SheetRegisterIndex } from "./model.js";
import { stepCell } from "./steps.js";
import type { SheetCellValue, SheetColumnKindValue, SheetContextValue, SheetLinkValue } from "./values.js";
import { formatDateClipboard } from "./parse/date.js";
import { formatNumberBare } from "./parse/quantity.js";
import { linkHalvesText, parseCell, type ParseContext, type ParseOutcome } from "./parse/index.js";
import { optionPayload } from "../query/steps/shape.js";

const stringEqual = equalFor(StringType);

/** Decoded `SheetVariantKindType`. */
export type SheetVariantKindValue = ValueTypeOf<typeof Sheet.Types.VariantKind>;
/** Decoded `SheetVariantCaseType`. */
export type SheetVariantCaseValue = ValueTypeOf<typeof Sheet.Types.VariantCase>;
/** Decoded `SheetVariantSubcellType`. */
export type SheetVariantSubcellValue = ValueTypeOf<typeof Sheet.Types.VariantSubcell>;
/** Decoded `SheetVariantCellType`. */
export type SheetVariantCellValue = ValueTypeOf<typeof Sheet.Types.VariantCell>;
/** Decoded `SheetVariantValueType`. */
export type SheetVariantValueValue = ValueTypeOf<typeof Sheet.Types.VariantValue>;

/** Read the decoded variant kind from a column meta, or `undefined` if not a variant column. */
export function variantKindOf(meta: Pick<SheetColumnMeta, "raw"> | undefined): SheetVariantKindValue | undefined {
    if (meta === undefined || meta.raw.kind.type !== "variant") return undefined;
    return meta.raw.kind.value;
}

/** Look up one case of a variant kind by tag name. */
export function variantCaseOf(kind: SheetVariantKindValue, tag: string): SheetVariantCaseValue | undefined {
    return kind.cases.find((c) => stringEqual(c.case, tag));
}

/**
 * Resolve the consistent CSS width of the tag select rail for a variant column:
 * - Author-supplied `kind.tagWidth` (e.g. `"84px"`) when provided;
 * - Otherwise auto-sized from the widest case's `short ?? label` (in `ch`,
 *   accounting for valence dot + caret + gaps + horizontal padding) so every
 *   row's divider and value subcell align vertically down the column.
 */
export function variantTagWidth(kind: SheetVariantKindValue, editable: boolean): string {
    const explicit = getSomeorUndefined(kind.tagWidth);
    if (explicit !== undefined && explicit.trim() !== "") return explicit;
    let maxChars = 0;
    let anyDot = false;
    for (const c of kind.cases) {
        const text = getSomeorUndefined(c.short) ?? c.label;
        if (text.length > maxChars) maxChars = text.length;
        if (getSomeorUndefined(c.tone) !== undefined) anyDot = true;
    }
    // Mono label.sm (10px) char width + 2px border + 10px inline padding + optional 6px dot (+5px gap) + optional 8px caret (+5px gap) + 4px breathing room.
    const chromePx = 16 + (anyDot ? 11 : 0) + (editable ? 13 : 0);
    return `calc(${Math.max(1, maxChars)}ch + ${chromePx}px)`;
}

/** Whether a variant cell is a non-`empty` case whose subcell value is currently unset (`Null`). */
export function variantSubcellIsBlank(kind: SheetVariantKindValue | undefined, cell: SheetCellValue | undefined): boolean {
    if (kind === undefined || cell?.type !== "Variant") return false;
    const c = variantCaseOf(kind, cell.value.tag);
    return c !== undefined && c.subcell.type !== "empty" && cell.value.value.type === "Null";
}

/** Return the invalid draft text of a variant cell whose subcell failed to parse, or `undefined`. */
export function variantInvalidText(cell: SheetCellValue | undefined): string | undefined {
    return cell?.type === "Variant" && cell.value.value.type === "Invalid" ? cell.value.value.value : undefined;
}

/** Whether a variant cell holds unparseable subcell text (`Invalid`). */
export function variantSubcellIsInvalid(cell: SheetCellValue | undefined): boolean {
    return variantInvalidText(cell) !== undefined;
}

/** Whether a variant subcell steps in place on click (`boolean`, `toggle`, `cycle`). */
export function variantSubcellStepsInPlace(subcell: SheetVariantSubcellValue): boolean {
    return subcell.type === "boolean" || subcell.type === "toggle" || subcell.type === "cycle";
}

/**
 * A variant cell after a step of its value part, where that part steps in place (`boolean`, `toggle`, `cycle`): the
 * grid's own step of a cell of the subcell's kind ({@link stepCell}) — a cycle's next member in its register's order, a
 * toggle's or a boolean's other state — the case kept. What a press on the value, Space on it in the editor, and the
 * machine's `stepPartAt` all take.
 *
 * @param meta - The variant column
 * @param cell - The cell as it stands
 * @param registers - The registers
 * @param step - The next state (`1`) or the one before (`-1`)
 * @returns The cell after the step; `undefined` where its value part does not step
 */
export function stepVariantPart(meta: SheetColumnMeta | undefined, cell: SheetCellValue | undefined, registers: SheetRegisterIndex, step: 1 | -1): SheetCellValue | undefined {
    const kind = variantKindOf(meta);
    if (meta === undefined || kind === undefined || cell?.type !== "Variant") return undefined;
    const c = variantCaseOf(kind, cell.value.tag);
    if (c === undefined || !variantSubcellStepsInPlace(c.subcell)) return undefined;
    const next = stepCell(subcellMetaOf(meta, c), variantValueToCell(cell.value.value), registers, step);
    return next === undefined ? undefined : variant("Variant", { tag: c.case, value: cellToVariantValue(next) });
}

/**
 * The case a step from `tag` lands on, in the cases' order — `Not set` (`undefined`) before the first where the column
 * is optional — round from either end; a tag the cases do not hold steps to the first.
 *
 * @param kind - The variant kind
 * @param tag - The case the cell is on; `undefined` for `Not set`
 * @param dir - The next case (`1`) or the one before (`-1`)
 * @returns The case stepped to; `undefined` for `Not set`
 */
export function nextVariantTag(kind: SheetVariantKindValue, tag: string | undefined, dir: 1 | -1): string | undefined {
    const tags: (string | undefined)[] = kind.optional ? [undefined, ...kind.cases.map((c) => c.case)] : kind.cases.map((c) => c.case);
    if (tags.length === 0) return undefined;
    const at = tags.findIndex((t) => (t === undefined || tag === undefined ? t === tag : stringEqual(t, tag)));
    return tags[at < 0 ? 0 : (at + dir + tags.length) % tags.length];
}

/**
 * A variant cell stepped to its next or previous case (⌥↓ / ⌥↑, {@link nextVariantTag}), its value as a pick of that
 * case seeds it ({@link seedCaseValue}); empty on `Not set`.
 *
 * @param meta - The variant column
 * @param cell - The cell as it stands
 * @param dir - The next case (`1`) or the one before (`-1`)
 * @param wireCtx - The row's context, for a case's `defaultFn`
 * @returns The cell on the case stepped to; `undefined` for a column that is no variant's, or has no cases
 */
export function stepVariantCase(meta: SheetColumnMeta | undefined, cell: SheetCellValue | undefined, dir: 1 | -1, wireCtx: SheetContextValue | undefined): SheetCellValue | undefined {
    const kind = variantKindOf(meta);
    if (kind === undefined || kind.cases.length === 0) return undefined;
    const next = nextVariantTag(kind, cell?.type === "Variant" ? cell.value.tag : undefined, dir);
    const c = next === undefined ? undefined : variantCaseOf(kind, next);
    return c === undefined ? NULL_CELL : variant("Variant", { tag: c.case, value: seedCaseValue(c, wireCtx) });
}

/** Convert a `SheetVariantValueValue` to a `SheetCellValue` so standard cell renderers/parsers can read it directly. */
export function variantValueToCell(val: SheetVariantValueValue): SheetCellValue {
    switch (val.type) {
        case "Invalid":  return variant("Invalid", val.value);
        case "Null":     return NULL_CELL;
        case "Boolean":  return variant("Boolean", val.value);
        case "Integer":  return variant("Integer", val.value);
        case "Float":    return variant("Float", val.value);
        case "String":   return variant("String", val.value);
        case "DateTime": return variant("DateTime", val.value);
        case "Link":     return variant("Link", val.value);
        case "Blob":     return NULL_CELL;
    }
}

/** Convert a standard `SheetCellValue` back into a `SheetVariantValueValue`. */
export function cellToVariantValue(cell: SheetCellValue): SheetVariantValueValue {
    switch (cell.type) {
        case "Invalid":  return variant("Invalid", cell.value);
        case "Null":     return variant("Null", null);
        case "Boolean":  return variant("Boolean", cell.value);
        case "Integer":  return variant("Integer", cell.value);
        case "Float":    return variant("Float", cell.value);
        case "String":   return variant("String", cell.value);
        case "DateTime": return variant("DateTime", cell.value);
        case "Link":     return variant("Link", cell.value);
        default:         return variant("Null", null);
    }
}

/** Convert a `SheetVariantSubcellValue` into the matching `SheetColumnKindValue` (for synthetic `SheetColumnMeta`). */
function subcellToColumnKind(sub: SheetVariantSubcellValue): SheetColumnKindValue {
    switch (sub.type) {
        case "text":      return variant("text", null);
        case "integer":   return variant("integer", null);
        case "quantity":  return variant("quantity", sub.value);
        case "date":      return variant("date", { base: sub.value.base, format: sub.value.format, level: none, actual: none });
        case "reference": return variant("reference", sub.value);
        case "enum":      return variant("enum", sub.value);
        case "set":       return variant("set", sub.value);
        case "link":      return variant("link", sub.value);
        case "custom":    return variant("custom", sub.value);
        case "calculated": return variant("calculated", sub.value);
        case "boolean":   return variant("boolean", null);
        case "toggle":    return variant("toggle", sub.value);
        case "cycle":     return variant("cycle", sub.value);
        case "person":    return variant("person", sub.value);
        default:          return variant("text", null);
    }
}

/**
 * Synthesize a `SheetColumnMeta` for a variant case's conditional subcell so
 * `SheetCellContent`, `recordCell`, `parseCell`, `editText`, `candidateList`,
 * and `SheetEditor` work directly on the subcell with zero reimplementation.
 */
export function subcellMetaOf(parent: SheetColumnMeta, c: SheetVariantCaseValue): SheetColumnMeta {
    const sub = c.subcell;
    const colKind = subcellToColumnKind(sub);
    const register = sub.type === "reference" || sub.type === "enum" || sub.type === "set" || sub.type === "link"
        || sub.type === "person" || sub.type === "cycle"
        ? sub.value.register
        : undefined;
    const optFn = sub.type === "enum" || sub.type === "link" ? getSomeorUndefined(sub.value.options) : undefined;
    const options = optFn === undefined
        ? undefined
        : (ctx: SheetContextValue) => getSomeorUndefined(optFn(ctx));
    return {
        key: `${parent.key}.${c.case}`,
        header: c.label,
        sub: undefined,
        width: parent.width,
        kind: colKind.type,
        editable: parent.editable,
        register,
        options,
        level: undefined,
        actual: undefined,
        detailCell: undefined,
        base: sub.type === "date" ? getSomeorUndefined(sub.value.base) : undefined,
        dateFormat: sub.type === "date" ? getSomeorUndefined(sub.value.format) : undefined,
        uom: sub.type === "quantity" || sub.type === "calculated" ? getSomeorUndefined(sub.value.uom) : undefined,
        unit: sub.type === "quantity" || sub.type === "calculated" ? getSomeorUndefined(sub.value.unit) : undefined,
        format: sub.type === "quantity" || sub.type === "calculated" ? getSomeorUndefined(sub.value.format) : undefined,
        states: sub.type === "toggle" ? { on: sub.value.on, off: sub.value.off } : undefined,
        owner: undefined,
        accepts: sub.type === "custom" ? sub.value.accepts : undefined,
        customParse: sub.type === "custom" ? sub.value.parse : undefined,
        customPrint: sub.type === "custom" ? sub.value.print : undefined,
        raw: {
            ...parent.raw,
            key: `${parent.key}.${c.case}`,
            header: c.label,
            kind: colKind,
            dataType: c.valueType,
            payloadType: c.valueType,
            // The case's value is no entry of the data the column is read from: a clear of it, or a step past its
            // last member, empties it only where its own type is optional (`clearEmpties`).
            from: none,
        },
    };
}

/** Auto-print a compact inline summary for a `Blob` (`StructType` or nested `VariantType`) payload when no custom `summary` is supplied. */
export function autoBlobSummary(c: SheetVariantCaseValue, bytes: Uint8Array, words?: Formatters): string {
    try {
        const valueType = fromEastTypeValue(c.valueType) as EastType;
        const payloadType = optionPayload(valueType) ?? valueType;
        const decoded = decodeBeast2For(payloadType)(bytes);
        if (payloadType.type === "Struct" && decoded !== null && typeof decoded === "object") {
            const fields = payloadType.fields as Record<string, EastType>;
            const parts: string[] = [];
            for (const [k, ft] of Object.entries(fields)) {
                const fv = (decoded as Record<string, unknown>)[k];
                const optInner = optionPayload(ft);
                if (optInner !== undefined) {
                    const someVal = getSomeorUndefined(fv as option<unknown>);
                    if (someVal !== undefined) parts.push(printCompact(optInner, someVal, words));
                } else {
                    parts.push(printCompact(ft, fv, words));
                }
            }
            return parts.filter((p) => !stringEqual(p, "")).join(" · ");
        }
        return printCompact(payloadType, decoded, words);
    } catch {
        return "";
    }
}

/** Print an East value compactly for an inline struct/nested-variant summary. */
function printCompact(type: EastType, value: unknown, words?: Formatters): string {
    if (value === null || value === undefined) return "";
    if (type.type === "String") return value as string;
    if (type.type === "Integer") return printFor(type)(value as never);
    if (type.type === "Float") return words !== undefined ? words.number(value as number) : printFor(type)(value as never);
    if (type.type === "Boolean") return printFor(BooleanType)(value as never);
    if (type.type === "Variant" && isVariant(value)) {
        const cases = type.cases as Record<string, EastType>;
        const innerT = cases[value.type];
        if (innerT === undefined || isTypeEqual(innerT, NullType)) return value.type;
        const innerText = printCompact(innerT, value.value, words);
        return stringEqual(innerText, "") ? value.type : `${value.type}: ${innerText}`;
    }
    try {
        return printFor(type)(value as never);
    } catch {
        return "";
    }
}

/**
 * Resolve the inline summary text for a `form` (`Blob`) variant case:
 * 1. Live `case.summary(bytes, wireCtx)` when available,
 * 2. Pre-projected `$summary:<key>` rule cell when available,
 * 3. Auto-printed field summary fallback.
 */
export function variantFormSummary(
    kind: SheetVariantKindValue,
    c: SheetVariantCaseValue,
    bytes: Uint8Array,
    rowCells?: ReadonlyMap<string, SheetCellValue>,
    wireCtx?: SheetContextValue,
    words?: Formatters,
): string {
    const liveSummary = getSomeorUndefined(c.summary);
    if (liveSummary !== undefined && wireCtx !== undefined) {
        try {
            const res = liveSummary(bytes, wireCtx);
            const text = getSomeorUndefined(res);
            if (text !== undefined && !stringEqual(text, "")) return text;
        } catch {
            // Fall through to pre-projected rule cell or auto summary.
        }
    }
    const summaryKey = getSomeorUndefined(kind.summary);
    if (summaryKey !== undefined && rowCells !== undefined) {
        const sumCell = rowCells.get(summaryKey);
        if (sumCell?.type === "String" && !stringEqual(sumCell.value, "")) return sumCell.value;
    }
    return autoBlobSummary(c, bytes, words);
}

/**
 * Display text for a variant cell (used in `cellText`, search, tooltips, and
 * copy fallbacks): `Label: value` (or `Label` for `NullType` cases).
 */
export function variantCellText(
    cell: SheetCellValue | undefined,
    meta: SheetColumnMeta,
    words: Formatters,
    rowCells?: ReadonlyMap<string, SheetCellValue>,
    registers?: SheetRegisterIndex,
    wireCtx?: SheetContextValue,
): string {
    if (cell === undefined || cell.type !== "Variant") return "";
    const kind = variantKindOf(meta);
    if (kind === undefined) return cell.value.tag;
    const c = variantCaseOf(kind, cell.value.tag);
    if (c === undefined) return cell.value.tag;
    const val = cell.value.value;
    if (c.subcell.type === "empty") return c.label;
    if (val.type === "Null") return c.label;
    if (val.type === "Invalid") return `${c.label}: ${val.value}`;
    if (val.type === "Blob") {
        const summary = variantFormSummary(kind, c, val.value, rowCells, wireCtx, words);
        return stringEqual(summary, "") ? c.label : `${c.label}: ${summary}`;
    }
    const subMeta = subcellMetaOf(meta, c);
    const subCell = variantValueToCell(val);
    if (subMeta.register !== undefined && subCell.type === "String" && registers !== undefined) {
        const member = resolveMember(registers, subMeta.register, subCell.value);
        if (member !== undefined && !stringEqual(member.label, "")) return `${c.label}: ${member.label}`;
    }
    const subText = cellText(subCell, subMeta, words);
    return stringEqual(subText, "") ? c.label : `${c.label}: ${subText}`;
}

/**
 * Clipboard copy text for a variant cell: `Label: value` using clipboard-safe
 * formatting (dates `d/m/yyyy`, bare numbers) so pasting back round-trips cleanly.
 */
export function variantExportText(cell: SheetCellValue | undefined, meta: SheetColumnMeta, words: Formatters): string {
    if (cell === undefined || cell.type !== "Variant") return "";
    const kind = variantKindOf(meta);
    if (kind === undefined) return cell.value.tag;
    const c = variantCaseOf(kind, cell.value.tag);
    if (c === undefined) return cell.value.tag;
    const val = cell.value.value;
    if (c.subcell.type === "empty" || val.type === "Null") return c.label;
    switch (val.type) {
        case "DateTime": return `${c.label}: ${formatDateClipboard(val.value)}`;
        case "Float":    return `${c.label}: ${formatNumberBare(val.value, words)}`;
        case "Integer":  return `${c.label}: ${printFor(c.valueType ? (optionPayload(fromEastTypeValue(c.valueType) as EastType) ?? fromEastTypeValue(c.valueType) as EastType) : StringType)(val.value as never)}`;
        case "Boolean":  return `${c.label}: ${c.subcell.type === "toggle" ? (val.value ? c.subcell.value.on : c.subcell.value.off) : printFor(BooleanType)(val.value)}`;
        case "Invalid":
        case "String":   return `${c.label}: ${val.value}`;
        case "Link":     return `${c.label}: ${linkHalvesText(val.value).join(" > ")}`;
        case "Blob": {
            const summary = autoBlobSummary(c, val.value, words);
            return stringEqual(summary, "") ? c.label : `${c.label}: ${summary}`;
        }
    }
}

/**
 * Match a typed or pasted tag token against a variant's cases by case name,
 * `label`, `short`, or `aliases` (case-insensitively).
 */
export function matchVariantTag(kind: SheetVariantKindValue, token: string): SheetVariantCaseValue | undefined {
    const q = token.trim().toLowerCase();
    if (q === "") return undefined;
    for (const c of kind.cases) {
        if (stringEqual(c.case.toLowerCase(), q)) return c;
    }
    for (const c of kind.cases) {
        if (stringEqual(c.label.toLowerCase(), q)) return c;
        const short = getSomeorUndefined(c.short);
        if (short !== undefined && stringEqual(short.toLowerCase(), q)) return c;
    }
    for (const c of kind.cases) {
        for (const alias of c.aliases) {
            if (stringEqual(alias.toLowerCase(), q)) return c;
        }
    }
    return undefined;
}

/**
 * Resolve the initial payload value when switching into `c`:
 * 1. Per-tag stash from the current open edit session (if present),
 * 2. Static `c.default` (if present),
 * 3. Dynamic `c.defaultFn(wireCtx)` (if present),
 * 4. `Null` (empty for `NullType`, incomplete/unset for non-`NullType`).
 */
export function seedCaseValue(
    c: SheetVariantCaseValue,
    wireCtx?: SheetContextValue,
    stash?: ReadonlyMap<string, SheetVariantValueValue>,
): SheetVariantValueValue {
    if (c.subcell.type === "empty") return variant("Null", null);
    const stashed = stash?.get(c.case);
    if (stashed !== undefined) return stashed;
    const stat = getSomeorUndefined(c.default);
    if (stat !== undefined) return stat;
    const dyn = getSomeorUndefined(c.defaultFn);
    if (dyn !== undefined && wireCtx !== undefined) {
        try {
            const res = getSomeorUndefined(dyn(wireCtx));
            if (res !== undefined) return res;
        } catch {
            // Fall through to unset.
        }
    }
    return variant("Null", null);
}

/**
 * Parse clipboard/typed text for a variant column:
 * - Blank text clears (`{ kind: "blank" }`).
 * - `"Not set"` when `kind.optional` clears (`{ kind: "blank" }`).
 * - `"tag: value"` matches `tag` against case name / `label` / `short` / `aliases`,
 *   then parses `value` against that case's subcell.
 * - Bare `"tag"` matches a `NullType` case directly, or switches to a non-`NullType`
 *   case seeded with its default (or `Null`).
 * - Plain value (not matching any tag) parses against the cell's active tag if present.
 */
export function parseVariantText(
    meta: SheetColumnMeta,
    text: string,
    currentCell: SheetCellValue | undefined,
    ctx: ParseContext,
): ParseOutcome {
    const kind = variantKindOf(meta);
    if (kind === undefined) return { kind: "unrecognised" };
    const trimmed = text.trim();
    if (trimmed === "") return { kind: "blank" };
    if (kind.optional && stringEqual(trimmed.toLowerCase(), "not set")) return { kind: "blank" };

    // 1. Check `tag: value` form.
    const colon = trimmed.indexOf(":");
    if (colon > 0) {
        const tagPart = trimmed.slice(0, colon).trim();
        const valPart = trimmed.slice(colon + 1).trim();
        const matched = matchVariantTag(kind, tagPart);
        if (matched !== undefined) {
            if (matched.subcell.type === "empty") {
                return { kind: "cell", cell: variant("Variant", { tag: matched.case, value: variant("Null", null) }) };
            }
            if (valPart === "") {
                return { kind: "cell", cell: variant("Variant", { tag: matched.case, value: seedCaseValue(matched, ctx.wireContext) }) };
            }
            if (matched.subcell.type === "form" || matched.subcell.type === "calculated") {
                return { kind: "cell", cell: variant("Variant", { tag: matched.case, value: variant("Invalid", valPart) }) };
            }
            const subMeta = subcellMetaOf(meta, matched);
            const outcome = parseCell(subMeta, valPart, ctx);
            if (outcome.kind === "cell") {
                return { kind: "cell", cell: variant("Variant", { tag: matched.case, value: cellToVariantValue(outcome.cell) }) };
            }
            if (outcome.kind === "blank") {
                return { kind: "cell", cell: variant("Variant", { tag: matched.case, value: variant("Null", null) }) };
            }
            return { kind: "cell", cell: variant("Variant", { tag: matched.case, value: variant("Invalid", valPart) }) };
        }
    }

    // 2. Check bare tag match (case name, label, short, alias).
    const bareTag = matchVariantTag(kind, trimmed);
    if (bareTag !== undefined) {
        return {
            kind: "cell",
            cell: variant("Variant", { tag: bareTag.case, value: seedCaseValue(bareTag, ctx.wireContext) }),
        };
    }

    // 3. Plain value parsed against the cell's active non-empty subcell tag.
    if (currentCell?.type === "Variant") {
        const active = variantCaseOf(kind, currentCell.value.tag);
        if (active !== undefined && active.subcell.type !== "empty" && active.subcell.type !== "form" && active.subcell.type !== "calculated") {
            const subMeta = subcellMetaOf(meta, active);
            const outcome = parseCell(subMeta, trimmed, ctx);
            if (outcome.kind === "cell") {
                return { kind: "cell", cell: variant("Variant", { tag: active.case, value: cellToVariantValue(outcome.cell) }) };
            }
            return { kind: "cell", cell: variant("Variant", { tag: active.case, value: variant("Invalid", trimmed) }) };
        }
    }

    return { kind: "unrecognised" };
}

// ============================================================================
// East value ↔ SheetCellValue conversion (inspector & `each` member lines)
// ============================================================================

/**
 * Decode a `Variant` (or `Null`) wire cell into its East runtime value
 * (`variant(tag, decoded)` or `some(...)`/`none` when `optional`), keeping
 * `variant(tag, undefined)` when a non-`NullType` subcell is currently unset so
 * `FieldForm` shows the chosen tag + empty input instead of snapping back.
 */
export function variantCellToEastValue(
    meta: SheetColumnMeta,
    cell: SheetCellValue | undefined,
    optional: boolean,
): unknown {
    const kind = variantKindOf(meta);
    if (kind === undefined || cell === undefined || cell.type !== "Variant") {
        return optional ? none : undefined;
    }
    const c = variantCaseOf(kind, cell.value.tag);
    if (c === undefined) return optional ? none : undefined;
    const valueType = fromEastTypeValue(c.valueType) as EastType;
    const innerOpt = optionPayload(valueType);
    const payloadType = innerOpt ?? valueType;
    const val = cell.value.value;
    let payload: unknown;
    let payloadSet = true;
    if (c.subcell.type === "empty") {
        payload = null;
    } else if (val.type === "Null") {
        if (innerOpt !== undefined) {
            payload = none;
            payloadSet = false;
        } else if (c.subcell.type === "link" && isTypeEqual(payloadType, StringType)) {
            payload = "";
        } else {
            payload = undefined;
            payloadSet = false;
        }
    } else if (val.type === "Invalid") {
        payload = undefined;
        payloadSet = false;
    } else if (val.type === "Blob") {
        try {
            payload = decodeBeast2For(payloadType)(val.value);
        } catch {
            payload = undefined;
            payloadSet = false;
        }
    } else if (c.subcell.type === "cycle" && payloadType.type === "Variant" && val.type === "String") {
        payload = variant(val.value, null);
    } else if (
        (c.subcell.type === "reference" || c.subcell.type === "enum" || c.subcell.type === "person" || c.subcell.type === "cycle")
        && !isTypeEqual(payloadType, StringType)
        && val.type === "String"
    ) {
        const parsed = parseFor(payloadType)(val.value);
        if (parsed.success) {
            payload = parsed.value;
        } else {
            payload = undefined;
            payloadSet = false;
        }
    } else if (c.subcell.type === "link" && isTypeEqual(payloadType, StringType) && val.type === "Link") {
        payload = printLinkText(val.value);
    } else {
        payload = val.value;
    }
    const wrapped = innerOpt !== undefined && payloadSet ? some(payload) : payload;
    // `variant(tag, undefined)` defaults `value` to `null` in TypeScript/JS; keep `undefined` explicitly so
    // `FieldForm` treats unset/invalid subcells as missing rather than `null` (which crashes numeric printers).
    const built = wrapped === undefined ? Object.assign(variant(c.case), { value: undefined }) : variant(c.case, wrapped);
    return optional ? some(built) : built;
}

/**
 * Encode an East runtime value (`variant(tag, payload)` or `Option<V>`) back
 * into a `SheetCellValue` (`Variant` or `NULL_CELL`), preserving the chosen tag
 * with `value: Null` when a subcell value is `undefined` (emptied in inspector).
 */
export function eastValueToVariantCell(
    meta: SheetColumnMeta,
    value: unknown,
    optional: boolean,
): SheetCellValue {
    const kind = variantKindOf(meta);
    if (kind === undefined) return NULL_CELL;
    const raw = optional ? getSomeorUndefined(value as option<unknown>) : value;
    if (raw === undefined || !isVariant(raw)) return NULL_CELL;
    const c = variantCaseOf(kind, raw.type);
    if (c === undefined) return NULL_CELL;
    if (c.subcell.type === "empty") {
        return variant("Variant", { tag: c.case, value: variant("Null", null) });
    }
    const valueType = fromEastTypeValue(c.valueType) as EastType;
    const innerOpt = optionPayload(valueType);
    const payloadType = innerOpt ?? valueType;
    const inner = innerOpt !== undefined ? getSomeorUndefined(raw.value as option<unknown>) : raw.value;
    if (inner === undefined || inner === null) {
        return variant("Variant", { tag: c.case, value: variant("Null", null) });
    }
    if (c.subcell.type === "form") {
        try {
            const bytes = encodeBeast2For(payloadType)(inner as never);
            return variant("Variant", { tag: c.case, value: variant("Blob", bytes) });
        } catch {
            return variant("Variant", { tag: c.case, value: variant("Null", null) });
        }
    }
    switch (c.subcell.type) {
        case "text":
            return variant("Variant", { tag: c.case, value: stringEqual(inner as string, "") ? variant("Null", null) : variant("String", inner as string) });
        case "reference":
        case "enum":
        case "person":
        case "cycle": {
            if (c.subcell.type === "cycle" && payloadType.type === "Variant" && isVariant(inner)) {
                return variant("Variant", { tag: c.case, value: variant("String", inner.type) });
            }
            if (!isTypeEqual(payloadType, StringType)) {
                return variant("Variant", { tag: c.case, value: variant("String", printFor(payloadType)(inner as never)) });
            }
            return variant("Variant", { tag: c.case, value: stringEqual(inner as string, "") ? variant("Null", null) : variant("String", inner as string) });
        }
        case "integer":
            return variant("Variant", { tag: c.case, value: variant("Integer", inner as bigint) });
        case "quantity":
            return variant("Variant", { tag: c.case, value: variant("Float", inner as number) });
        case "date":
            return variant("Variant", { tag: c.case, value: variant("DateTime", inner as Date) });
        case "boolean":
        case "toggle":
            return variant("Variant", { tag: c.case, value: variant("Boolean", inner as boolean) });
        case "set":
        case "link": {
            if (c.subcell.type === "link" && isTypeEqual(payloadType, StringType)) {
                const text = (inner as string).trim();
                return variant("Variant", {
                    tag: c.case,
                    value: stringEqual(text, "")
                        ? variant("Null", null)
                        : variant("Link", { from: [variant("text", inner as string)], to: [] }),
                });
            }
            return variant("Variant", { tag: c.case, value: variant("Link", inner as SheetLinkValue) });
        }
        case "custom":
        case "calculated": {
            const tag = isTypeEqual(payloadType, Sheet.Types.Link) ? "Link" : payloadType.type;
            return variant("Variant", { tag: c.case, value: variant(tag, inner) as SheetVariantValueValue });
        }
    }
}

/** Build the default `FieldEditorValue` for a variant subcell inside `FieldForm` (used for `each` member lines). */
function subcellInspectorEditor(c: SheetVariantCaseValue, readOnly: boolean, registers?: SheetRegisterIndex): FieldEditorValue {
    if (readOnly) return variant("readonly", null);
    switch (c.subcell.type) {
        case "text":
        case "custom":    return variant("text", { placeholder: none });
        case "date":      return variant("datetime", { precision: none });
        case "integer":   return variant("number", { unit: none, step: none, min: none, max: none });
        case "quantity":  return variant("number", { unit: c.subcell.value.unit, step: none, min: none, max: none });
        case "cycle": {
            const payloadType = optionPayload(fromEastTypeValue(c.valueType) as EastType) ?? (fromEastTypeValue(c.valueType) as EastType);
            if (payloadType.type === "Variant") {
                const members = registers?.byName.get(c.subcell.value.register) ?? [];
                const choices = members.length > 0
                    ? members.map((m) => ({ case: m.key, label: stringEqual(m.label, "") ? m.key : m.label }))
                    : Object.keys(payloadType.cases).map((name) => ({ case: name, label: name }));
                return variant("select", choices);
            }
            return variant("reference", { of: c.subcell.value.register });
        }
        case "reference":
        case "enum":
        case "person":    return variant("reference", { of: c.subcell.value.register });
        case "boolean":
        case "toggle":    return variant("checkbox", null);
        default:          return variant("readonly", null);
    }
}

/**
 * Emit `FieldSpecValue`s for an `each` (`Dict` / struct-fields) variant member
 * column in the inspector (`useTargetForm`): outer `select` at `[meta.key]` plus
 * each non-`empty` case's child specs at `[meta.key, caseName, ...]`.
 */
export function memberVariantSpecs(meta: SheetColumnMeta, optional: boolean, readOnly: boolean, registers?: SheetRegisterIndex): FieldSpecValue[] {
    const kind = variantKindOf(meta);
    if (kind === undefined) return [];
    const held = fromEastTypeValue(meta.raw.payloadType) as EastType;
    const out: FieldSpecValue[] = [{
        path: [meta.key],
        label: meta.header,
        help: meta.sub === undefined ? none : some(meta.sub),
        group: none,
        type: toEastTypeValue(optional ? OptionType(held) : held),
        optional,
        editor: readOnly
            ? variant("readonly", null)
            : variant("select", kind.cases.map((c) => ({ case: c.case, label: c.label }))),
    }];
    for (const c of kind.cases) {
        if (c.subcell.type === "empty") continue;
        if (c.subcell.type === "form") {
            for (const spec of c.subcell.value.specs) {
                const subPath = c.subcell.value.scalar ? [meta.key, ...spec.path] : [meta.key, c.case, ...spec.path];
                out.push({
                    ...spec,
                    path: subPath,
                    editor: readOnly ? variant("readonly", null) : spec.editor,
                });
            }
            continue;
        }
        const valueType = fromEastTypeValue(c.valueType) as EastType;
        out.push({
            path: [meta.key, c.case],
            label: c.label,
            help: none,
            group: none,
            type: c.valueType,
            optional: optionPayload(valueType) !== undefined,
            editor: subcellInspectorEditor(c, readOnly, registers),
        });
    }
    return out;
}
