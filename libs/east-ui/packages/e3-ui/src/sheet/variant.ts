/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Sheet.column.variant` & `Record.column.variant` (east-workspace#1955) —
 * typed variant columns with an inline select tag picker, conditional typed
 * value subcells, `Dict` (`each`) grouped-column support, and parity with
 * the existing `FieldForm` inspector.
 *
 * The builder only captures. {@link describeVariant} checks the declaration
 * against the row type and register key types at build time;
 * {@link buildVariantKind} compiles it into the closed wire kind over the
 * sheet's bridge; {@link buildVariantCodec} projects a variant value into its
 * wire cell (`SheetVariantCellType`) and decodes it back.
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
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    isTypeEqual,
    none,
    some,
    toEastTypeValue,
    variant,
    type BlockBuilder,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
} from "@elaraai/east";
import { StatusValueType, type StatusValueLiteral } from "@elaraai/east-ui";
import {
    FieldEditorType,
    FieldSpecType,
    TickFormatType,
    fieldSpecs,
    resolveTag,
    spellOut,
    type FieldEditorValue,
    type FieldHints,
    type FieldSpecValue,
} from "@elaraai/east-ui/internal";
import {
    SheetCellType,
    SheetCheckType,
    SheetContextType,
    SheetLinkType,
    SheetLookType,
    SheetOptionsRuleType,
    SheetSidesType,
    SheetSidesValueType,
    SheetStoreType,
    SheetVariantCaseType,
    SheetVariantCellType,
    SheetVariantKindType,
    SheetVariantSubcellType,
    SheetVariantValueType,
    sheetRuleCell,
    type SheetColumnKindLiteral,
} from "./types.js";
import {
    SheetCellsType,
    cellOfFieldValue,
    cellOfPayload,
    cellTagOf,
    describeType,
    fieldUnits,
    optionPayload,
    typeOf,
    type SheetColumnMeta,
    type SheetKeyCodec,
    type SheetRuleCellMeta,
    type SheetStepsCodec,
} from "./column-meta.js";
import { lockRules, memberKinds, multipleOpt, optionOf } from "./column-kind.js";
import { KEYED_KINDS, SCALAR_PAYLOAD, customPayload, keyCodecOf, stepsOf } from "./describe-helpers.js";
import {
    column,
    type SheetColumn,
    type SheetColumnBaseConfig,
    type SheetFieldKey,
    type SheetFromDataColumn,
    type SheetFromDataConfig,
} from "./columns.js";
import { RECORD_COLUMN_KINDS } from "./record-columns.js";
import { buildComplete } from "./actions.js";
import { isExistsCheck, parseLink, printLink, printLinkWith, SheetRegisterMembersType } from "./link.js";
import { wrapArity, wrapCheck, wrapCustomParse, wrapCustomPrint, wrapOptions } from "./wrap-bridge.js";
import type { SheetBridge } from "./bridge.js";
import type { SheetDriverValue, SheetRegisterValue } from "./registers.js";

// ============================================================================
// Public TypeScript contract
// ============================================================================

/** The cases of a variant, by name. */
export type SheetVariantCaseOf<V extends VariantType> = Extract<keyof V["cases"], string>;

/**
 * Shared fields on every case of `Sheet.column.variant` / `Record.column.variant`.
 *
 * @typeParam R - The row type (a grouped sheet's line)
 * @typeParam T - The case's payload type
 * @property label - Full case label shown in the dropdown listbox and inspector (defaults via `spellOut(caseName)`)
 * @property short - Optional compact label shown on the inline cell trigger (defaults to `label`)
 * @property tone - Valence dot and tag colour tone (neutral when omitted)
 * @property aliases - Extra spellings typed entry and paste resolve to this tag
 * @property detail - Hover/strip detail, handed the tag's typed value and the row
 */
export interface SheetVariantCaseBase<R extends StructType, T extends EastType> {
    /** Full case label (used in dropdown listbox and inspector; defaults via `spellOut(caseName)`). */
    label?: SubtypeExprOrValue<StringType>;
    /** Optional compact label shown on the inline cell trigger (defaults to `label`). */
    short?: SubtypeExprOrValue<StringType>;
    /** Valence dot and tag colour tone (neutral when omitted). */
    tone?: StatusValueLiteral;
    /** Extra spellings typed entry and paste resolve to this tag. */
    aliases?: SubtypeExprOrValue<ArrayType<StringType>>;
    /** Hover/strip detail, handed the tag's typed value and the row. */
    detail?: (value: ExprType<T>, row: ExprType<R>) => SubtypeExprOrValue<StringType | OptionType<StringType>>;
}

/**
 * Configuration for one case of a variant column, keyed by its payload type `T`.
 *
 * @remarks
 * - `NullType` cases take no `cell` and no `default` (rendered with no divider or value subcell).
 * - `Sheet.Types.Link` cases require a `Sheet.column.set` or `Sheet.column.link` `cell`.
 * - Other `StructType` cases take optional `default`, `summary`, and `fields` (`FieldHints`), with no `cell`.
 * - All other payload types require `cell` — an existing `Sheet.column.*` / `Record.column.*` builder contravariantly checked against `T` — plus optional `default`.
 *
 * @typeParam R - The row type (a grouped sheet's line)
 * @typeParam T - The case's payload type
 */
export type SheetVariantCase<R extends StructType, T extends EastType> =
    T extends NullType
        ? SheetVariantCaseBase<R, T> & {
            /** `NullType` cases carry no value subcell. */
            cell?: never;
            /** `NullType` cases carry no default payload. */
            default?: never;
        }
        : T extends typeof SheetLinkType
            ? SheetVariantCaseBase<R, T> & {
                /** Default payload seeded when switching into this case (static value or row function). */
                default?: SubtypeExprOrValue<T> | ((row: ExprType<R>) => SubtypeExprOrValue<T>);
                /** Link/set subcell matching `Sheet.Types.Link`. */
                cell: SheetColumn<R, T>;
            }
            : T extends StructType
                ? SheetVariantCaseBase<R, T> & {
                    /** Default payload seeded when switching into this case (static value or row function). */
                    default?: SubtypeExprOrValue<T> | ((row: ExprType<R>) => SubtypeExprOrValue<T>);
                    /** Compact inline summary for the struct payload, over `(value, row)`. */
                    summary?: (value: ExprType<T>, row: ExprType<R>) => SubtypeExprOrValue<StringType | OptionType<StringType>>;
                    /** `Sheet.field.*` / `Record.field.*` hints for the struct's fields in the popover and inspector. */
                    fields?: FieldHints<T["fields"]>;
                    /** Struct cases are edited via `FieldForm` (`fields` + `summary`) rather than a single-cell `cell` builder. */
                    cell?: never;
                }
                : SheetVariantCaseBase<R, T> & {
                    /** Default payload seeded when switching into this case (static value or row function). */
                    default?: SubtypeExprOrValue<T> | ((row: ExprType<R>) => SubtypeExprOrValue<T>);
                    /** Conditional value subcell — contravariantly type-checked against `T`. */
                    cell: SheetColumn<R, T>;
                };

/**
 * Config for `Sheet.column.variant(R, V, config)` and `Record.column.variant(R, V, config)`.
 *
 * @typeParam R - The row type (a grouped sheet's line)
 * @typeParam V - The variant type
 * @property cases - Exhaustive map of every case of `V` in declaration order (UI order)
 */
export interface SheetVariantConfig<R extends StructType, V extends VariantType>
    extends Omit<SheetColumnBaseConfig<R, V>, "fill"> {
    /** Exhaustive map of every case of `V` to its tag config and conditional value subcell. */
    cases: { [C in SheetVariantCaseOf<V>]: SheetVariantCase<R, V["cases"][C]> };
    /** Optional CSS width for the inline tag select rail (e.g. `"84px"`); auto-sized per column from the widest case label when omitted. */
    tagWidth?: SubtypeExprOrValue<StringType>;
}

/** Erased case config carried internally on a built variant column. @internal */
export interface SheetAnyVariantCase {
    label?: SubtypeExprOrValue<StringType>;
    short?: SubtypeExprOrValue<StringType>;
    tone?: StatusValueLiteral;
    aliases?: SubtypeExprOrValue<ArrayType<StringType>>;
    detail?: (value: ExprType<EastType>, row: ExprType<StructType>) => SubtypeExprOrValue<StringType | OptionType<StringType>>;
    default?: unknown;
    summary?: (value: ExprType<EastType>, row: ExprType<StructType>) => SubtypeExprOrValue<StringType | OptionType<StringType>>;
    fields?: Record<string, unknown>;
    cell?: SheetColumn<StructType, EastType>;
}

/** Erased variant column config carried internally. @internal */
export interface SheetAnyVariantConfig extends Omit<SheetColumnBaseConfig<StructType, EastType>, "fill"> {
    cases: Record<string, SheetAnyVariantCase>;
    tagWidth?: SubtypeExprOrValue<StringType>;
}

/**
 * A variant column — `Sheet.column.variant(R, V, { cases })` /
 * `Record.column.variant(R, V, { cases })` (east-workspace#1955): an inline
 * select tag picker paired with each case's conditional typed value subcell.
 *
 * @remarks
 * Sits on a `V` or `Option<V>` field, or with `each` makes one column per
 * member of a register (e.g. `Dict<K, V>`) or per field of a struct
 * ({@link SheetFromDataInput}). Every case of `V` is declared exhaustively in
 * `cases` in UI order, reusing `Sheet.column.*` / `Record.column.*` builders
 * directly as conditional value subcells.
 *
 * @typeParam R - The host's row type
 * @typeParam V - The variant type
 * @param rowType - The row type value
 * @param variantType - The variant type value
 * @param config - The column config and exhaustive `cases` map
 * @returns A typed column accepted on `V`, `Option<V>`, or (with `each`) `Dict<K, V>` / struct fields
 */
export function variantColumn<R extends StructType, V extends VariantType, F extends SheetFieldKey<R> | undefined = undefined>(
    rowType: R,
    variantType: V,
    config: SheetFromDataConfig<SheetVariantConfig<R, V>, V, F>,
): SheetFromDataColumn<R, F>;
export function variantColumn<R extends StructType, V extends VariantType>(
    rowType: R,
    variantType: V,
    config: SheetVariantConfig<R, V>,
): SheetColumn<R, V | OptionType<V>>;
export function variantColumn<R extends StructType, V extends VariantType>(
    rowType: R,
    variantType: V,
    config: object,
): SheetColumn<R, EastType> {
    return column(rowType, "variant", config, { variantType });
}

// ============================================================================
// Internal metadata & codec
// ============================================================================

/** The allowed subcell kinds inside a variant column case. @internal */
export type SheetVariantSubcellKind =
    | "empty" | "text" | "integer" | "quantity" | "date"
    | "reference" | "enum" | "set" | "link" | "custom"
    | "boolean" | "toggle" | "cycle" | "person" | "form";

/** Value arms of {@link SheetVariantValueType} used for valid payloads. @internal */
export type SheetVariantValueTag = "Null" | "Boolean" | "Integer" | "Float" | "String" | "DateTime" | "Link" | "Blob";

/** One validated case of a variant column, ready for codec, wire kind, and inspector form emission. @internal */
export interface SheetVariantCaseMeta {
    /** Case name in `V["cases"]`. */
    name: string;
    /** Case payload East type (as declared in `V["cases"]`). */
    valueType: EastType;
    /** Whether `valueType` is an `Option<...>` wrapper; holds its payload type when so. */
    caseOptional?: EastType;
    /** Author's case config. */
    config: SheetAnyVariantCase;
    /** Resolved subcell kind. */
    subcellKind: SheetVariantSubcellKind;
    /** Wire payload arm in `SheetVariantValueType`. */
    valueTag: SheetVariantValueTag;
    /** Inner `SheetColumn` when `cell` was provided. */
    innerCol?: SheetColumn<StructType, EastType>;
    /** Register name referenced by this case's subcell, if any. */
    register?: string;
    /** Synthetic steps codec when inner cell is `Record.column.cycle(R, InnerV, { steps })`. */
    steps?: SheetStepsCodec;
    /** Key codec when inner register is keyed by non-String or steps. */
    keys?: SheetKeyCodec;
    /** Storage form when inner cell is `set` / `link` (`"link"` or `"string"`). */
    linkForm?: "link" | "string";
    /** `FieldSpecValue`s for `subcellKind === "form"` (`StructType` or nested `VariantType`). */
    formSpecs?: FieldSpecValue[];
    /** Nested variant metadata when inner `cell` is itself a `variant` column. */
    nested?: SheetVariantMeta;
    /** Static default expression (of `valueType`) when `default` was given as a value. */
    defaultStatic?: ExprType<EastType>;
    /** Dynamic default function `(row) => valueType` when `default` was given as a function. */
    defaultFn?: ExprType<FunctionType<[StructType], EastType>>;
    /** Compiled `summary` callback `(caseValue, row) => String | Option<String>`. */
    summaryFn?: ExprType<FunctionType<[EastType, StructType], EastType>>;
    /** Whether `summaryFn` returns `Option<String>`. */
    summaryOptional?: boolean | undefined;
    /** Compiled `detail` callback `(caseValue, row) => String | Option<String>`. */
    detailFn?: ExprType<FunctionType<[EastType, StructType], EastType>>;
    /** Whether `detailFn` returns `Option<String>`. */
    detailOptional?: boolean | undefined;
}

/** Compiled metadata and codec carried on `SheetColumnMeta.variant`. @internal */
export interface SheetVariantMeta {
    /** The variant East type `V`. */
    variantType: VariantType;
    /** Validated cases in author declaration order. */
    cases: readonly SheetVariantCaseMeta[];
    /** `V` → `SheetCellType` (`Variant` arm) when no case uses a register-dependent string link parser. */
    encode: ExprType<FunctionType<[VariantType], SheetCellType>>;
    /** `SheetVariantCellType` → `Option<V>` (`none` when tag is unknown or payload is missing/invalid). */
    decode: ExprType<FunctionType<[SheetVariantCellType], OptionType<VariantType>>>;
    /** Registers referenced by any inner subcell or struct field hint (for `root.ts` validation). */
    referencedRegisters: readonly { caseName: string; register: string }[];
    /** Synthetic `$steps:...` registers created by inner `cycle(R, InnerV, { steps })` subcells. */
    stepsRegisters: readonly { register: string; steps: SheetStepsCodec }[];
    /** Record-only subcells used inside this variant (refused on `<Sheet>` in `root.ts`). */
    recordOnlyCases: readonly { caseName: string; kind: SheetColumnKindLiteral }[];
    /** Driver row types required by inner subcells (checked against `driver` in `root.ts`). */
    driverCases: readonly { caseName: string; kind: SheetColumnKindLiteral; driverType: StructType }[];
    /** Whether any case declares a `summary` callback. */
    hasSummary: boolean;
    /** Whether any case uses a `String`-backed `set`/`link` subcell requiring register members to parse/print. */
    hasStringLink: boolean;
    /** Optional author-configured CSS width for the inline tag select rail. */
    tagWidth?: SubtypeExprOrValue<StringType>;
}

// ============================================================================
// Validation constants
// ============================================================================

/** Subcell kinds permitted inside a variant case's `cell`. */
const ALLOWED_SUBCELL_KINDS: ReadonlySet<SheetColumnKindLiteral> = new Set<SheetColumnKindLiteral>([
    "text", "integer", "quantity", "date", "reference", "enum", "set", "link", "custom",
    "boolean", "toggle", "cycle", "person", "variant",
]);

/** Outer-only column options refused on an inner `cell`. */
const OUTER_ONLY_OPTIONS: readonly string[] = [
    "header", "sub", "width", "group", "each", "groups", "field", "read", "write",
    "value", "mark", "fill", "editable", "detail",
];

// ============================================================================
// Build-time validation (`describeVariant`)
// ============================================================================

/** Read a literal label string for a case (`label` if literal string, else `spellOut(caseName)`). */
function caseLabelLiteral(caseName: string, label: SubtypeExprOrValue<StringType> | undefined): string {
    return typeof label === "string" ? label : spellOut(caseName);
}

/**
 * Derive the `FieldSpecValue`s for a nested variant column (used when a case's
 * payload is itself a `VariantType` with a `variant` inner cell, for both the
 * anchored `FieldForm` popover and the inspector).
 */
function nestedVariantFormSpecs(prefix: readonly string[], nested: SheetVariantMeta, label: string, optional = false): FieldSpecValue[] {
    const out: FieldSpecValue[] = [];
    const options = nested.cases.map((c) => ({
        case: c.name,
        label: caseLabelLiteral(c.name, c.config.label),
    }));
    out.push({
        path: [...prefix],
        label,
        help: none,
        group: none,
        type: toEastTypeValue(optional ? OptionType(nested.variantType) : nested.variantType),
        optional,
        editor: variant("select", options),
    });
    for (const c of nested.cases) {
        if (c.subcellKind === "empty") continue;
        const childPath = [...prefix, c.name];
        const childLabel = caseLabelLiteral(c.name, c.config.label);
        if (c.nested !== undefined) {
            out.push(...nestedVariantFormSpecs(childPath, c.nested, childLabel, c.caseOptional !== undefined));
        } else if (c.formSpecs !== undefined) {
            for (const spec of c.formSpecs) {
                out.push({ ...spec, path: [...childPath, ...spec.path] });
            }
        } else {
            out.push({
                path: childPath,
                label: childLabel,
                help: none,
                group: none,
                type: toEastTypeValue(c.subcellKind === "custom" ? (c.caseOptional !== undefined ? OptionType(StringType) : StringType) : c.valueType),
                optional: optionPayload(c.valueType) !== undefined,
                editor: subcellFieldEditor(c),
            });
        }
    }
    return out;
}

/**
 * Validate a variant column declaration against its row type, field (or `each`
 * element) type, and declared register key types, compiling its codec and
 * metadata.
 *
 * @param key - The column key
 * @param col - The built variant column
 * @param rowType - The row type (a grouped sheet's line)
 * @param registerKeys - Each declared register's key type, by name
 * @param options - Optional context (`each` bypasses field type check here because `describeFromData` checks the `Dict`/struct shape; `pathPrefix` disambiguates nested variant errors/registers)
 * @returns The validated metadata and compiled codec
 * @throws Error naming the column and offending case on any invalid declaration
 * @internal
 */
export function describeVariant(
    key: string,
    col: SheetColumn<StructType, EastType>,
    rowType: StructType,
    registerKeys: ReadonlyMap<string, EastType>,
    options: { fieldType?: EastType; isOption?: boolean; pathPrefix?: string; skipFieldCheck?: boolean } = {},
): SheetVariantMeta {
    const prefix = options.pathPrefix ?? key;
    const where = `Sheet: variant column "${prefix}"`;
    const variantType = col.variantType;
    if (variantType === undefined || variantType.type !== "Variant") {
        throw new Error(`${where} names no variant — Sheet.column.variant(RowType, VariantType, { cases })`);
    }
    if (!options.skipFieldCheck && options.fieldType !== undefined) {
        const unwrapped = options.isOption === true
            ? optionPayload(options.fieldType) ?? options.fieldType
            : options.fieldType;
        if (!isTypeEqual(unwrapped, variantType)) {
            throw new Error(`${where} sits on a ${describeType(options.fieldType)} field — it must sit on a field of its variant or an Option of it`);
        }
    }
    const cfg = col.config as unknown as SheetAnyVariantConfig & { fill?: unknown; value?: unknown };
    if (cfg.fill !== undefined) {
        throw new Error(`${where} takes no \`fill\` — a variant column is edited via its tag picker and conditional subcell`);
    }
    if (cfg.value !== undefined) {
        throw new Error(`${where} takes no \`value\` — it shows and edits the variant field directly`);
    }
    const rawCases = cfg.cases;
    if (rawCases === undefined || typeof rawCases !== "object") {
        throw new Error(`${where} requires \`cases\` mapping every case of the variant`);
    }
    const variantCases = variantType.cases as Record<string, EastType>;
    const variantNames = Object.keys(variantCases);
    if (variantNames.length === 0) {
        throw new Error(`${where} targets an empty VariantType with no cases — declare at least one case`);
    }
    const declaredNames = Object.keys(rawCases);
    const missing = variantNames.filter((n) => !declaredNames.includes(n));
    const stray = declaredNames.filter((n) => !variantNames.includes(n));
    if (missing.length > 0) {
        throw new Error(`${where} declares no case for ${missing.map((n) => `"${n}"`).join(", ")} — \`cases\` must name every case of the variant`);
    }
    if (stray.length > 0) {
        throw new Error(`${where} declares ${stray.map((n) => `"${n}"`).join(", ")}, ${stray.length === 1 ? "a case" : "cases"} the variant does not have (${variantNames.join(", ")})`);
    }

    const referencedRegisters: { caseName: string; register: string }[] = [];
    const stepsRegisters: { register: string; steps: SheetStepsCodec }[] = [];
    const recordOnlyCases: { caseName: string; kind: SheetColumnKindLiteral }[] = [];
    const driverCases: { caseName: string; kind: SheetColumnKindLiteral; driverType: StructType }[] = [];
    let hasSummary = false;
    let hasStringLink = false;

    // Preserve author declaration order!
    const describedCases: SheetVariantCaseMeta[] = [];
    for (const caseName of declaredNames) {
        const valueType = variantCases[caseName]!;
        const caseOptional = optionPayload(valueType);
        const payloadType = caseOptional ?? valueType;
        const caseCfg = rawCases[caseName]!;
        const caseWhere = `${where} case "${caseName}"`;
        const isNull = isTypeEqual(valueType, NullType);
        const isStruct = valueType.type === "Struct" && !isTypeEqual(valueType, SheetLinkType);

        // Validate `detail` callback if supplied.
        let detailFn: ExprType<FunctionType<[EastType, StructType], EastType>> | undefined;
        let detailOptional: boolean | undefined;
        if (caseCfg.detail !== undefined) {
            if (typeof caseCfg.detail !== "function") {
                throw new Error(`${caseWhere} has a \`detail\` that is not a function — give it (value, row) => String or Option<String>`);
            }
            const fn = East.function([valueType, rowType], undefined, (_$, v, r) => caseCfg.detail!(v, r) as SubtypeExprOrValue<EastType>) as unknown as ExprType<FunctionType<[EastType, StructType], EastType>>;
            const out = (Expr.type(fn as never) as FunctionType).output as EastType;
            const optOut = optionPayload(out);
            if (!isTypeEqual(optOut ?? out, StringType)) {
                throw new Error(`${caseWhere} has a \`detail\` returning ${describeType(out)} — it must return String or Option<String>`);
            }
            detailFn = fn;
            detailOptional = optOut !== undefined;
        }

        // Validate `summary` callback if supplied.
        let summaryFn: ExprType<FunctionType<[EastType, StructType], EastType>> | undefined;
        let summaryOptional: boolean | undefined;
        if (caseCfg.summary !== undefined) {
            if (!isStruct) {
                throw new Error(`${caseWhere} has a \`summary\` on a ${describeType(valueType)} case — \`summary\` is only for StructType cases`);
            }
            if (typeof caseCfg.summary !== "function") {
                throw new Error(`${caseWhere} has a \`summary\` that is not a function — give it (value, row) => String or Option<String>`);
            }
            const fn = East.function([valueType, rowType], undefined, (_$, v, r) => caseCfg.summary!(v, r) as SubtypeExprOrValue<EastType>) as unknown as ExprType<FunctionType<[EastType, StructType], EastType>>;
            const out = (Expr.type(fn as never) as FunctionType).output as EastType;
            const optOut = optionPayload(out);
            if (!isTypeEqual(optOut ?? out, StringType)) {
                throw new Error(`${caseWhere} has a \`summary\` returning ${describeType(out)} — it must return String or Option<String>`);
            }
            summaryFn = fn;
            summaryOptional = optOut !== undefined;
            hasSummary = true;
        }

        if (caseCfg.fields !== undefined && !isStruct) {
            throw new Error(`${caseWhere} has \`fields\` on a ${describeType(valueType)} case — \`fields\` hints are only for StructType cases`);
        }

        // NullType case: refuse `cell` and `default`.
        if (isNull) {
            if (caseCfg.cell !== undefined) {
                throw new Error(`${caseWhere} is a NullType case and takes no \`cell\` — remove \`cell\` so the case renders with no value subcell`);
            }
            if (caseCfg.default !== undefined) {
                throw new Error(`${caseWhere} is a NullType case and takes no \`default\` — remove \`default\``);
            }
            describedCases.push({
                name: caseName,
                valueType,
                config: caseCfg,
                subcellKind: "empty",
                valueTag: "Null",
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Validate `default` (static value or `(row) => valueType`).
        let defaultStatic: ExprType<EastType> | undefined;
        let defaultFn: ExprType<FunctionType<[StructType], EastType>> | undefined;
        if (caseCfg.default !== undefined) {
            if (typeof caseCfg.default === "function") {
                const fn = East.function([rowType], undefined, (_$, r) => (caseCfg.default as (row: ExprType<StructType>) => SubtypeExprOrValue<EastType>)(r)) as unknown as ExprType<FunctionType<[StructType], EastType>>;
                const out = (Expr.type(fn as never) as FunctionType).output as EastType;
                if (!isTypeEqual(out, valueType)) {
                    throw new Error(`${caseWhere} has a \`default\` returning ${describeType(out)} — it must return ${describeType(valueType)}`);
                }
                defaultFn = fn;
            } else {
                let expr: ExprType<EastType>;
                try {
                    expr = East.value(caseCfg.default as SubtypeExprOrValue<EastType>, valueType) as ExprType<EastType>;
                } catch {
                    throw new Error(`${caseWhere} has a \`default\` that does not match ${describeType(valueType)}`);
                }
                if (!isTypeEqual(typeOf(expr), valueType)) {
                    throw new Error(`${caseWhere} has a \`default\` of type ${describeType(typeOf(expr))} — it must match ${describeType(valueType)}`);
                }
                defaultStatic = expr;
            }
        }

        const innerCol = caseCfg.cell;

        // StructType without `cell`: edited via anchored `FieldForm` popover + inspector block.
        if (isStruct && innerCol === undefined) {
            let specs: FieldSpecValue[];
            try {
                specs = fieldSpecs(valueType as StructType, (caseCfg.fields ?? {}) as FieldHints<Record<string, EastType>>);
            } catch (err) {
                throw new Error(`${caseWhere} \`fields\` invalid — ${(err as Error).message}`);
            }
            for (const spec of specs) {
                if (spec.editor.type === "reference") {
                    referencedRegisters.push({ caseName: `${caseName}.${spec.path.join(".")}`, register: spec.editor.value.of });
                }
            }
            describedCases.push({
                name: caseName,
                valueType,
                config: caseCfg,
                subcellKind: "form",
                valueTag: "Blob",
                formSpecs: specs,
                ...(defaultStatic !== undefined ? { defaultStatic } : {}),
                ...(defaultFn !== undefined ? { defaultFn } : {}),
                ...(summaryFn !== undefined ? { summaryFn, summaryOptional } : {}),
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Non-NullType, non-StructType requires `cell`.
        if (innerCol === undefined) {
            throw new Error(`${caseWhere} holds ${describeType(valueType)} and requires \`cell\` — pass a Sheet.column.* or Record.column.* builder matching ${describeType(valueType)}`);
        }

        // Validate inner `cell` rowType.
        if (innerCol.rowType !== undefined && innerCol.rowType !== rowType) {
            throw new Error(`${caseWhere}'s \`cell\` was built over a different row type than the sheet's — pass the same StructType to Sheet.column.${innerCol.kind}(RowType, …)`);
        }

        // Refuse outer-only options on inner `cell`.
        const innerCfg = innerCol.config as unknown as Record<string, unknown>;
        for (const opt of OUTER_ONLY_OPTIONS) {
            if (innerCfg[opt] !== undefined) {
                throw new Error(`${caseWhere}'s \`cell\` sets \`${opt}\`, which belongs on the outer variant column (or the case's \`label\`) — remove \`${opt}\` from the inner \`cell\``);
            }
        }

        // Check allowed subcell kind.
        const innerKind = innerCol.kind;
        if (!ALLOWED_SUBCELL_KINDS.has(innerKind)) {
            throw new Error(`${caseWhere}'s \`cell\` uses \`${innerKind}\`, which cannot be a variant subcell — use a value column such as text, integer, quantity, date, reference, enum, set, link, custom, boolean, toggle, cycle, person or variant`);
        }

        // Track Record-only subcell kinds so `root.ts` refuses them on `<Sheet>`.
        if (RECORD_COLUMN_KINDS.has(innerKind)) {
            recordOnlyCases.push({ caseName, kind: innerKind });
        }

        // Track driver row types required by inner subcells.
        if (innerCol.driverType !== undefined) {
            driverCases.push({ caseName, kind: innerKind, driverType: innerCol.driverType });
        }

        // Nested variant case (`cell: Sheet.column.variant(R, InnerV, ...)`).
        if (innerKind === "variant") {
            if (payloadType.type !== "Variant" || innerCol.variantType === undefined || !isTypeEqual(payloadType, innerCol.variantType)) {
                throw new Error(`${caseWhere}'s \`cell\` is a variant column over another type — it must match the case's type ${describeType(payloadType)}`);
            }
            const nested = describeVariant(key, innerCol, rowType, registerKeys, {
                pathPrefix: `${prefix}.${caseName}`,
                skipFieldCheck: true,
            });
            referencedRegisters.push(...nested.referencedRegisters.map((r) => ({ caseName: `${caseName}.${r.caseName}`, register: r.register })));
            stepsRegisters.push(...nested.stepsRegisters);
            recordOnlyCases.push(...nested.recordOnlyCases.map((r) => ({ caseName: `${caseName}.${r.caseName}`, kind: r.kind })));
            driverCases.push(...nested.driverCases.map((r) => ({ caseName: `${caseName}.${r.caseName}`, kind: r.kind, driverType: r.driverType })));
            const formSpecs = nestedVariantFormSpecs([caseName], nested, caseLabelLiteral(caseName, caseCfg.label), caseOptional !== undefined);
            describedCases.push({
                name: caseName,
                valueType,
                ...(caseOptional !== undefined ? { caseOptional } : {}),
                config: caseCfg,
                subcellKind: "form",
                valueTag: "Blob",
                innerCol,
                formSpecs,
                nested,
                ...(defaultStatic !== undefined ? { defaultStatic } : {}),
                ...(defaultFn !== undefined ? { defaultFn } : {}),
                ...(summaryFn !== undefined ? { summaryFn, summaryOptional } : {}),
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Inner `cycle(R, InnerV, { steps })`.
        if (innerKind === "cycle" && innerCol.variantType !== undefined) {
            if (!isTypeEqual(payloadType, innerCol.variantType)) {
                throw new Error(`${caseWhere}'s \`cell\` is a cycle over a different variant — it must match ${describeType(payloadType)}`);
            }
            const steps = stepsOf(key, innerCol, `variant column "${prefix}" case "${caseName}" cycle`, caseName);
            const syntheticReg = `$steps:${prefix}:${caseName}`;
            stepsRegisters.push({ register: syntheticReg, steps });
            describedCases.push({
                name: caseName,
                valueType,
                ...(caseOptional !== undefined ? { caseOptional } : {}),
                config: caseCfg,
                subcellKind: "cycle",
                valueTag: "String",
                innerCol,
                register: syntheticReg,
                steps,
                keys: steps,
                ...(defaultStatic !== undefined ? { defaultStatic } : {}),
                ...(defaultFn !== undefined ? { defaultFn } : {}),
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Inner `custom`.
        if (innerKind === "custom") {
            const { payload: customType, tag: customTag } = customPayload(key, innerCol.config, `variant column "${prefix}" case "${caseName}" custom cell`);
            if (!isTypeEqual(customType, payloadType)) {
                throw new Error(`${caseWhere} custom cell parses to ${describeType(customType)} — it must match the case's type ${describeType(payloadType)}`);
            }
            describedCases.push({
                name: caseName,
                valueType,
                ...(caseOptional !== undefined ? { caseOptional } : {}),
                config: caseCfg,
                subcellKind: "custom",
                valueTag: customTag as SheetVariantValueTag,
                innerCol,
                ...(defaultStatic !== undefined ? { defaultStatic } : {}),
                ...(defaultFn !== undefined ? { defaultFn } : {}),
                ...(summaryFn !== undefined ? { summaryFn, summaryOptional } : {}),
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Inner `set` / `link`.
        if (innerKind === "set" || innerKind === "link") {
            if (innerCol.config.from !== undefined || innerCol.config.to !== undefined) {
                throw new Error(`${caseWhere}'s \`cell\` sets \`from\` / \`to\` — an inner link subcell sits on a single case payload (Sheet.Types.Link or String), never paired row fields`);
            }
            let linkForm: "link" | "string";
            if (isTypeEqual(payloadType, SheetLinkType)) {
                linkForm = "link";
            } else if (isTypeEqual(payloadType, StringType)) {
                linkForm = "string";
                hasStringLink = true;
            } else {
                throw new Error(`${caseWhere}'s ${innerKind} \`cell\` requires Sheet.Types.Link or String — got ${describeType(payloadType)}`);
            }
            if (innerCol.register !== undefined) {
                referencedRegisters.push({ caseName, register: innerCol.register });
            }
            describedCases.push({
                name: caseName,
                valueType,
                ...(caseOptional !== undefined ? { caseOptional } : {}),
                config: caseCfg,
                subcellKind: innerKind,
                valueTag: "Link",
                innerCol,
                ...(innerCol.register !== undefined ? { register: innerCol.register } : {}),
                linkForm,
                ...(defaultStatic !== undefined ? { defaultStatic } : {}),
                ...(defaultFn !== undefined ? { defaultFn } : {}),
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Inner `quantity` with `fieldUnits` refused inside variant case (not a struct-fields each).
        if (innerKind === "quantity" && fieldUnits(innerCol.config.unit) !== undefined) {
            throw new Error(`${caseWhere}'s quantity \`cell\` has a per-field \`unit\` map — pass a single String \`unit\``);
        }

        // Register-keyed subcells (`reference`, `enum`, `person`, `cycle(register)`).
        if (KEYED_KINDS.has(innerKind) && innerCol.register !== undefined) {
            referencedRegisters.push({ caseName, register: innerCol.register });
            const keyType = registerKeys.get(innerCol.register);
            if (keyType !== undefined && !isTypeEqual(payloadType, keyType)) {
                throw new Error(`${caseWhere}'s ${innerKind} \`cell\` names register "${innerCol.register}", keyed by ${describeType(keyType)} — the case holds ${describeType(payloadType)}`);
            }
            const keys: SheetKeyCodec | undefined = keyType !== undefined && !isTypeEqual(keyType, StringType)
                ? keyCodecOf(keyType)
                : undefined;
            describedCases.push({
                name: caseName,
                valueType,
                ...(caseOptional !== undefined ? { caseOptional } : {}),
                config: caseCfg,
                subcellKind: innerKind as SheetVariantSubcellKind,
                valueTag: "String",
                innerCol,
                register: innerCol.register,
                ...(keys !== undefined ? { keys } : {}),
                ...(defaultStatic !== undefined ? { defaultStatic } : {}),
                ...(defaultFn !== undefined ? { defaultFn } : {}),
                ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
            });
            continue;
        }

        // Remaining scalar subcells (`text`, `integer`, `quantity`, `date`, `boolean`, `toggle`).
        const expected = SCALAR_PAYLOAD[innerKind]!;
        if (!isTypeEqual(payloadType, expected)) {
            throw new Error(`${caseWhere}'s ${innerKind} \`cell\` expects ${describeType(expected)} — the case holds ${describeType(payloadType)}`);
        }
        const valueTag = cellTagOf(expected)! as SheetVariantValueTag;
        describedCases.push({
            name: caseName,
            valueType,
            ...(caseOptional !== undefined ? { caseOptional } : {}),
            config: caseCfg,
            subcellKind: innerKind as SheetVariantSubcellKind,
            valueTag,
            innerCol,
            ...(defaultStatic !== undefined ? { defaultStatic } : {}),
            ...(defaultFn !== undefined ? { defaultFn } : {}),
            ...(detailFn !== undefined ? { detailFn, detailOptional } : {}),
        });
    }

    const { encode, decode } = buildVariantCodec(variantType, describedCases);

    return {
        variantType,
        cases: describedCases,
        encode,
        decode,
        referencedRegisters,
        stepsRegisters,
        recordOnlyCases,
        driverCases,
        hasSummary,
        hasStringLink,
        ...(cfg.tagWidth !== undefined ? { tagWidth: cfg.tagWidth } : {}),
    };
}

// ============================================================================
// Wire codecs (encode / decode)
// ============================================================================

/** Encode one case's typed value expression into a {@link SheetVariantValueType} expression. */
function encodeCaseValue(
    c: SheetVariantCaseMeta,
    raw: ExprType<EastType>,
    boundRegisters?: ReadonlyMap<string, ExprType<typeof SheetRegisterMembersType>>,
): ExprType<SheetVariantValueType> {
    if (c.subcellKind === "empty") {
        return East.value(variant("Null", null), SheetVariantValueType);
    }
    const encodePresent = (v: ExprType<EastType>): ExprType<SheetVariantValueType> => {
        if (c.valueTag === "Blob") {
            return East.value(variant("Blob", East.Blob.encodeBeast(v, "v2")) as unknown as SubtypeExprOrValue<SheetVariantValueType>, SheetVariantValueType);
        }
        if (c.keys !== undefined) {
            return East.value(variant("String", c.keys.encode(v)) as unknown as SubtypeExprOrValue<SheetVariantValueType>, SheetVariantValueType);
        }
        if (c.linkForm === "string") {
            const text = v as ExprType<StringType>;
            const members = (c.register !== undefined ? boundRegisters?.get(c.register) : undefined) ?? East.value([], SheetRegisterMembersType);
            return text.trim().length().equal(0n).ifElse(
                () => East.value(variant("Null", null), SheetVariantValueType),
                () => East.value(variant("Link", parseLink(text, members)) as unknown as SubtypeExprOrValue<SheetVariantValueType>, SheetVariantValueType),
            ) as ExprType<SheetVariantValueType>;
        }
        return East.value(variant(c.valueTag, v) as unknown as SubtypeExprOrValue<SheetVariantValueType>, SheetVariantValueType);
    };
    if (c.caseOptional === undefined) return encodePresent(raw);
    return (raw as unknown as ExprType<OptionType<EastType>>).match({
        some: (_$, inner) => encodePresent(inner as ExprType<EastType>),
        none: () => East.value(variant("Null", null), SheetVariantValueType),
    }) as ExprType<SheetVariantValueType>;
}

/**
 * Compile `encode` (`V → SheetCellType`) and `decode` (`SheetVariantCellType → Option<V>`)
 * for a validated variant column.
 */
function buildVariantCodec(
    variantType: VariantType,
    cases: readonly SheetVariantCaseMeta[],
): {
    encode: ExprType<FunctionType<[VariantType], SheetCellType>>;
    decode: ExprType<FunctionType<[SheetVariantCellType], OptionType<VariantType>>>;
} {
    const encode = East.function([variantType], SheetCellType, (_$, v) => v.match(Object.fromEntries(cases.map((c) => [
        c.name,
        (_$2: unknown, value: ExprType<EastType>) => East.value(
            variant("Variant", { tag: c.name, value: encodeCaseValue(c, value) }),
            SheetCellType,
        ),
    ])) as never) as ExprType<SheetCellType>) as unknown as ExprType<FunctionType<[VariantType], SheetCellType>>;

    const wrapCase = (c: SheetVariantCaseMeta, inner: ExprType<EastType>): ExprType<OptionType<VariantType>> => {
        const payload = c.caseOptional !== undefined ? East.value(some(inner) as never, c.valueType) : inner;
        return East.value(some(variant(c.name, payload)) as never, OptionType(variantType));
    };

    const decode = East.function([SheetVariantCellType], OptionType(variantType), ($, cell) => {
        for (const c of cases) {
            $.if(cell.tag.equal(c.name), ($2) => {
                if (c.subcellKind === "empty") {
                    $2.return(East.value(some(variant(c.name, null)) as never, OptionType(variantType)));
                    return;
                }
                if (c.caseOptional !== undefined) {
                    $2.if(cell.value.hasTag("Null"), ($3) => {
                        const emptyOpt = East.value(none, c.valueType as OptionType<EastType>);
                        $3.return(East.value(some(variant(c.name, emptyOpt)) as never, OptionType(variantType)));
                    });
                } else if (c.linkForm === "string") {
                    $2.if(cell.value.hasTag("Null"), ($3) => {
                        $3.return(East.value(some(variant(c.name, "")) as never, OptionType(variantType)));
                    });
                }
                $2.if(cell.value.hasTag(c.valueTag as never), ($3) => {
                    const raw = $3.const(cell.value.unwrap(c.valueTag as never) as ExprType<EastType>);
                    if (c.valueTag === "Blob") {
                        const decoded = $3.const((raw as ExprType<BlobType>).decodeBeast(c.caseOptional ?? c.valueType, "v2"));
                        $3.return(wrapCase(c, decoded));
                        return;
                    }
                    if (c.keys !== undefined) {
                        const decKey = $3.const(c.keys.decode);
                        $3.return(decKey(raw as ExprType<StringType>).match({
                            none: () => East.value(none, OptionType(variantType)),
                            some: (_$4, k) => wrapCase(c, k),
                        }));
                        return;
                    }
                    if (c.linkForm === "string") {
                        const printed = printLink(raw as unknown as ExprType<SheetLinkType>);
                        $3.return(wrapCase(c, printed));
                        return;
                    }
                    $3.return(wrapCase(c, raw));
                });
                $2.return(East.value(none, OptionType(variantType)));
            });
        }
        return East.value(none, OptionType(variantType));
    }) as unknown as ExprType<FunctionType<[SheetVariantCellType], OptionType<VariantType>>>;

    return { encode, decode };
}

/**
 * Project a variant column's value into its `SheetCellType` (`Variant` arm),
 * passing register members when any case uses a `String`-backed `set`/`link`.
 *
 * @internal
 */
export function projectVariantValue(
    meta: SheetVariantMeta,
    v: ExprType<VariantType>,
    boundRegisters?: ReadonlyMap<string, ExprType<typeof SheetRegisterMembersType>>,
): ExprType<SheetCellType> {
    if (!meta.hasStringLink || boundRegisters === undefined) {
        return meta.encode(v);
    }
    return v.match(Object.fromEntries(meta.cases.map((c) => [
        c.name,
        (_$2: unknown, value: ExprType<EastType>) => East.value(
            variant("Variant", { tag: c.name, value: encodeCaseValue(c, value, boundRegisters) }),
            SheetCellType,
        ),
    ])) as never) as ExprType<SheetCellType>;
}

/**
 * Build a draft-field decoder block for a `SheetVariantCellType` cell inside
 * `draft-bridge.ts`.
 *
 * @remarks
 * - `value.Invalid(text)` → `invalid(text)`.
 * - Non-`NullType` case with `value.Null`:
 *   - On a required `V` field → `missing` (raises standard `incomplete` issue and gates Save).
 *   - On an `Option<V>` field → `invalid("<Label>: value required")` (gates Save instead of silently normalizing to `none`).
 * - Complete value → `value(optional ? some(variant(tag, decoded)) : variant(tag, decoded))`.
 *
 * @internal
 */
export function decodeVariantDraftCell(
    _unused: BlockBuilder<EastType>,
    meta: SheetVariantMeta,
    cell: ExprType<SheetVariantCellType>,
    draftField: EastType,
    optional: boolean,
    boundRegisters?: ReadonlyMap<string, ExprType<typeof SheetRegisterMembersType>>,
): ExprType<EastType> {
    const wrapDraft = (c: SheetVariantCaseMeta, decoded: ExprType<EastType>): ExprType<EastType> => {
        const payload = c.caseOptional !== undefined ? East.value(some(decoded) as never, c.valueType) : decoded;
        const v = variant(c.name, payload);
        return East.value(variant("value", optional ? some(v) : v) as never, draftField);
    };
    const dispatchCases = (idx: number): ExprType<EastType> => {
        if (idx >= meta.cases.length) {
            return East.value(variant("invalid", cell.tag) as never, draftField);
        }
        const c = meta.cases[idx]!;
        return cell.tag.equal(c.name).ifElse(
            () => {
                if (c.subcellKind === "empty") {
                    const v = variant(c.name, null);
                    return East.value(variant("value", optional ? some(v) : v) as never, draftField);
                }
                return cell.value.hasTag("Null").ifElse(
                    () => {
                        if (c.caseOptional !== undefined) {
                            const emptyOpt = East.value(none, c.valueType as OptionType<EastType>);
                            const v = variant(c.name, emptyOpt);
                            return East.value(variant("value", optional ? some(v) : v) as never, draftField);
                        }
                        if (c.linkForm === "string") {
                            const v = variant(c.name, "");
                            return East.value(variant("value", optional ? some(v) : v) as never, draftField);
                        }
                        return optional
                            ? East.value(variant("invalid", `${caseLabelLiteral(c.name, c.config.label)}: value required`) as never, draftField)
                            : East.value(variant("missing", null) as never, draftField);
                    },
                    () => cell.value.hasTag(c.valueTag as never).ifElse(
                        ($3) => {
                            const raw = $3.const(cell.value.unwrap(c.valueTag as never) as ExprType<EastType>);
                            if (c.valueTag === "Blob") {
                                const decoded = $3.const((raw as ExprType<BlobType>).decodeBeast(c.caseOptional ?? c.valueType, "v2"));
                                return wrapDraft(c, decoded);
                            }
                            if (c.keys !== undefined) {
                                const decKey = $3.const(c.keys.decode);
                                const text = raw as ExprType<StringType>;
                                return decKey(text).match({
                                    none: () => East.value(variant("invalid", text) as never, draftField),
                                    some: (_$4, k) => wrapDraft(c, k),
                                });
                            }
                            if (c.linkForm === "string") {
                                const linkVal = raw as unknown as ExprType<SheetLinkType>;
                                const members = c.register !== undefined ? boundRegisters?.get(c.register) : undefined;
                                const printed = c.innerCol?.config.store === "canonical" && members !== undefined
                                    ? printLinkWith(linkVal, members)
                                    : printLink(linkVal);
                                return wrapDraft(c, printed);
                            }
                            return wrapDraft(c, raw);
                        },
                        () => East.value(variant("invalid", East.print(cell.value)) as never, draftField),
                    ),
                );
            },
            () => dispatchCases(idx + 1),
        );
    };
    return cell.value.hasTag("Invalid").ifElse(
        () => East.value(variant("invalid", cell.value.unwrap("Invalid")) as never, draftField),
        () => dispatchCases(0),
    );
}

// ============================================================================
// Rule cells (summary + case-level detail)
// ============================================================================

/**
 * Emit `$summary:<cellKey>` (and/or `$detail:<cellKey>`) cells for a variant value inside
 * a `cells` dict block — shared between row-level {@link variantRuleCells} and
 * `each` columns in {@link insertMember} (`data-bridge.ts`).
 *
 * @internal
 */
export function emitVariantRuleCells(
    $: BlockBuilder<EastType>,
    vmeta: SheetVariantMeta,
    cellKey: ExprType<StringType>,
    v: ExprType<VariantType>,
    r: ExprType<StructType>,
    cells: ExprType<typeof SheetCellsType>,
): void {
    if (vmeta.hasSummary) {
        const bound = new Map(
            vmeta.cases
                .filter((c) => c.summaryFn !== undefined)
                .map((c) => [c.name, { fn: $.const(c.summaryFn!), optional: c.summaryOptional === true }]),
        );
        const text = v.match(Object.fromEntries(vmeta.cases.map((c) => [
            c.name,
            (_$2: unknown, value: ExprType<EastType>) => {
                const s = bound.get(c.name);
                if (s === undefined) return East.value("", StringType);
                const res = s.fn(value, r);
                return s.optional
                    ? (res as unknown as ExprType<OptionType<StringType>>).match({ some: (_$3, t) => t, none: () => "" })
                    : res as ExprType<StringType>;
            },
        ])) as never) as ExprType<StringType>;
        $(cells.insert(East.str`$summary:${cellKey}`, cellOfPayload("String", text as unknown as ExprType<EastType>)));
    }
    if (vmeta.cases.some((c) => c.detailFn !== undefined)) {
        const bound = new Map(
            vmeta.cases
                .filter((c) => c.detailFn !== undefined)
                .map((c) => [c.name, { fn: $.const(c.detailFn!), optional: c.detailOptional === true }]),
        );
        const detailOpt = v.match(Object.fromEntries(vmeta.cases.map((c) => [
            c.name,
            (_$2: unknown, value: ExprType<EastType>) => {
                const d = bound.get(c.name);
                if (d === undefined) return East.value(none, OptionType(StringType));
                const res = d.fn(value, r);
                return d.optional
                    ? res as unknown as ExprType<OptionType<StringType>>
                    : East.value(some(res as ExprType<StringType>), OptionType(StringType));
            },
        ])) as never) as ExprType<OptionType<StringType>>;
        $(cells.insert(East.str`$detail:${cellKey}`, cellOfFieldValue("String", detailOpt as unknown as ExprType<EastType>, true)));
    }
}

/**
 * The unrendered rule cells a variant column projects on a non-`each` column:
 * `$summary:<key>` when any case defines `summary`, and `$detail:<key>` when
 * any case defines `detail` (falling back to the outer column `detail` if set).
 *
 * @internal
 */
export function variantRuleCells(
    key: string,
    meta: SheetVariantMeta,
    col: SheetColumn<StructType, EastType>,
    rowType: StructType,
    optional: boolean,
): SheetRuleCellMeta[] {
    const out: SheetRuleCellMeta[] = [];

    if (meta.hasSummary) {
        const fn = East.function([rowType], StringType, ($, r) => {
            const bound = new Map(
                meta.cases
                    .filter((c) => c.summaryFn !== undefined)
                    .map((c) => [c.name, { fn: $.const(c.summaryFn!), optional: c.summaryOptional === true }]),
            );
            const ofValue = (v: ExprType<VariantType>): ExprType<StringType> => v.match(Object.fromEntries(meta.cases.map((c) => [
                c.name,
                (_$2: unknown, value: ExprType<EastType>) => {
                    const s = bound.get(c.name);
                    if (s === undefined) return East.value("", StringType);
                    const res = s.fn(value, r);
                    return s.optional
                        ? (res as unknown as ExprType<OptionType<StringType>>).match({ some: (_$3, text) => text, none: () => "" })
                        : res as ExprType<StringType>;
                },
            ])) as never) as ExprType<StringType>;
            const field = (r as unknown as Record<string, ExprType<EastType>>)[key]!;
            return optional
                ? (field as unknown as ExprType<OptionType<VariantType>>).match({ some: (_$2, v) => ofValue(v), none: () => "" })
                : ofValue(field as ExprType<VariantType>);
        }) as unknown as SheetRuleCellMeta["fn"];
        out.push({ key: sheetRuleCell("summary", key), fn, tag: "String", optional: false });
    }

    const hasCaseDetail = meta.cases.some((c) => c.detailFn !== undefined);
    if (hasCaseDetail) {
        const outerDetail = col.config.detail !== undefined
            ? East.function([rowType], undefined, (_$, r) => col.config.detail!(r) as SubtypeExprOrValue<EastType>) as unknown as ExprType<FunctionType<[StructType], EastType>>
            : undefined;
        const outerOut = outerDetail !== undefined ? (Expr.type(outerDetail as never) as FunctionType).output as EastType : undefined;
        const outerOpt = outerOut !== undefined && optionPayload(outerOut) !== undefined;
        if (outerOut !== undefined && !isTypeEqual(optionPayload(outerOut) ?? outerOut, StringType)) {
            throw new Error(`Sheet: column "${key}" has a \`detail\` rule returning ${describeType(outerOut)} — it must return String or Option<String>`);
        }
        const fn = East.function([rowType], OptionType(StringType), ($, r) => {
            const bound = new Map(
                meta.cases
                    .filter((c) => c.detailFn !== undefined)
                    .map((c) => [c.name, { fn: $.const(c.detailFn!), optional: c.detailOptional === true }]),
            );
            const fallbackFn = outerDetail !== undefined ? $.const(outerDetail) : undefined;
            const fallback = (): ExprType<OptionType<StringType>> => {
                if (fallbackFn === undefined) return East.value(none, OptionType(StringType));
                const res = fallbackFn(r);
                return outerOpt
                    ? res as unknown as ExprType<OptionType<StringType>>
                    : East.value(some(res as ExprType<StringType>), OptionType(StringType));
            };
            const ofValue = (v: ExprType<VariantType>): ExprType<OptionType<StringType>> => v.match(Object.fromEntries(meta.cases.map((c) => [
                c.name,
                (_$2: unknown, value: ExprType<EastType>) => {
                    const d = bound.get(c.name);
                    if (d === undefined) return fallback();
                    const res = d.fn(value, r);
                    return d.optional
                        ? res as unknown as ExprType<OptionType<StringType>>
                        : East.value(some(res as ExprType<StringType>), OptionType(StringType));
                },
            ])) as never) as ExprType<OptionType<StringType>>;
            const field = (r as unknown as Record<string, ExprType<EastType>>)[key]!;
            return optional
                ? (field as unknown as ExprType<OptionType<VariantType>>).match({ some: (_$2, v) => ofValue(v), none: () => fallback() })
                : ofValue(field as ExprType<VariantType>);
        }) as unknown as SheetRuleCellMeta["fn"];
        out.push({ key: sheetRuleCell("detail", key), fn, tag: "String", optional: true });
    }

    return out;
}

// ============================================================================
// Wire kind builder (`buildVariantKind`)
// ============================================================================

/** Build the wire `SheetVariantSubcellType` for one case. */
function buildCaseSubcell(
    colKey: string,
    c: SheetVariantCaseMeta,
    bridge: SheetBridge,
    driver: SheetDriverValue | undefined,
): ExprType<SheetVariantSubcellType> {
    const subOf = (tag: string, payload: unknown): ExprType<SheetVariantSubcellType> =>
        East.value(variant(tag, payload) as unknown as SubtypeExprOrValue<SheetVariantSubcellType>, SheetVariantSubcellType);

    if (c.subcellKind === "empty") return subOf("empty", null);
    if (c.subcellKind === "form") {
        return subOf("form", {
            specs:  East.value((c.formSpecs ?? []) as unknown as SubtypeExprOrValue<ArrayType<typeof FieldSpecType>>, ArrayType(FieldSpecType)),
            scalar: c.caseOptional !== undefined ? c.caseOptional.type !== "Struct" : c.valueType.type !== "Struct",
        });
    }
    const cfg = c.innerCol!.config;
    const payload = c.caseOptional ?? c.valueType;
    const syntheticMeta = (kind: SheetColumnKindLiteral): SheetColumnMeta => ({
        key: `${colKey}.${c.name}`,
        field: colKey,
        kind,
        config: cfg,
        fieldType: c.valueType,
        optional: c.caseOptional !== undefined,
        payloadType: payload,
        cellTag: (c.valueTag === "Blob" ? "Null" : c.valueTag) as SheetColumnMeta["cellTag"],
        editable: true,
        ...(c.register !== undefined ? { register: c.register } : {}),
        ...(c.keys !== undefined ? { keys: c.keys } : {}),
    });
    const options = cfg.options !== undefined
        ? East.value(some(wrapOptions(bridge, syntheticMeta(c.subcellKind as SheetColumnKindLiteral), cfg.options)), OptionType(SheetOptionsRuleType))
        : East.value(none, OptionType(SheetOptionsRuleType));

    switch (c.subcellKind) {
        case "text":      return subOf("text", null);
        case "integer":   return subOf("integer", null);
        case "boolean":   return subOf("boolean", null);
        case "date":      return subOf("date", {
            base:   optionOf(cfg.base as string | undefined, StringType),
            format: optionOf(cfg.format as SubtypeExprOrValue<StringType> | undefined, StringType),
        });
        case "quantity": {
            let uom: ExprType<OptionType<DictType<StringType, StringType>>> = East.value(none, OptionType(DictType(StringType, StringType)));
            if (cfg.uom !== undefined) {
                if (driver === undefined) {
                    throw new Error(`Sheet: variant column "${colKey}" case "${c.name}" reads \`uom\` off the driver's row, but the sheet declares no driver — pass \`driver={Sheet.driver(…)}\``);
                }
                const uomFn = East.function([driver.rowType], StringType, (_$, d) => cfg.uom!(d));
                const byDriver = driver.data.toDict((_$, d) => driver.keyFn(d), (_$, d) => uomFn(d));
                uom = East.value(some(byDriver), OptionType(DictType(StringType, StringType)));
            }
            return subOf("quantity", {
                uom,
                unit: optionOf(cfg.unit as SubtypeExprOrValue<StringType> | undefined, StringType),
                format: cfg.format !== undefined
                    ? East.value(some(East.value(cfg.format as SubtypeExprOrValue<TickFormatType>, TickFormatType)), OptionType(TickFormatType))
                    : East.value(none, OptionType(TickFormatType)),
            });
        }
        case "reference": return subOf("reference", { register: c.register! });
        case "enum":      return subOf("enum", { register: c.register!, options });
        case "set":       return subOf("set", {
            register: c.register!,
            members:  memberKinds(cfg.members),
            multiple: multipleOpt(cfg.multiple),
            store:    resolveTag(cfg.store ?? "asTyped", SheetStoreType),
        });
        case "link": {
            let sides: ExprType<OptionType<SheetSidesType>> = East.value(none, OptionType(SheetSidesType));
            if (cfg.sides !== undefined) {
                if (driver === undefined) {
                    throw new Error(`Sheet: variant column "${colKey}" case "${c.name}" reads \`sides\` off the driver's row, but the sheet declares no driver — pass \`driver={Sheet.driver(…)}\``);
                }
                const sidesCfg = cfg.sides;
                const sidesFn = East.function([driver.rowType], SheetSidesValueType, (_$, d) => resolveTag(sidesCfg.value(d), SheetSidesValueType));
                const byDriver = driver.data.toDict((_$, d) => driver.keyFn(d), (_$, d) => sidesFn(d));
                sides = East.value(some({ byDriver, locks: lockRules(sidesCfg.locks) }), OptionType(SheetSidesType));
            }
            const linkMeta = syntheticMeta("link");
            return subOf("link", {
                register: c.register!,
                members:  memberKinds(cfg.members),
                multiple: multipleOpt(cfg.multiple),
                sides,
                arity: cfg.arity !== undefined
                    ? some({ half: variant(cfg.arity.half, null), implied: wrapArity(bridge, linkMeta, cfg.arity.implied) })
                    : none,
                check: East.value((cfg.check ?? []).map((chk, i) =>
                    isExistsCheck(chk)
                        ? East.value(variant("exists", null), SheetCheckType)
                        : wrapCheck(bridge, linkMeta, chk, i)), ArrayType(SheetCheckType)),
                store: resolveTag(cfg.store ?? "asTyped", SheetStoreType),
                options,
            });
        }
        case "custom": {
            const customMeta = syntheticMeta("custom");
            return subOf("custom", {
                accepts: cfg.accepts,
                parse:   wrapCustomParse(bridge, customMeta, cfg.parse),
                print:   wrapCustomPrint(customMeta, cfg.print),
            });
        }
        case "toggle": return subOf("toggle", { on: cfg.on, off: cfg.off, look: resolveTag(cfg.look ?? "chip", SheetLookType) });
        case "cycle":  return subOf("cycle", { register: c.register!, scale: cfg.scale === true, look: resolveTag(cfg.look ?? "chip", SheetLookType) });
        case "person": return subOf("person", { register: c.register!, unassigned: optionOf(cfg.unassigned, StringType) });
    }
}

/**
 * Compile a variant column's wire kind ({@link SheetVariantKindType}) over the
 * sheet's bridge.
 *
 * @internal
 */
export function buildVariantKind(
    meta: SheetColumnMeta,
    bridge: SheetBridge,
    driver: SheetDriverValue | undefined,
    registers?: Record<string, SheetRegisterValue>,
    memberKey?: ExprType<StringType>,
    memberClears?: boolean,
): ExprType<SheetVariantKindType> {
    const vmeta = meta.variant!;
    const complete = buildComplete(bridge.lineType);
    const needRegs = vmeta.hasStringLink && registers !== undefined;
    const caseValues = vmeta.cases.map((c) => {
        const subcell = buildCaseSubcell(meta.key, c, bridge, driver);

        // Static default encoded directly into `SheetVariantValueType`.
        let defaultStaticWire: ExprType<OptionType<SheetVariantValueType>> = East.value(none, OptionType(SheetVariantValueType));
        if (c.defaultStatic !== undefined) {
            const bound = needRegs && c.register !== undefined && registers[c.register] !== undefined
                ? new Map([[c.register, registers[c.register]!.members]])
                : undefined;
            defaultStaticWire = East.value(some(encodeCaseValue(c, c.defaultStatic, bound)), OptionType(SheetVariantValueType));
        }

        // Dynamic default `(row) => T` wrapped over `SheetContextType`.
        let defaultFnWire: ExprType<OptionType<FunctionType<[SheetContextType], OptionType<SheetVariantValueType>>>> =
            East.value(none, OptionType(FunctionType([SheetContextType], OptionType(SheetVariantValueType))));
        if (c.defaultFn !== undefined) {
            const fn = c.defaultFn;
            const regMembers = needRegs && c.register !== undefined ? registers[c.register]?.members : undefined;
            const wrapped = East.function([SheetContextType], OptionType(SheetVariantValueType), ($, ctx) => {
                const bc = $.const(bridge.bridgeCtx);
                const toRow = $.const(complete);
                const evalDef = $.const(fn);
                const typed = $.let(bc(ctx), bridge.ctxType);
                const draftRow = (typed as unknown as Record<string, ExprType<StructType>>)["row"]!;
                const bound = regMembers !== undefined
                    ? new Map([[c.register!, $.const(regMembers, SheetRegisterMembersType)]])
                    : undefined;
                return toRow(draftRow).match({
                    none: () => East.value(none, OptionType(SheetVariantValueType)),
                    some: (_$2, row) => East.value(some(encodeCaseValue(c, evalDef(row), bound)), OptionType(SheetVariantValueType)),
                });
            });
            defaultFnWire = East.value(some(wrapped), OptionType(FunctionType([SheetContextType], OptionType(SheetVariantValueType))));
        }

        // Live summary printer for `Blob` cases `(bytes, ctx) => Option<String>`.
        let summaryWire: ExprType<OptionType<FunctionType<[BlobType, SheetContextType], OptionType<StringType>>>> =
            East.value(none, OptionType(FunctionType([BlobType, SheetContextType], OptionType(StringType))));
        if (c.summaryFn !== undefined) {
            const sfn = c.summaryFn;
            const sOpt = c.summaryOptional === true;
            const wrapped = East.function([BlobType, SheetContextType], OptionType(StringType), ($, bytes, ctx) => {
                const bc = $.const(bridge.bridgeCtx);
                const toRow = $.const(complete);
                const evalSum = $.const(sfn);
                const typed = $.let(bc(ctx), bridge.ctxType);
                const draftRow = (typed as unknown as Record<string, ExprType<StructType>>)["row"]!;
                const decoded = $.const(bytes.decodeBeast(c.valueType, "v2"));
                return toRow(draftRow).match({
                    none: () => East.value(none, OptionType(StringType)),
                    some: (_$2, row) => {
                        const out = evalSum(decoded, row);
                        return sOpt
                            ? out as unknown as ExprType<OptionType<StringType>>
                            : East.value(some(out as ExprType<StringType>), OptionType(StringType));
                    },
                });
            });
            summaryWire = East.value(some(wrapped), OptionType(FunctionType([BlobType, SheetContextType], OptionType(StringType))));
        }

        return East.value({
            case:      c.name,
            label:     caseLabelLiteral(c.name, c.config.label),
            short:     optionOf(c.config.short, StringType),
            tone:      c.config.tone !== undefined ? some(resolveTag(c.config.tone, StatusValueType)) : none,
            aliases:   c.config.aliases ?? [],
            valueType: toEastTypeValue(c.valueType),
            subcell,
            default:   defaultStaticWire,
            defaultFn: defaultFnWire,
            summary:   summaryWire,
        }, SheetVariantCaseType);
    });

    const summaryKey: ExprType<OptionType<StringType>> = vmeta.hasSummary
        ? (memberKey !== undefined
            ? East.value(some(East.str`$summary:${memberKey}`), OptionType(StringType))
            : East.value(some(sheetRuleCell("summary", meta.key)), OptionType(StringType)))
        : East.value(none, OptionType(StringType));

    const optional = memberClears !== undefined
        ? memberClears
        : meta.data !== undefined
            ? (meta.data.from === "register" ? meta.data.clears : meta.optional)
            : meta.optional;

    return East.value({
        cases:    caseValues,
        summary:  summaryKey,
        optional,
        tagWidth: optionOf(vmeta.tagWidth, StringType),
    }, SheetVariantKindType);
}

// ============================================================================
// Inspector form specs (`fields.ts`)
// ============================================================================

/** Default `FieldEditorValue` for a scalar/register subcell case in the inspector. */
function subcellFieldEditor(c: SheetVariantCaseMeta): FieldEditorValue {
    switch (c.subcellKind) {
        case "text":
        case "custom":    return variant("text", { placeholder: none });
        case "date":      return variant("datetime", { precision: none });
        case "integer":   return variant("number", { unit: none, step: none, min: none, max: none });
        case "quantity": {
            const unit = typeof c.innerCol?.config.unit === "string" ? some(c.innerCol.config.unit) : none;
            return variant("number", { unit, step: none, min: none, max: none });
        }
        case "cycle": {
            if (c.steps !== undefined) {
                const items = ((c.innerCol?.config.steps ?? []) as { case: string; label: string }[])
                    .map((s) => ({ case: s.case, label: s.label }));
                return variant("select", items);
            }
            return variant("reference", { of: c.register! });
        }
        case "reference":
        case "enum":
        case "person":    return variant("reference", { of: c.register! });
        case "boolean":
        case "toggle":    return variant("checkbox", null);
        default:          return variant("readonly", null);
    }
}

/**
 * Emit `FieldSpecType` entries for a variant column so `FieldForm` renders it
 * natively with zero `FieldEditorType` changes:
 * - Outer `select` spec at `[name]` (preserving case order and labels from `cases`,
 *   or `readonly` when `!meta.editable` or hinted `readonly`).
 * - For every non-`NullType` case, child specs at `[name, caseName, ...]` derived
 *   from the inner column's `subcellFieldEditor`, `StructType`'s `Fields.specs`,
 *   or nested variant specs.
 *
 * @internal
 */
export function variantFieldSpecs(
    name: string,
    meta: SheetColumnMeta,
    label: SubtypeExprOrValue<StringType>,
    help: ExprType<OptionType<StringType>>,
    readOnly: boolean,
): ExprType<typeof FieldSpecType>[] {
    const vmeta = meta.variant!;
    const out: ExprType<typeof FieldSpecType>[] = [];
    const options = vmeta.cases.map((c) => ({
        case:  c.name,
        label: caseLabelLiteral(c.name, c.config.label),
    }));
    const outerEditor = readOnly
        ? East.value(variant("readonly", null), FieldEditorType)
        : East.value(variant("select", options) as unknown as SubtypeExprOrValue<typeof FieldEditorType>, FieldEditorType);

    out.push(East.value({
        path:     [name],
        label,
        help,
        group:    none,
        type:     toEastTypeValue(meta.fieldType),
        optional: meta.optional,
        editor:   outerEditor,
    } as SubtypeExprOrValue<typeof FieldSpecType>, FieldSpecType));

    for (const c of vmeta.cases) {
        if (c.subcellKind === "empty") continue;
        const childPath = [name, c.name];
        const childLabel = caseLabelLiteral(c.name, c.config.label);
        if (c.nested !== undefined) {
            const nestedSpecs = nestedVariantFormSpecs(childPath, c.nested, childLabel, c.caseOptional !== undefined);
            for (const spec of nestedSpecs) {
                out.push(East.value({
                    ...spec,
                    editor: readOnly ? variant("readonly", null) : spec.editor,
                } as unknown as SubtypeExprOrValue<typeof FieldSpecType>, FieldSpecType));
            }
            continue;
        }
        if (c.formSpecs !== undefined) {
            for (const spec of c.formSpecs) {
                out.push(East.value({
                    ...spec,
                    path:   [...childPath, ...spec.path],
                    editor: readOnly ? variant("readonly", null) : spec.editor,
                } as unknown as SubtypeExprOrValue<typeof FieldSpecType>, FieldSpecType));
            }
            continue;
        }
        out.push(East.value({
            path:     childPath,
            label:    childLabel,
            help:     none,
            group:    none,
            type:     toEastTypeValue(c.subcellKind === "custom" ? (c.caseOptional !== undefined ? OptionType(StringType) : StringType) : c.valueType),
            optional: optionPayload(c.valueType) !== undefined,
            editor:   readOnly ? variant("readonly", null) : subcellFieldEditor(c),
        } as SubtypeExprOrValue<typeof FieldSpecType>, FieldSpecType));
    }
    return out;
}
