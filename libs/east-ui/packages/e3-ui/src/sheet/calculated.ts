/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Sheet.column.calculated` & `Record.column.calculated` — calculated input
 * cells that open a form (anchored popover on desktop, bottom panel on phone,
 * inline section in Details), accept developer-defined typed inputs interleaved
 * with explanatory notes and read-only row/context readouts, evaluate a
 * synchronous East function on every input change, preview the read-only
 * calculated result (or validation error with Apply disabled), and commit the
 * resulting value of type `V` into the cell on Apply.
 *
 * Also usable directly as a `column.variant` case value subcell.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BlobType,
    DictType,
    East,
    Expr,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    isSubtype,
    isTypeEqual,
    none,
    some,
    toEastTypeValue,
    variant,
    type BooleanType,
    type DateTimeType,
    type EastType,
    type ExprType,
    type FloatType,
    type SubtypeExprOrValue,
    type VariantType,
} from "@elaraai/east";
import {
    FIELD_HINT,
    FieldSpecType,
    TickFormatType,
    fieldSpecs,
    resolveTag,
    type FieldHint,
    type FieldHints,
    type FieldSpecValue,
} from "@elaraai/east-ui/internal";
import {
    SheetCalculatedItemType,
    SheetCalculatedKindType,
    SheetCalculatedNoteToneType,
    SheetCalculatedOutcomeTypeFor,
    SheetCalculatedResultType,
    SheetCellType,
    SheetContextType,
    type SheetAnyContextOf,
    type SheetCalculatedNoteToneLiteral,
    type SheetCalculatedOutcomeOf,
    type SheetContextOf,
    type SheetLinkType,
} from "./types.js";
import { cellOfPayload, cellTagOf, describeType, optionPayload, typeOf, type SheetColumnMeta } from "./column-meta.js";
import {
    column,
    type SheetColumn,
    type SheetColumnBaseConfig,
    type SheetFieldKey,
    type SheetFromDataColumn,
    type SheetFromDataConfig,
} from "./columns.js";
import type { SheetBridge } from "./bridge.js";
import type { SheetDriverValue } from "./registers.js";

// ============================================================================
// Public TypeScript contract — consolidated items & builder
// ============================================================================

/** Brand symbol carried by every calculated form item so malformed arrays fail cleanly. */
export const CALCULATED_ITEM: unique symbol = Symbol("Sheet.calculated.item");

/** The East cell value types a calculated column can output and store. */
export type SheetCalculatedValueType =
    | FloatType
    | IntegerType
    | StringType
    | DateTimeType
    | BooleanType
    | SheetLinkType;

/** One typed input field declared inside `inputs` via `calculated.field(name, type, hint?)`. */
export interface SheetCalculatedFieldItem<N extends string = string, T extends EastType = EastType> {
    readonly [CALCULATED_ITEM]: "field";
    readonly name: N;
    readonly type: T;
    readonly hint?: FieldHint<T> | undefined;
}

/** One static or context-driven note block declared inside `inputs` via `calculated.note(...)`. */
export interface SheetCalculatedNoteItem<Ctx extends StructType = StructType> {
    readonly [CALCULATED_ITEM]: "note";
    readonly text:
        | SubtypeExprOrValue<StringType>
        | ((ctx: ExprType<Ctx>) => SubtypeExprOrValue<StringType | OptionType<StringType>>);
    readonly tone?: SheetCalculatedNoteToneLiteral | SubtypeExprOrValue<SheetCalculatedNoteToneType> | undefined;
}

/** One read-only context value readout declared inside `inputs` via `calculated.readonly(...)`. */
export interface SheetCalculatedReadonlyItem<Ctx extends StructType = StructType> {
    readonly [CALCULATED_ITEM]: "readonly";
    readonly label: SubtypeExprOrValue<StringType>;
    readonly value: (ctx: ExprType<Ctx>) => SubtypeExprOrValue<StringType | OptionType<StringType>>;
    readonly help?: SubtypeExprOrValue<StringType> | undefined;
}

/** Any item allowed in a calculated column's ordered `inputs` array. */
export type SheetCalculatedItem<Ctx extends StructType = StructType> =
    | SheetCalculatedFieldItem<string, EastType>
    | SheetCalculatedNoteItem<Ctx>
    | SheetCalculatedReadonlyItem<Ctx>;

/** Extract `{ [name]: Type }` from a `const` tuple of calculated items. */
export type SheetCalculatedFieldsOf<Items extends readonly unknown[]> = {
    [K in Extract<Items[number], SheetCalculatedFieldItem> as K["name"]]: K["type"];
};

/** Synthesized `StructType` over all `calculated.field(...)` items in `Items`. */
export type SheetCalculatedInputStructOf<Items extends readonly unknown[]> =
    StructType<SheetCalculatedFieldsOf<Items>>;

/** Valid return shapes of `calculate`: direct `V`, `Option<V>`, or `CalculatedResult<V>` (`ok` / `invalid`). */
export type SheetCalculatedReturn<V extends EastType> =
    | V
    | OptionType<V>
    | SheetCalculatedOutcomeOf<V>;

/** What `calculate` accepts: a TS lambda or a pre-built synchronous `East.function`. */
export type SheetCalculatedFormula<
    I extends StructType,
    Ctx extends StructType,
    V extends EastType,
    R extends StructType = StructType,
    D extends EastType = NullType,
> =
    | ((inputs: ExprType<I>, ctx: ExprType<Ctx>) => SubtypeExprOrValue<SheetCalculatedReturn<V>>)
    | Expr<FunctionType<[I], V>>
    | Expr<FunctionType<[I], OptionType<V>>>
    | Expr<FunctionType<[I], SheetCalculatedOutcomeOf<V>>>
    | Expr<FunctionType<[I, SheetAnyContextOf<R, D>], V>>
    | Expr<FunctionType<[I, SheetAnyContextOf<R, D>], OptionType<V>>>
    | Expr<FunctionType<[I, SheetAnyContextOf<R, D>], SheetCalculatedOutcomeOf<V>>>;

/** What `initial` accepts: a static input struct, a TS lambda, or a pre-built synchronous `East.function`. */
export type SheetCalculatedInitial<
    I extends StructType,
    Ctx extends StructType,
    V extends EastType,
    R extends StructType = StructType,
    D extends EastType = NullType,
> =
    | SubtypeExprOrValue<I>
    | ((current: ExprType<OptionType<V>>, ctx: ExprType<Ctx>) => SubtypeExprOrValue<I | OptionType<I>>)
    | Expr<FunctionType<[OptionType<V>], I>>
    | Expr<FunctionType<[OptionType<V>], OptionType<I>>>
    | Expr<FunctionType<[OptionType<V>, SheetAnyContextOf<R, D>], I>>
    | Expr<FunctionType<[OptionType<V>, SheetAnyContextOf<R, D>], OptionType<I>>>;

/** What `print` accepts: a TS lambda `(v) => String` or a pre-built `East.function([V], StringType, ...)`. */
export type SheetCalculatedPrint<V extends EastType> =
    | ((value: ExprType<V>) => SubtypeExprOrValue<StringType>)
    | Expr<FunctionType<[V], StringType>>;

/**
 * Optional manual override input shown directly beneath the calculated output
 * preview:
 * - `true`: renders an optional `FieldForm` input inferred automatically from
 *   `V` (labelled `"Override"`, inheriting static/driver `unit` on numeric outputs).
 * - A `Sheet.field.*` / `Record.field.*` hint type-checked against `V` (e.g.
 *   `Sheet.field.number({ label: "Manual override", min: 0 })` or
 *   `Sheet.field.date({ label: "Manual date", precision: "date" })`).
 * - `{ label?, help?, hint? }`: customizes label and/or help line for any
 *   output type (including `BooleanType`), with an optional typed `hint`.
 *
 * Not supported for `Sheet.Types.Link` outputs.
 */
export type SheetCalculatedOverride<V extends EastType> =
    V extends SheetLinkType
        ? false
        : boolean | FieldHint<V> | {
            /** Rejects mismatched `FieldHint` objects from sliding into the options arm. */
            readonly [FIELD_HINT]?: never;
            /** Label shown above the override input (defaults to "Override"). */
            readonly label?: string;
            /** Optional helper line shown beneath the override input. */
            readonly help?: string;
            /** Optional `Sheet.field.*` / `Record.field.*` hint type-checked against `V`. */
            readonly hint?: FieldHint<V>;
        };

/**
 * Config for `Sheet.column.calculated` and `Record.column.calculated`.
 *
 * @typeParam R - The row type (a grouped sheet's line)
 * @typeParam D - The driver's row type (`NullType` without a driver)
 * @typeParam V - The target output cell East type
 * @typeParam Items - The ordered `inputs` tuple (fields, notes, read-only readouts)
 */
export interface SheetCalculatedConfig<
    R extends StructType,
    D extends EastType,
    V extends SheetCalculatedValueType,
    Items extends readonly SheetCalculatedItem<SheetContextOf<R, D>>[],
> extends Omit<SheetColumnBaseConfig<R, V>, "fill"> {
    /** Ordered items rendered in the calculator form: input fields, notes, and read-only row/context values. */
    inputs: Items;
    /** Synchronous formula converting filled inputs (and optional draft context) into `V`, `Option<V>`, or `CalculatedResult<V>`. */
    calculate: SheetCalculatedFormula<SheetCalculatedInputStructOf<NoInfer<Items>>, SheetContextOf<R, D>, NoInfer<V>, R, D>;
    /** Optional initial input seed when opening the editor; when omitted, inputs start empty. */
    initial?: SheetCalculatedInitial<SheetCalculatedInputStructOf<NoInfer<Items>>, SheetContextOf<R, D>, NoInfer<V>, R, D>;
    /** Optional manual override input of type `Option<V>` shown beneath the calculated preview; when filled, commits in place of the formula output. */
    override?: SheetCalculatedOverride<NoInfer<V>>;
    /** Heading shown above the read-only calculated result preview (defaults to "Calculated value"). */
    outputLabel?: SubtypeExprOrValue<StringType>;
    /** Primary commit button label (defaults to "Apply"). */
    actionLabel?: SubtypeExprOrValue<StringType>;
    /** Optional static unit printed beside numeric outputs. */
    unit?: SubtypeExprOrValue<StringType>;
    /** Optional driver-dependent unit accessor `(driver) => String` (requires a Sheet `driver`). */
    uom?: (driver: ExprType<D>) => SubtypeExprOrValue<StringType>;
    /** Optional numeric display format (for Float/Integer outputs). */
    format?: SubtypeExprOrValue<TickFormatType>;
    /** Optional custom display formatter for the stored output value. */
    print?: SheetCalculatedPrint<NoInfer<V>>;
}

/** Erased config carried internally on a built calculated column. @internal */
export interface SheetAnyCalculatedConfig extends Omit<SheetColumnBaseConfig<StructType, EastType>, "fill"> {
    inputs?: readonly unknown[];
    calculate?: unknown;
    initial?: unknown;
    override?: unknown;
    outputLabel?: SubtypeExprOrValue<StringType>;
    actionLabel?: SubtypeExprOrValue<StringType>;
    unit?: SubtypeExprOrValue<StringType>;
    uom?: (driver: ExprType<StructType>) => SubtypeExprOrValue<StringType>;
    format?: SubtypeExprOrValue<TickFormatType>;
    print?: unknown;
}

// ============================================================================
// Consolidated item & outcome helpers (`Sheet.calculated` / `Record.calculated`)
// ============================================================================

/**
 * Declare one typed input field inside a calculated column's `inputs` array.
 *
 * @param name - Input field name (becomes a typed property on `inputs` in `calculate`)
 * @param type - East type of the input field (wrap in `OptionType(...)` for optional inputs)
 * @param hint - Optional `Sheet.field.*` / `Record.field.*` hint type-checked against `type`
 * @returns A typed calculated field item
 */
export function calculatedField<const N extends string, T extends EastType>(
    name: N,
    type: T,
    hint?: FieldHint<T>,
): SheetCalculatedFieldItem<N, T> {
    return { [CALCULATED_ITEM]: "field", name, type, hint };
}

/**
 * Declare an explanatory note block inside a calculated column's `inputs` array
 * (above, between, or below input fields).
 *
 * @param text - Static string/expression, or `(ctx) => String | Option<String>` (hidden when `none` or empty)
 * @param options - Optional tone: `"neutral"` (default), `"info"`, or `"warning"`
 * @returns A calculated note item
 */
export function calculatedNote<Ctx extends StructType = StructType>(
    text:
        | SubtypeExprOrValue<StringType>
        | ((ctx: ExprType<Ctx>) => SubtypeExprOrValue<StringType | OptionType<StringType>>),
    options?: { readonly tone?: SheetCalculatedNoteToneLiteral | SubtypeExprOrValue<SheetCalculatedNoteToneType> },
): SheetCalculatedNoteItem<Ctx> {
    return { [CALCULATED_ITEM]: "note", text, tone: options?.tone };
}

/**
 * Declare a read-only row or external state readout inside a calculated column's
 * `inputs` array so the user sees non-input values feeding the formula.
 *
 * @param label - Readout label
 * @param value - Context function `(ctx) => String | Option<String>` (hidden when `none`)
 * @param options - Optional helper caption under the readout
 * @returns A calculated read-only item
 */
export function calculatedReadonly<Ctx extends StructType = StructType>(
    label: SubtypeExprOrValue<StringType>,
    value: (ctx: ExprType<Ctx>) => SubtypeExprOrValue<StringType | OptionType<StringType>>,
    options?: { readonly help?: SubtypeExprOrValue<StringType> },
): SheetCalculatedReadonlyItem<Ctx> {
    return { [CALCULATED_ITEM]: "readonly", label, value, help: options?.help };
}

/**
 * Return a valid calculated result from `calculate` when paired with
 * {@link calculatedInvalid}.
 *
 * @param value - Calculated value of the column's output type `V`
 * @returns `{ type: "ok", value }`
 */
export function calculatedOk<V>(value: V): variant<"ok", V> {
    return variant("ok", value);
}

/**
 * Return an invalid calculated result from `calculate`, disabling Apply and
 * displaying `reason` inside the preview well.
 *
 * @param reason - User-facing validation reason
 * @returns `{ type: "invalid", value: reason }`
 */
export function calculatedInvalid<S extends SubtypeExprOrValue<StringType>>(reason: S): variant<"invalid", S> {
    return variant("invalid", reason);
}

/** Namespace exposed as `Sheet.calculated` and `Record.calculated`. */
export interface SheetCalculatedNamespace {
    /** Declare a typed input field inside `inputs`. */
    field: typeof calculatedField;
    /** Declare a static or context-driven note block inside `inputs`. */
    note: typeof calculatedNote;
    /** Declare a read-only row/context value readout inside `inputs`. */
    readonly: typeof calculatedReadonly;
    /** Construct the `ok` arm of `CalculatedResult<V>`. */
    ok: typeof calculatedOk;
    /** Construct the `invalid` arm of `CalculatedResult<V>`. */
    invalid: typeof calculatedInvalid;
}

/** `Sheet.calculated` / `Record.calculated` helper namespace. */
export const SheetCalculated: SheetCalculatedNamespace = {
    field:    calculatedField,
    note:     calculatedNote,
    readonly: calculatedReadonly,
    ok:       calculatedOk,
    invalid:  calculatedInvalid,
};

// ============================================================================
// Column builder (`Sheet.column.calculated` / `Record.column.calculated`)
// ============================================================================

/**
 * A calculated input column — `Sheet.column.calculated(R, V, { inputs, calculate, … })`
 * / `Record.column.calculated(R, V, { inputs, calculate, … })`: opens an input
 * form, runs a synchronous East formula on every input change, previews the
 * read-only output of type `V`, and writes it to the cell on Apply.
 *
 * @remarks
 * Sits on a `V` or `Option<V>` field, inside a `column.variant` case's `cell`,
 * or (with `each`) across a `Dict<K, V>` or struct fields. Pass `driverType`
 * as the second argument when reading `uom` or `ctx.driver` off the sheet's
 * driver row.
 */
export function calculatedColumn<
    R extends StructType,
    V extends SheetCalculatedValueType,
    const Items extends readonly SheetCalculatedItem<SheetContextOf<R, NullType>>[],
    F extends SheetFieldKey<R> | undefined = undefined,
>(
    rowType: R,
    valueType: V,
    config: SheetFromDataConfig<Omit<SheetCalculatedConfig<R, NullType, V, Items>, "uom">, V, F>,
): SheetFromDataColumn<R, F>;
export function calculatedColumn<
    R extends StructType,
    V extends SheetCalculatedValueType,
    const Items extends readonly SheetCalculatedItem<SheetContextOf<R, NullType>>[],
>(
    rowType: R,
    valueType: V,
    config: Omit<SheetCalculatedConfig<R, NullType, V, Items>, "uom">,
): SheetColumn<R, V | OptionType<V>>;
export function calculatedColumn<
    R extends StructType,
    D extends StructType,
    V extends SheetCalculatedValueType,
    const Items extends readonly SheetCalculatedItem<SheetContextOf<R, D>>[],
    F extends SheetFieldKey<R> | undefined = undefined,
>(
    rowType: R,
    driverType: D,
    valueType: V,
    config: SheetFromDataConfig<SheetCalculatedConfig<R, D, V, Items>, V, F>,
): SheetFromDataColumn<R, F>;
export function calculatedColumn<
    R extends StructType,
    D extends StructType,
    V extends SheetCalculatedValueType,
    const Items extends readonly SheetCalculatedItem<SheetContextOf<R, D>>[],
>(
    rowType: R,
    driverType: D,
    valueType: V,
    config: SheetCalculatedConfig<R, D, V, Items>,
): SheetColumn<R, V | OptionType<V>>;
export function calculatedColumn<R extends StructType>(
    rowType: R,
    second: unknown,
    third: unknown,
    fourth?: unknown,
): SheetColumn<R, EastType> {
    if (fourth !== undefined) {
        return column(rowType, "calculated", fourth as object, {
            driverType: second as StructType,
            valueType:  third as EastType,
        });
    }
    return column(rowType, "calculated", third as object, {
        valueType: second as EastType,
    });
}

// ============================================================================
// Internal metadata, build-time validation & wire kind compilation
// ============================================================================

/** One validated item inside a calculated column's `inputs` array. @internal */
export type SheetCalculatedDescribedItem =
    | { kind: "field"; name: string }
    | {
        kind: "note";
        tone: SheetCalculatedNoteToneLiteral | SubtypeExprOrValue<SheetCalculatedNoteToneType>;
        staticText?: SubtypeExprOrValue<StringType>;
        dynamicFn?: (ctx: ExprType<StructType>) => SubtypeExprOrValue<EastType>;
    }
    | {
        kind: "readonly";
        label: SubtypeExprOrValue<StringType>;
        help?: SubtypeExprOrValue<StringType>;
        dynamicFn: (ctx: ExprType<StructType>) => SubtypeExprOrValue<EastType>;
    };

/** Validated metadata carried on `SheetColumnMeta.calculated`. @internal */
export interface SheetCalculatedMeta {
    /** Synthesized `StructType` of all declared input fields. */
    inputType: StructType;
    /** Target output cell value East type `V`. */
    outputType: EastType;
    /** Wire `SheetCellType` arm for `outputType`. */
    cellTag: "Float" | "Integer" | "String" | "DateTime" | "Boolean" | "Link";
    /** Resolved `FieldForm` specs for `inputType`. */
    specs: FieldSpecValue[];
    /** Optional `FieldForm` spec for manual override (`OptionType(outputType)`). */
    overrideSpec?: FieldSpecValue;
    /** Ordered validated items (fields, notes, read-only readouts). */
    items: readonly SheetCalculatedDescribedItem[];
    /** Registers referenced by any `Sheet.field.reference` input hint (checked in `root.ts`). */
    referencedRegisters: readonly { field: string; register: string }[];
    /** Compiled optional `print` function (`V → String`). */
    printFn?: ExprType<FunctionType<[EastType], StringType>>;
}

const STORABLE_TAGS = new Set(["Float", "Integer", "String", "DateTime", "Boolean", "Link"]);

/** Whether a value is a valid calculated item created by `Sheet.calculated.*`. */
function isCalculatedItem(v: unknown): v is SheetCalculatedItem<StructType> {
    return typeof v === "object" && v !== null && CALCULATED_ITEM in v;
}

/**
 * Validate a calculated column declaration at build time (pass 1) and synthesize
 * its input struct, `FieldForm` specs, ordered items, and referenced registers.
 *
 * @param key - Column key (for refusal messages)
 * @param col - Built calculated column
 * @param _rowType - Row type (kept for symmetry with sibling descriptors)
 * @param label - Optional custom refusal label (e.g. variant case)
 * @returns Validated {@link SheetCalculatedMeta}
 * @throws Error naming the column on any invalid declaration
 * @internal
 */
export function describeCalculated(
    key: string,
    col: SheetColumn<StructType, EastType>,
    _rowType: StructType,
    label?: string,
): SheetCalculatedMeta {
    const where = label ?? `Sheet: calculated column "${key}"`;
    const cfg = col.config as unknown as SheetAnyCalculatedConfig & { fill?: unknown; value?: unknown };
    if (cfg.fill !== undefined) {
        throw new Error(`${where} takes no \`fill\` — a calculated column computes its value from its input form`);
    }
    if (cfg.value !== undefined) {
        throw new Error(`${where} takes no \`value\` — a calculated column edits its own field via \`calculate\``);
    }
    const outputType = col.valueType;
    if (outputType === undefined || optionPayload(outputType) !== undefined) {
        throw new Error(`${where} must declare a concrete output value type (FloatType, IntegerType, StringType, DateTimeType, BooleanType, or Sheet.Types.Link) — pass the unwrapped type even on an Option field`);
    }
    const tag = cellTagOf(outputType);
    if (tag === undefined || !STORABLE_TAGS.has(tag)) {
        throw new Error(`${where} has output type ${describeType(outputType)}, which cannot be stored in a cell — use FloatType, IntegerType, StringType, DateTimeType, BooleanType, or Sheet.Types.Link`);
    }
    if (!Array.isArray(cfg.inputs) || cfg.inputs.length === 0) {
        throw new Error(`${where} requires a non-empty \`inputs\` array built with Sheet.calculated.field / note / readonly`);
    }
    if (cfg.calculate === undefined) {
        throw new Error(`${where} requires \`calculate\` — pass a function (inputs, ctx) => … or a synchronous East.function`);
    }

    const fieldEntries: [string, EastType][] = [];
    const seenFields = new Set<string>();
    const hints: Record<string, unknown> = {};
    const items: SheetCalculatedDescribedItem[] = [];

    for (const [idx, raw] of cfg.inputs.entries()) {
        if (!isCalculatedItem(raw)) {
            throw new Error(`${where} \`inputs[${idx}]\` is not a calculated item — build items with Sheet.calculated.field, Sheet.calculated.note, or Sheet.calculated.readonly`);
        }
        switch (raw[CALCULATED_ITEM]) {
            case "field": {
                if (typeof raw.name !== "string" || raw.name.trim() === "") {
                    throw new Error(`${where} \`inputs[${idx}]\` field must have a non-empty string name`);
                }
                if (seenFields.has(raw.name)) {
                    throw new Error(`${where} declares input field "${raw.name}" more than once — each input field name must be unique`);
                }
                if (raw.type === undefined || typeof raw.type !== "object" || !("type" in raw.type)) {
                    throw new Error(`${where} input field "${raw.name}" must pass an East type`);
                }
                const hint = raw.hint as { readonly [FIELD_HINT]?: string } | undefined;
                if (hint !== undefined && (hint[FIELD_HINT] === "hidden" || hint[FIELD_HINT] === "readonly")) {
                    throw new Error(`${where} input field "${raw.name}" uses \`${hint[FIELD_HINT]}\` — input fields are editable; use Sheet.calculated.readonly(…) to display read-only values`);
                }
                seenFields.add(raw.name);
                fieldEntries.push([raw.name, raw.type]);
                if (raw.hint !== undefined) hints[raw.name] = raw.hint;
                items.push({ kind: "field", name: raw.name });
                break;
            }
            case "note": {
                const tone = raw.tone ?? "neutral";
                if (typeof raw.text === "function" && !(raw.text instanceof Expr)) {
                    items.push({ kind: "note", tone, dynamicFn: raw.text as (ctx: ExprType<StructType>) => SubtypeExprOrValue<EastType> });
                } else {
                    items.push({ kind: "note", tone, staticText: raw.text as SubtypeExprOrValue<StringType> });
                }
                break;
            }
            case "readonly": {
                if (typeof raw.value !== "function" || raw.value instanceof Expr) {
                    throw new Error(`${where} \`inputs[${idx}]\` readonly item "${String(raw.label)}" requires a function (ctx) => String | Option<String>`);
                }
                items.push({
                    kind:      "readonly",
                    label:     raw.label,
                    ...(raw.help !== undefined ? { help: raw.help } : {}),
                    dynamicFn: raw.value as (ctx: ExprType<StructType>) => SubtypeExprOrValue<EastType>,
                });
                break;
            }
        }
    }

    if (fieldEntries.length === 0) {
        throw new Error(`${where} \`inputs\` must declare at least one input field with Sheet.calculated.field(name, Type, hint?)`);
    }

    const inputType = StructType(fieldEntries) as unknown as StructType;
    let specs: FieldSpecValue[];
    try {
        specs = fieldSpecs(inputType, hints as FieldHints<Record<string, EastType>>);
    } catch (err) {
        throw new Error(`${where} input hints invalid — ${(err as Error).message}`);
    }

    const referencedRegisters: { field: string; register: string }[] = [];
    for (const spec of specs) {
        if (spec.editor.type === "reference") {
            referencedRegisters.push({ field: spec.path.join("."), register: spec.editor.value.of });
        }
    }

    // Resolve optional manual override spec (`OptionType(outputType)`).
    let overrideSpec: FieldSpecValue | undefined;
    if (cfg.override !== undefined && cfg.override !== false) {
        if (tag === "Link") {
            throw new Error(`${where} \`override\` is not supported for Link output columns — manual override supports Float, Integer, String, DateTime, and Boolean outputs`);
        }
        let overrideHint: unknown;
        let overrideLabel: string | undefined;
        let overrideHelp: string | undefined;
        if (cfg.override === true) {
            // Automatic editor derived directly from `OptionType(outputType)`.
        } else if (typeof cfg.override === "object" && cfg.override !== null && FIELD_HINT in cfg.override) {
            overrideHint = cfg.override;
        } else if (typeof cfg.override === "object" && cfg.override !== null && !Array.isArray(cfg.override)) {
            const opts = cfg.override as { readonly label?: unknown; readonly help?: unknown; readonly hint?: unknown };
            if (opts.label !== undefined && typeof opts.label !== "string") {
                throw new Error(`${where} \`override.label\` must be a string`);
            }
            if (opts.help !== undefined && typeof opts.help !== "string") {
                throw new Error(`${where} \`override.help\` must be a string`);
            }
            overrideLabel = opts.label as string | undefined;
            overrideHelp = opts.help as string | undefined;
            overrideHint = opts.hint;
        } else {
            throw new Error(`${where} \`override\` must be a boolean, a Sheet.field.* hint, or { label?, help?, hint? }`);
        }

        const taggedHint = typeof overrideHint === "object" && overrideHint !== null
            ? overrideHint as { readonly [FIELD_HINT]?: string }
            : undefined;
        if (taggedHint !== undefined && (taggedHint[FIELD_HINT] === "hidden" || taggedHint[FIELD_HINT] === "readonly")) {
            throw new Error(`${where} \`override\` uses \`${taggedHint[FIELD_HINT]}\` — an override field must be editable`);
        }

        let resolved: FieldSpecValue[];
        try {
            const overrideStruct = StructType({ override: OptionType(outputType) }) as unknown as StructType;
            resolved = fieldSpecs(
                overrideStruct,
                (overrideHint !== undefined ? { override: overrideHint } : {}) as FieldHints<Record<string, EastType>>,
            );
        } catch (err) {
            throw new Error(`${where} \`override\` hint invalid — ${(err as Error).message}`);
        }
        let spec = resolved[0]!;
        if (overrideLabel !== undefined || overrideHelp !== undefined) {
            spec = {
                ...spec,
                ...(overrideLabel !== undefined ? { label: overrideLabel } : {}),
                ...(overrideHelp !== undefined ? { help: some(overrideHelp) } : {}),
            };
        }
        // Inherit a literal static `unit` on numeric override specs unless the hint already specified one.
        if (
            spec.editor.type === "number"
            && spec.editor.value.unit.type === "none"
            && typeof cfg.unit === "string"
            && cfg.unit !== ""
        ) {
            spec = {
                ...spec,
                editor: variant("number", { ...spec.editor.value, unit: some(cfg.unit) }),
            };
        }
        if (spec.editor.type === "reference") {
            referencedRegisters.push({ field: "override", register: spec.editor.value.of });
        }
        overrideSpec = spec;
    }

    // Validate optional `print` formatter (`V → String`).
    let printFn: ExprType<FunctionType<[EastType], StringType>> | undefined;
    if (cfg.print !== undefined) {
        if (typeof cfg.print === "function" && !(cfg.print instanceof Expr)) {
            const fn = East.function([outputType], undefined, (_$, v) => (cfg.print as (v: ExprType<EastType>) => SubtypeExprOrValue<EastType>)(v));
            const out = (Expr.type(fn as Expr<EastType>) as FunctionType).output as EastType;
            if (!isTypeEqual(out, StringType)) {
                throw new Error(`${where} has a \`print\` returning ${describeType(out)} — it must return String`);
            }
            printFn = fn as unknown as ExprType<FunctionType<[EastType], StringType>>;
        } else {
            const expr = East.value(cfg.print as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
            const t = typeOf(expr) as { type: string; inputs?: EastType[]; output?: EastType };
            if (t.type !== "Function" || (t.inputs ?? []).length !== 1 || !isTypeEqual(t.inputs![0]!, outputType) || t.output === undefined || !isTypeEqual(t.output, StringType)) {
                throw new Error(`${where} \`print\` must be a function (${describeType(outputType)}) => String`);
            }
            printFn = expr as unknown as ExprType<FunctionType<[EastType], StringType>>;
        }
    }

    return {
        inputType,
        outputType,
        cellTag: tag as SheetCalculatedMeta["cellTag"],
        specs,
        ...(overrideSpec !== undefined ? { overrideSpec } : {}),
        items,
        referencedRegisters,
        ...(printFn !== undefined ? { printFn } : {}),
    };
}

/**
 * Normalize a compiled `calculate` return expression of type `V`, `Option<V>`,
 * or a subtype of `VariantType({ ok: V, invalid: StringType })` into wire
 * {@link SheetCalculatedResultType}.
 */
function normalizeCalculatedResult(
    res: ExprType<EastType>,
    outType: EastType,
    outputType: EastType,
    cellTag: SheetCalculatedMeta["cellTag"],
): ExprType<SheetCalculatedResultType> {
    if (isTypeEqual(outType, outputType)) {
        return East.value(variant("ok", cellOfPayload(cellTag, res)), SheetCalculatedResultType);
    }
    const optInner = optionPayload(outType);
    if (optInner !== undefined && isTypeEqual(optInner, outputType)) {
        return (res as unknown as ExprType<OptionType<EastType>>).match({
            some: (_$, v) => East.value(variant("ok", cellOfPayload(cellTag, v as ExprType<EastType>)), SheetCalculatedResultType),
            none: () => East.value(variant("invalid", ""), SheetCalculatedResultType),
        }) as ExprType<SheetCalculatedResultType>;
    }
    // Variant subtype of `{ ok: V, invalid: String }`: handle whichever arms exist statically.
    const cases = (outType as VariantType).cases as Record<string, EastType>;
    const handlers: Record<string, (_$: unknown, v: ExprType<EastType>) => ExprType<SheetCalculatedResultType>> = {};
    if ("ok" in cases) {
        handlers["ok"] = (_$, v) => East.value(variant("ok", cellOfPayload(cellTag, v)), SheetCalculatedResultType);
    }
    if ("invalid" in cases) {
        handlers["invalid"] = (_$, msg) => East.value(variant("invalid", msg as ExprType<StringType>), SheetCalculatedResultType);
    }
    return (res as unknown as ExprType<VariantType>).match(handlers as never) as ExprType<SheetCalculatedResultType>;
}

/** Check whether `outType` is a valid return type for `calculate`: `V`, `Option<V>`, or a subtype of `{ ok: V, invalid: String }`. */
function isValidCalculatedOutput(outType: EastType, outputType: EastType): boolean {
    if (isTypeEqual(outType, outputType)) return true;
    const optInner = optionPayload(outType);
    if (optInner !== undefined && isTypeEqual(optInner, outputType)) return true;
    return isSubtype(outType, SheetCalculatedOutcomeTypeFor(outputType));
}

/**
 * Compile a calculated column's wire kind ({@link SheetCalculatedKindType}) over
 * the sheet's bridge — shared by standalone columns and `column.variant` cases.
 *
 * @param meta - Described column metadata (must carry `calculated`)
 * @param bridge - The sheet's bridge
 * @param driver - Optional sheet driver (for `uom`)
 * @param where - Column/case label for refusal messages
 * @returns The wire struct payload for `SheetCalculatedKindType`
 * @throws Error naming the column on invalid `calculate`, `initial`, `uom`, or dynamic item signatures
 * @internal
 */
export function buildCalculatedKind(
    meta: SheetColumnMeta,
    bridge: SheetBridge,
    driver: SheetDriverValue | undefined,
    where: string,
): ExprType<SheetCalculatedKindType> {
    const calcMeta = meta.calculated!;
    const cfg = meta.config as unknown as SheetAnyCalculatedConfig;
    const { inputType, outputType, cellTag, specs, overrideSpec, items, printFn } = calcMeta;

    // 1. Compile `calculate` → FunctionType([BlobType, SheetContextType], SheetCalculatedResultType).
    let rawCalcFn: ExprType<EastType>;
    let calcArity: 1 | 2;
    let calcOut: EastType;

    if (typeof cfg.calculate === "function" && !(cfg.calculate instanceof Expr)) {
        const fn = East.function([inputType, bridge.ctxType], undefined, (_$, inp, ctx) =>
            (cfg.calculate as (i: ExprType<StructType>, c: ExprType<StructType>) => SubtypeExprOrValue<EastType>)(inp, ctx));
        calcOut = (Expr.type(fn as Expr<EastType>) as FunctionType).output as EastType;
        if (!isValidCalculatedOutput(calcOut, outputType)) {
            throw new Error(`Sheet: ${where} \`calculate\` returns ${describeType(calcOut)} — it must return ${describeType(outputType)}, Option<${describeType(outputType)}>, or CalculatedResult<${describeType(outputType)}>`);
        }
        rawCalcFn = fn as unknown as ExprType<EastType>;
        calcArity = 2;
    } else {
        const expr = East.value(cfg.calculate as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
        const t = typeOf(expr) as { type: string; inputs?: EastType[]; output?: EastType };
        if (t.type !== "Function") {
            throw new Error(`Sheet: ${where} \`calculate\` must be a synchronous function — got ${t.type}`);
        }
        const fnInputs = t.inputs ?? [];
        if (fnInputs.length === 1) {
            if (!isTypeEqual(fnInputs[0]!, inputType)) {
                throw new Error(`Sheet: ${where} \`calculate\` takes ${describeType(fnInputs[0]!)} — its first argument must match the inputs struct ${describeType(inputType)}`);
            }
            calcArity = 1;
        } else if (fnInputs.length === 2) {
            if (!isTypeEqual(fnInputs[0]!, inputType)) {
                throw new Error(`Sheet: ${where} \`calculate\` takes ${describeType(fnInputs[0]!)} — its first argument must match the inputs struct ${describeType(inputType)}`);
            }
            if (!isTypeEqual(fnInputs[1]!, bridge.ctxType)) {
                throw new Error(`Sheet: ${where} \`calculate\` second argument does not match this sheet's context type`);
            }
            calcArity = 2;
        } else {
            throw new Error(`Sheet: ${where} \`calculate\` must take 1 argument (inputs) or 2 arguments (inputs, ctx) — got ${fnInputs.length}`);
        }
        if (t.output === undefined || !isValidCalculatedOutput(t.output, outputType)) {
            throw new Error(`Sheet: ${where} \`calculate\` returns ${t.output === undefined ? "nothing" : describeType(t.output)} — it must return ${describeType(outputType)}, Option<${describeType(outputType)}>, or CalculatedResult<${describeType(outputType)}>`);
        }
        rawCalcFn = expr;
        calcOut = t.output;
    }

    const calculateWire = East.function([BlobType, SheetContextType], SheetCalculatedResultType, ($, bytes, ctx) => {
        const inputs = $.const(bytes.decodeBeast(inputType, "v2"));
        if (calcArity === 1) {
            const fn = $.const(rawCalcFn as unknown as ExprType<FunctionType<[StructType], EastType>>);
            return normalizeCalculatedResult(fn(inputs), calcOut, outputType, cellTag);
        }
        const fn = $.const(rawCalcFn as unknown as ExprType<FunctionType<[StructType, StructType], EastType>>);
        const bc = $.const(bridge.bridgeCtx);
        const typedCtx = $.let(bc(ctx), bridge.ctxType);
        return normalizeCalculatedResult(fn(inputs, typedCtx), calcOut, outputType, cellTag);
    });

    // 2. Compile optional `initial` → OptionType(FunctionType([SheetCellType, SheetContextType], OptionType(BlobType))).
    const initialFnType = FunctionType([SheetCellType, SheetContextType], OptionType(BlobType));
    let initialWire: ExprType<OptionType<typeof initialFnType>> = East.value(none, OptionType(initialFnType));
    if (cfg.initial !== undefined) {
        const currentOptType = OptionType(outputType);
        const decodeCurrent = (cell: ExprType<SheetCellType>): ExprType<OptionType<EastType>> =>
            cell.match(
                { [cellTag]: (_$: unknown, v: ExprType<EastType>) => East.value(some(v) as never, currentOptType) } as never,
                (_$: unknown) => East.value(none, currentOptType),
            ) as ExprType<OptionType<EastType>>;
        const encodeInputResult = (res: ExprType<EastType>, resType: EastType): ExprType<OptionType<BlobType>> => {
            if (optionPayload(resType) !== undefined) {
                return (res as unknown as ExprType<OptionType<StructType>>).match({
                    some: (_$, inp) => East.value(some(East.Blob.encodeBeast(inp, "v2")), OptionType(BlobType)),
                    none: () => East.value(none, OptionType(BlobType)),
                }) as ExprType<OptionType<BlobType>>;
            }
            return East.value(some(East.Blob.encodeBeast(res, "v2")), OptionType(BlobType));
        };

        if (typeof cfg.initial === "function" && !(cfg.initial instanceof Expr)) {
            const fn = East.function([currentOptType, bridge.ctxType], undefined, (_$, cur, ctx) =>
                (cfg.initial as (c: ExprType<OptionType<EastType>>, x: ExprType<StructType>) => SubtypeExprOrValue<EastType>)(cur, ctx));
            const out = (Expr.type(fn as Expr<EastType>) as FunctionType).output as EastType;
            const outInner = optionPayload(out) ?? out;
            if (!isTypeEqual(outInner, inputType)) {
                throw new Error(`Sheet: ${where} \`initial\` returns ${describeType(out)} — it must return ${describeType(inputType)} or Option<${describeType(inputType)}>`);
            }
            const wrapped = East.function([SheetCellType, SheetContextType], OptionType(BlobType), ($, cell, ctx) => {
                const initFn = $.const(fn as unknown as ExprType<FunctionType<[OptionType<EastType>, StructType], EastType>>);
                const bc = $.const(bridge.bridgeCtx);
                const current = $.const(decodeCurrent(cell));
                const typedCtx = $.let(bc(ctx), bridge.ctxType);
                return encodeInputResult(initFn(current, typedCtx), out);
            });
            initialWire = East.value(some(wrapped), OptionType(initialFnType));
        } else {
            // Either a pre-built East.function or a static input struct expression/value.
            let asExpr: ExprType<EastType>;
            try {
                asExpr = cfg.initial instanceof Expr
                    ? cfg.initial as ExprType<EastType>
                    : East.value(cfg.initial as SubtypeExprOrValue<EastType>, inputType) as ExprType<EastType>;
            } catch {
                throw new Error(`Sheet: ${where} \`initial\` does not match ${describeType(inputType)}`);
            }
            const t = typeOf(asExpr) as { type: string; inputs?: EastType[]; output?: EastType };
            if (t.type === "Function") {
                const fnInputs = t.inputs ?? [];
                const out = t.output;
                if (out === undefined || !isTypeEqual(optionPayload(out) ?? out, inputType)) {
                    throw new Error(`Sheet: ${where} \`initial\` returns ${out === undefined ? "nothing" : describeType(out)} — it must return ${describeType(inputType)} or Option<${describeType(inputType)}>`);
                }
                if (fnInputs.length === 1 && isTypeEqual(fnInputs[0]!, currentOptType)) {
                    const wrapped = East.function([SheetCellType, SheetContextType], OptionType(BlobType), ($, cell, _ctx) => {
                        const initFn = $.const(asExpr as unknown as ExprType<FunctionType<[OptionType<EastType>], EastType>>);
                        return encodeInputResult(initFn(decodeCurrent(cell)), out);
                    });
                    initialWire = East.value(some(wrapped), OptionType(initialFnType));
                } else if (fnInputs.length === 2 && isTypeEqual(fnInputs[0]!, currentOptType) && isTypeEqual(fnInputs[1]!, bridge.ctxType)) {
                    const wrapped = East.function([SheetCellType, SheetContextType], OptionType(BlobType), ($, cell, ctx) => {
                        const initFn = $.const(asExpr as unknown as ExprType<FunctionType<[OptionType<EastType>, StructType], EastType>>);
                        const bc = $.const(bridge.bridgeCtx);
                        return encodeInputResult(initFn(decodeCurrent(cell), $.let(bc(ctx), bridge.ctxType)), out);
                    });
                    initialWire = East.value(some(wrapped), OptionType(initialFnType));
                } else {
                    throw new Error(`Sheet: ${where} \`initial\` function must take (${describeType(currentOptType)}) or (${describeType(currentOptType)}, ctx)`);
                }
            } else if (isTypeEqual(t as EastType, inputType)) {
                const encoded = East.Blob.encodeBeast(asExpr, "v2");
                const wrapped = East.function([SheetCellType, SheetContextType], OptionType(BlobType), () =>
                    East.value(some(encoded), OptionType(BlobType)));
                initialWire = East.value(some(wrapped), OptionType(initialFnType));
            } else {
                throw new Error(`Sheet: ${where} \`initial\` has type ${describeType(t as EastType)} — expected ${describeType(inputType)} or a function returning it`);
            }
        }
    }

    // 3. Compile dynamic `note` and `readonly` items into one batched `evaluateContext` function.
    const dynamicFns: { fn: ExprType<FunctionType<[StructType], EastType>>; optional: boolean }[] = [];
    const wireItems = items.map((item, idx): ExprType<SheetCalculatedItemType> => {
        if (item.kind === "field") {
            return East.value(variant("field", item.name), SheetCalculatedItemType);
        }
        if (item.kind === "note") {
            const tone = resolveTag(item.tone, SheetCalculatedNoteToneType);
            if (item.dynamicFn !== undefined) {
                const fn = East.function([bridge.ctxType], undefined, (_$, ctx) => item.dynamicFn!(ctx));
                const out = (Expr.type(fn as Expr<EastType>) as FunctionType).output as EastType;
                const opt = optionPayload(out);
                if (!isTypeEqual(opt ?? out, StringType)) {
                    throw new Error(`Sheet: ${where} \`inputs[${idx}]\` note function returns ${describeType(out)} — it must return String or Option<String>`);
                }
                const dynIndex = BigInt(dynamicFns.length);
                dynamicFns.push({ fn: fn as unknown as ExprType<FunctionType<[StructType], EastType>>, optional: opt !== undefined });
                return East.value(variant("note", {
                    tone,
                    staticText:   none,
                    dynamicIndex: some(dynIndex),
                }) as unknown as SubtypeExprOrValue<SheetCalculatedItemType>, SheetCalculatedItemType);
            }
            return East.value(variant("note", {
                tone,
                staticText:   some(item.staticText!),
                dynamicIndex: none,
            }) as unknown as SubtypeExprOrValue<SheetCalculatedItemType>, SheetCalculatedItemType);
        }
        const fn = East.function([bridge.ctxType], undefined, (_$, ctx) => item.dynamicFn(ctx));
        const out = (Expr.type(fn as Expr<EastType>) as FunctionType).output as EastType;
        const opt = optionPayload(out);
        if (!isTypeEqual(opt ?? out, StringType)) {
            throw new Error(`Sheet: ${where} \`inputs[${idx}]\` readonly "${String(item.label)}" returns ${describeType(out)} — it must return String or Option<String>`);
        }
        const dynIndex = BigInt(dynamicFns.length);
        dynamicFns.push({ fn: fn as unknown as ExprType<FunctionType<[StructType], EastType>>, optional: opt !== undefined });
        return East.value(variant("readonly", {
            label:        item.label,
            help:         item.help !== undefined ? some(item.help) : none,
            dynamicIndex: dynIndex,
        }) as unknown as SubtypeExprOrValue<SheetCalculatedItemType>, SheetCalculatedItemType);
    });

    const evalCtxFnType = FunctionType([SheetContextType], ArrayType(OptionType(StringType)));
    const evaluateContextWire: ExprType<OptionType<typeof evalCtxFnType>> = dynamicFns.length === 0
        ? East.value(none, OptionType(evalCtxFnType))
        : East.value(some(East.function([SheetContextType], ArrayType(OptionType(StringType)), ($, ctx) => {
            const bc = $.const(bridge.bridgeCtx);
            const typedCtx = $.let(bc(ctx), bridge.ctxType);
            const values = dynamicFns.map(({ fn, optional }) => {
                const f = $.const(fn);
                const res = f(typedCtx);
                return optional
                    ? res as unknown as ExprType<OptionType<StringType>>
                    : East.value(some(res as ExprType<StringType>), OptionType(StringType));
            });
            return East.value(values, ArrayType(OptionType(StringType)));
        })), OptionType(evalCtxFnType));

    // 4. Optional `uom`, `unit`, `format`, `print`, `outputLabel`, `actionLabel`.
    let uomWire: ExprType<OptionType<DictType<StringType, StringType>>> = East.value(none, OptionType(DictType(StringType, StringType)));
    if (cfg.uom !== undefined) {
        if (driver === undefined) {
            throw new Error(`Sheet: ${where} reads \`uom\` off the driver's row, but the sheet declares no driver — pass \`driver={Sheet.driver(…)}\``);
        }
        const uomFn = East.function([driver.rowType], StringType, (_$, d) => cfg.uom!(d));
        const byDriver = driver.data.toDict((_$, d) => driver.keyFn(d), (_$, d) => uomFn(d));
        uomWire = East.value(some(byDriver), OptionType(DictType(StringType, StringType)));
    }

    const printFnType = FunctionType([SheetCellType], StringType);
    const printWire: ExprType<OptionType<typeof printFnType>> = printFn === undefined
        ? East.value(none, OptionType(printFnType))
        : East.value(some(East.function([SheetCellType], StringType, ($, cell) => {
            const p = $.const(printFn);
            return cell.match(
                { [cellTag]: (_$: unknown, v: ExprType<EastType>) => p(v) } as never,
                (_$: unknown) => East.value("", StringType),
            ) as ExprType<StringType>;
        })), OptionType(printFnType));

    return East.value({
        inputType:       toEastTypeValue(inputType),
        outputType:      toEastTypeValue(outputType),
        specs:           East.value(specs as unknown as SubtypeExprOrValue<ArrayType<typeof FieldSpecType>>, ArrayType(FieldSpecType)),
        items:           East.value(wireItems, ArrayType(SheetCalculatedItemType)),
        overrideSpec:    overrideSpec !== undefined
            ? East.value(some(overrideSpec as unknown as SubtypeExprOrValue<typeof FieldSpecType>), OptionType(FieldSpecType))
            : East.value(none, OptionType(FieldSpecType)),
        outputLabel:     cfg.outputLabel !== undefined ? some(cfg.outputLabel) : none,
        actionLabel:     cfg.actionLabel !== undefined ? some(cfg.actionLabel) : none,
        unit:            cfg.unit !== undefined ? some(cfg.unit) : none,
        uom:             uomWire,
        format:          cfg.format !== undefined ? some(East.value(cfg.format, TickFormatType)) : none,
        print:           printWire,
        calculate:       calculateWire,
        initial:         initialWire,
        evaluateContext: evaluateContextWire,
    } as unknown as SubtypeExprOrValue<SheetCalculatedKindType>, SheetCalculatedKindType);
}
