/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pure model, input seeding, context evaluation, and synchronous formula
 * execution helpers for calculated columns (`Sheet.column.calculated` /
 * `Record.column.calculated` and `column.variant` calculated case subcells).
 *
 * Zero React, zero DOM — shared by `CalculatedCell`, `CalculatedForm`,
 * `CalculatedEditor`, `VariantCell`, `VariantEditor`, `model.ts`, and
 * `frame/inspector.tsx`.
 *
 * @packageDocumentation
 */

import {
    BooleanType,
    DateTimeType,
    FloatType,
    IntegerType,
    StringType,
    decodeBeast2For,
    encodeBeast2For,
    equalFor,
    fromEastTypeValue,
    isTypeEqual,
    isVariant,
    none,
    some,
    toEastTypeValue,
    variant,
    type EastType,
    type StructType,
    type ValueTypeOf,
    type option,
} from "@elaraai/east";
import type { FieldSpecValue } from "@elaraai/east-ui/internal";
import { Sheet } from "@elaraai/e3-ui/internal";
import {
    fieldBreaches,
    fieldFormMessages,
    getSomeorUndefined,
    type FieldOption,
    type Formatters,
} from "@elaraai/east-ui-components";
import { optionalVariantPaths } from "@elaraai/east-ui-components/internal";
import { getAt } from "./actions/form-check.js";
import {
    NULL_CELL,
    formatDateCell,
    formatQuantity,
    printLinkText,
    type SheetColumnMeta,
    type SheetRegisterIndex,
} from "./model.js";
import type { SheetCellValue, SheetContextValue } from "./values.js";
import { optionPayload } from "../query/steps/shape.js";

const stringEqual = equalFor(StringType);

/** Decoded `SheetCalculatedKindType`. */
export type SheetCalculatedKindValue = ValueTypeOf<typeof Sheet.Types.CalculatedKind>;
/** Decoded `SheetCalculatedItemType`. */
export type SheetCalculatedItemValue = ValueTypeOf<typeof Sheet.Types.CalculatedItem>;
/** Decoded `SheetCalculatedResultType`. */
export type SheetCalculatedResultValue = ValueTypeOf<typeof Sheet.Types.CalculatedWireResult>;

/** Empty fallback wire context used if a calculated formula is evaluated without a row context. */
const EMPTY_WIRE_CTX: SheetContextValue = {
    drafts: new Map(),
    rowIndex: 0n,
    rowId: "",
    offset: 0n,
    line: none,
    row: new Map(),
    rows: [],
    rowsOffset: 0n,
    partial: false,
    driver: none,
    today: new Date(0),
};

/** Read the decoded calculated kind from a column meta, or `undefined` if not a calculated column. */
export function calculatedKindOf(meta: Pick<SheetColumnMeta, "raw"> | undefined): SheetCalculatedKindValue | undefined {
    if (meta === undefined || meta.raw.kind.type !== "calculated") return undefined;
    return meta.raw.kind.value;
}

/** Unwrap `OptionType` around a calculated column's output type. */
export function calculatedOutputPayloadType(kind: SheetCalculatedKindValue): EastType {
    const t = fromEastTypeValue(kind.outputType) as EastType;
    return optionPayload(t) ?? t;
}

/** Whether a calculated column's output value is numeric (`FloatType` or `IntegerType`). */
export function isCalculatedNumeric(kind: SheetCalculatedKindValue | undefined): boolean {
    if (kind === undefined) return false;
    const t = calculatedOutputPayloadType(kind);
    return t.type === "Float" || t.type === "Integer";
}

/** Whether a calculated column's output value renders in monospace (`Float`, `Integer`, or `DateTime`). */
export function isCalculatedMono(kind: SheetCalculatedKindValue | undefined): boolean {
    if (kind === undefined) return false;
    const t = calculatedOutputPayloadType(kind);
    return t.type === "Float" || t.type === "Integer" || t.type === "DateTime";
}

/**
 * Format a calculated cell's stored or previewed value using `kind.print` (when
 * supplied), else the column's numeric format / date pattern / link grammar.
 *
 * @param cell - The cell value (`Null` returns `""`)
 * @param kind - The calculated column's wire kind
 * @param words - Locale formatters
 * @param unit - Resolved unit suffix (driver `uom` or static `unit`)
 * @param includeUnit - Append `unit` to the returned text (default `false`; cells render `unit` in its own slot)
 * @returns The formatted display string
 */
export function formatCalculatedCell(
    cell: SheetCellValue | undefined,
    kind: SheetCalculatedKindValue,
    words: Formatters,
    unit?: string,
    includeUnit = false,
): string {
    if (cell === undefined || cell.type === "Null") return "";
    if (cell.type === "Invalid") return cell.value;
    const customPrint = getSomeorUndefined(kind.print);
    if (customPrint !== undefined) {
        try {
            return customPrint(cell);
        } catch (err) {
            console.error("[Sheet] calculated print failed:", err);
        }
    }
    const fmt = getSomeorUndefined(kind.format);
    let text: string;
    switch (cell.type) {
        case "Float":
            text = formatQuantity(cell.value, fmt, words);
            break;
        case "Integer":
            text = fmt !== undefined ? formatQuantity(Number(cell.value), fmt, words) : words.number(cell.value);
            break;
        case "DateTime":
            text = formatDateCell(cell.value, undefined);
            break;
        case "Boolean":
            text = String(cell.value);
            break;
        case "Link":
            text = printLinkText(cell.value);
            break;
        case "String":
            text = cell.value;
            break;
        default:
            text = "";
            break;
    }
    if (includeUnit && unit !== undefined && unit !== "" && text !== "" && (cell.type === "Float" || cell.type === "Integer")) {
        return `${text} ${unit}`;
    }
    return text;
}

/**
 * Seed initial input form state when opening a calculated cell's editor:
 * 1. Optional (`Option<T>`) top-level input fields start at `none` so encoding
 *    succeeds when left blank; non-optional `BooleanType` inputs start at `false`.
 * 2. Every other required input starts `undefined` so the user must enter it
 *    (keeping Apply disabled until filled) unless `kind.initial` returns a seed.
 * 3. When `kind.initial` is supplied, invokes `initial(currentCell, wireCtx)`
 *    and overlays decoded fields onto the base object.
 */
/** Recursively seed a struct's optional fields to `none`, booleans to `false`, and nested structs to seeded objects. */
function seedStructDefaults(structType: StructType): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [name, ft] of Object.entries(structType.fields as Record<string, EastType>)) {
        if (optionPayload(ft) !== undefined) {
            out[name] = none;
        } else if (isTypeEqual(ft, BooleanType)) {
            out[name] = false;
        } else if (ft.type === "Struct") {
            out[name] = seedStructDefaults(ft as StructType);
        }
    }
    return out;
}

export function seedCalculatedInputs(
    kind: SheetCalculatedKindValue,
    currentCell: SheetCellValue | undefined,
    wireCtx: SheetContextValue | undefined,
): Record<string, unknown> {
    const inputType = fromEastTypeValue(kind.inputType) as StructType;
    const base = seedStructDefaults(inputType);
    const initialFn = getSomeorUndefined(kind.initial);
    if (initialFn !== undefined) {
        try {
            const res = initialFn(currentCell ?? NULL_CELL, wireCtx ?? EMPTY_WIRE_CTX);
            const bytes = getSomeorUndefined(res);
            if (bytes !== undefined) {
                const decoded = decodeBeast2For(inputType)(bytes) as Record<string, unknown>;
                Object.assign(base, decoded);
            }
        } catch (err) {
            console.error("[Sheet] calculated initial seed failed:", err);
        }
    }
    return base;
}

/**
 * Evaluate the batched dynamic note and read-only readout expressions for the
 * active row's context.
 */
export function evaluateCalculatedContext(
    kind: SheetCalculatedKindValue,
    wireCtx: SheetContextValue | undefined,
): (string | undefined)[] {
    const evalFn = getSomeorUndefined(kind.evaluateContext);
    if (evalFn === undefined) return [];
    try {
        const res = evalFn(wireCtx ?? EMPTY_WIRE_CTX);
        return res.map((entry) => getSomeorUndefined(entry));
    } catch (err) {
        console.error("[Sheet] calculated context evaluation failed:", err);
        return [];
    }
}

/** Outcome of evaluating a calculated cell's formula over the current form inputs. */
export type CalculatedEvalState =
    | { state: "empty"; missingLabels: readonly string[] }
    | { state: "invalid"; reason: string }
    | { state: "ok"; cell: SheetCellValue; formatted: string };

/** Check whether a required top-level or nested input field is unset or blank text. */
function collectMissingRequired(
    specs: readonly FieldSpecValue[],
    inputs: Record<string, unknown>,
): string[] {
    const optVariants = optionalVariantPaths(specs);
    const variantPaths = new Set(specs.filter((s) => s.editor.type === "select").map((s) => s.path.join("\u001f")));
    const missing: string[] = [];
    const seen = new Set<string>();
    const add = (label: string) => {
        if (!seen.has(label)) {
            seen.add(label);
            missing.push(label);
        }
    };
    for (const spec of specs) {
        if (spec.optional) continue;
        const val = getAt(inputs, spec.path, optVariants);
        if (val === undefined || val === null) {
            // Skip fields nested under an inactive or unset variant case (keep missing fields under nested structs).
            let active = true;
            let cur: unknown = inputs;
            let prefix = "";
            for (const step of spec.path) {
                if (prefix !== "" && variantPaths.has(prefix)) {
                    if (optVariants.has(prefix)) {
                        cur = getSomeorUndefined(cur as never);
                    }
                    if (cur === undefined || cur === null) {
                        active = false;
                        break;
                    }
                    if (isVariant(cur)) {
                        if (!stringEqual(cur.type, step)) {
                            active = false;
                            break;
                        }
                        cur = cur.value;
                    } else {
                        active = false;
                        break;
                    }
                } else {
                    if (cur !== undefined && cur !== null && typeof cur === "object") {
                        cur = (cur as Record<string, unknown>)[step];
                    } else {
                        cur = undefined;
                    }
                }
                prefix = prefix === "" ? step : `${prefix}\u001f${step}`;
            }
            if (active) add(spec.label);
            continue;
        }
        if (
            typeof val === "string"
            && (spec.editor.type === "text" || spec.editor.type === "reference")
            && val.trim() === ""
        ) {
            add(spec.label);
        }
    }
    return missing;
}

/**
 * Synchronously validate required inputs, check numeric field bounds, encode
 * the input struct, and evaluate `kind.calculate(inputsBlob, wireCtx)`.
 */
export function evaluateCalculated(
    kind: SheetCalculatedKindValue,
    inputs: Record<string, unknown>,
    wireCtx: SheetContextValue | undefined,
    words: Formatters,
    unit: string | undefined,
): CalculatedEvalState {
    const missingLabels = collectMissingRequired(kind.specs, inputs);
    if (missingLabels.length > 0) {
        return { state: "empty", missingLabels };
    }
    const breaches = fieldBreaches(kind.specs, inputs);
    if (breaches.length > 0) {
        const first = breaches[0]!;
        const spec = kind.specs.find((s) => stringEqual(s.path.join("."), first.key));
        const boundText = fieldFormMessages.numberHelp({
            min: first.side === "min" ? words.number(first.bound) : undefined,
            max: first.side === "max" ? words.number(first.bound) : undefined,
            unit: undefined,
            step: undefined,
        });
        const reason = spec !== undefined ? `${spec.label}: ${boundText}` : boundText;
        return { state: "invalid", reason };
    }
    const inputType = fromEastTypeValue(kind.inputType) as EastType;
    let bytes: Uint8Array;
    try {
        bytes = encodeBeast2For(inputType)(inputs as never);
    } catch {
        return { state: "empty", missingLabels: [] };
    }
    try {
        const res = kind.calculate(bytes, wireCtx ?? EMPTY_WIRE_CTX);
        if (res.type === "invalid") {
            return { state: "invalid", reason: res.value };
        }
        return {
            state: "ok",
            cell: res.value,
            formatted: formatCalculatedCell(res.value, kind, words, unit, true),
        };
    } catch (err) {
        return {
            state: "invalid",
            reason: err instanceof Error ? err.message : String(err),
        };
    }
}

/**
 * Resolve a calculated column's optional override `FieldSpecValue`, hydrating
 * a resolved unit (e.g. driver `uom`) onto numeric specs that carry no unit yet.
 */
export function resolveOverrideSpec(
    kind: SheetCalculatedKindValue,
    unit: string | undefined,
): FieldSpecValue | undefined {
    const spec = getSomeorUndefined(kind.overrideSpec);
    if (spec === undefined) return undefined;
    if (spec.editor.type === "number" && spec.editor.value.unit.type === "none" && unit !== undefined && unit !== "") {
        return {
            ...spec,
            editor: variant("number", { ...spec.editor.value, unit: some(unit) }),
        };
    }
    return spec;
}

/** Wrap a decoded override value of the column's output East type into a wire `SheetCellValue`. */
function overrideValueToCell(outputType: EastType, value: unknown): SheetCellValue | undefined {
    if (isTypeEqual(outputType, FloatType)) return variant("Float", value as number);
    if (isTypeEqual(outputType, IntegerType)) return variant("Integer", value as bigint);
    if (isTypeEqual(outputType, StringType)) return variant("String", value as string);
    if (isTypeEqual(outputType, DateTimeType)) return variant("DateTime", value as Date);
    if (isTypeEqual(outputType, BooleanType)) return variant("Boolean", value as boolean);
    return undefined;
}

/** Outcome of validating a manual override value (or `undefined` when override is unset / disabled). */
export type CalculatedOverrideEvalState =
    | { state: "invalid"; reason: string }
    | { state: "ok"; cell: SheetCellValue; formatted: string };

/**
 * Evaluate the optional manual override field: returns `undefined` when unset
 * (so the formula output applies), `"invalid"` when a numeric override breaks
 * its configured `min`/`max` bounds, or `"ok"` with the formatted override cell.
 */
export function evaluateCalculatedOverride(
    kind: SheetCalculatedKindValue,
    overrideOpt: option<unknown>,
    words: Formatters,
    unit: string | undefined,
): CalculatedOverrideEvalState | undefined {
    const spec = resolveOverrideSpec(kind, unit);
    if (spec === undefined) return undefined;
    const held = getSomeorUndefined(overrideOpt);
    if (held === undefined) return undefined;
    const breaches = fieldBreaches([spec], { override: overrideOpt });
    if (breaches.length > 0) {
        const first = breaches[0]!;
        const boundText = fieldFormMessages.numberHelp({
            min: first.side === "min" ? words.number(first.bound) : undefined,
            max: first.side === "max" ? words.number(first.bound) : undefined,
            unit: undefined,
            step: undefined,
        });
        return { state: "invalid", reason: `${spec.label}: ${boundText}` };
    }
    const cell = overrideValueToCell(calculatedOutputPayloadType(kind), held);
    if (cell === undefined) return undefined;
    return {
        state: "ok",
        cell,
        formatted: formatCalculatedCell(cell, kind, words, unit, true),
    };
}

/** Build `FieldForm` register option lookup for any `reference` input or override fields inside a calculated column. */
export function calculatedRegisterOptions(
    kind: SheetCalculatedKindValue,
    registers: SheetRegisterIndex,
): Record<string, FieldOption[]> | undefined {
    const out: Record<string, FieldOption[]> = {};
    const overrideSpec = getSomeorUndefined(kind.overrideSpec);
    const allSpecs = overrideSpec !== undefined ? [...kind.specs, overrideSpec] : kind.specs;
    for (const spec of allSpecs) {
        if (spec.editor.type !== "reference") continue;
        const regName = spec.editor.value.of;
        if (regName in out) continue;
        out[regName] = (registers.byName.get(regName) ?? []).map((member) => {
            const meta = getSomeorUndefined(member.meta);
            const label = !stringEqual(member.label, "") ? member.label : member.key;
            return { key: member.key, label: meta !== undefined && meta !== "" ? `${label} · ${meta}` : label };
        });
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/** Synthetic field key prefix for read-only context readouts merged into `FieldForm`. */
export const CALCULATED_READONLY_PREFIX = "__calc_ro_";

/** One contiguous render block derived from `kind.items`: either a `FieldForm` run (fields + read-only readouts) or a `BannerView` note. */
export type CalculatedFormBlock =
    | { kind: "fields"; key: string; specs: FieldSpecValue[] }
    | { kind: "note"; key: string; tone: "neutral" | "info" | "warning"; staticText: string | undefined; dynamicIndex: number | undefined };

/**
 * Group ordered `kind.items` into interleaved contiguous `FieldForm` runs
 * (editable fields and read-only context readouts) and `BannerView` notes.
 */
export function calculatedFormBlocks(kind: SheetCalculatedKindValue): CalculatedFormBlock[] {
    const specsByRoot = new Map<string, FieldSpecValue[]>();
    for (const spec of kind.specs) {
        const root = spec.path[0]!;
        const list = specsByRoot.get(root);
        if (list !== undefined) list.push(spec);
        else specsByRoot.set(root, [spec]);
    }
    const blocks: CalculatedFormBlock[] = [];
    const pushSpecs = (key: string, specs: readonly FieldSpecValue[]) => {
        if (specs.length === 0) return;
        const last = blocks[blocks.length - 1];
        if (last !== undefined && last.kind === "fields") {
            for (const spec of specs) last.specs.push(spec);
        } else {
            blocks.push({ kind: "fields", key, specs: [...specs] });
        }
    };
    kind.items.forEach((item, idx) => {
        if (item.type === "field") {
            pushSpecs(`fields:${idx}:${item.value}`, specsByRoot.get(item.value) ?? []);
            return;
        }
        if (item.type === "readonly") {
            const dynIdx = Number(item.value.dynamicIndex);
            const help = getSomeorUndefined(item.value.help);
            const roSpec: FieldSpecValue = {
                path: [`${CALCULATED_READONLY_PREFIX}${dynIdx}`],
                label: item.value.label,
                help: help !== undefined && help !== "" ? some(help) : none,
                group: none,
                type: toEastTypeValue(StringType),
                optional: false,
                editor: variant("readonly", null),
            };
            pushSpecs(`fields:${idx}:ro:${dynIdx}`, [roSpec]);
            return;
        }
        const dyn = getSomeorUndefined(item.value.dynamicIndex);
        blocks.push({
            kind: "note",
            key: `note:${idx}`,
            tone: item.value.tone.type,
            staticText: getSomeorUndefined(item.value.staticText),
            dynamicIndex: dyn === undefined ? undefined : Number(dyn),
        });
    });
    return blocks;
}
