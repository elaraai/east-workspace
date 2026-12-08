/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pass 1 of the root (`Sheet Spec.md` §4.8, §3.12) — each declared column, and
 * each band cell, described against the type it is declared over: the field
 * it sits on and what that field may hold, its kind's payload and the cell arm
 * it lands in, a register's key type (east-workspace#1747), its rule cells,
 * and a column from data's functions — the author's, or the defaults its
 * field's shape makes obvious. Every refusal names the column and the remedy.
 * What it learns is a {@link SheetColumnMeta} (`column-meta.ts`).
 *
 * @packageDocumentation
 */

import {
    BooleanType,
    DateTimeType,
    DictType,
    East,
    Expr,
    FloatType,
    IntegerType,
    OptionType,
    StringType,
    isTypeEqual,
    none,
    some,
    variant,
    type EastType,
    type ExprType,
    type FunctionType,
    type StructType,
    type SubtypeExprOrValue, isSubtype, type VariantType,
} from "@elaraai/east";

import { StatusValueType } from "@elaraai/east-ui";
import { resolveTag } from "@elaraai/east-ui/internal";
import {
    RecordChangeType,
    RecordMarkType,
    SheetDateLevelType,
    SheetLinkType,
    sheetRuleCell,
    type SheetColumnKindLiteral,
} from "./types.js";
import { SheetMembersType, SheetRegisterMembersType } from "./link.js";
import type { SheetAnyColumnConfig, SheetColumn } from "./columns.js";
import type { SheetGroupCell } from "./group.js";
import { actionRuleCells, buildActionCodec, describeAction } from "./actions.js";
import { buttonRuleCells, describeButton } from "./button.js";
import { keyOfTextOrNone, keyTextOf } from "../schedule/window.js";
import {
    cellTagOf,
    describeType,
    fieldUnits,
    optionPayload,
    typeOf,
    type SheetColumnMeta,
    type SheetFromDataMeta,
    type SheetFromDataRow,
    type SheetKeyCodec,
    type SheetLinkForm,
    type SheetRuleCellMeta,
    type SheetStepsCodec,
    type SheetStructMember, SERIES_TYPE, DISPLAY_KINDS, type SheetMeterMeta,
} from "./column-meta.js";

/**
 * A register's keys of another type than String as their text, and back
 * (east-workspace#1747): a key as East prints it, and a text read at the key's
 * type, `none` for one no key of it prints as.
 *
 * @param keyType - The register's key type
 * @returns The codec
 */
function keyCodecOf(keyType: EastType): SheetKeyCodec {
    return { type: keyType, encode: keyTextOf(keyType), decode: keyOfTextOrNone(keyType) };
}

const SCALAR_PAYLOAD: Partial<Record<SheetColumnKindLiteral, EastType>> = {
    text: StringType, lookup: StringType, reference: StringType, enum: StringType, stamped: StringType,
    date: DateTimeType, quantity: FloatType, integer: IntegerType,
    title: StringType, person: StringType, cycle: StringType, boolean: BooleanType, toggle: BooleanType,
    trace: SERIES_TYPE, sparkline: SERIES_TYPE, meter: FloatType,
};

/** The kinds that hold one member's key of their register: in a field of the register's key type, or its Option (east-workspace#1747). */
const KEYED_KINDS: ReadonlySet<SheetColumnKindLiteral> = new Set<SheetColumnKindLiteral>(["reference", "enum", "person", "cycle"]);

/**
 * What a column of a kind that holds one member's key holds of its register
 * (east-workspace#1747): the register's key type, and how a key crosses where it
 * is no String. A column of any other kind, or over a register not declared —
 * which the root refuses, naming it — holds none.
 *
 * @param col - The built column
 * @param registerKeys - Each declared register's key type, by name
 * @returns The key type and its codec; `undefined` for a column holding no member's key
 */
function heldKey(col: SheetColumn<StructType, EastType>, registerKeys: ReadonlyMap<string, EastType>): { type: EastType; codec: SheetKeyCodec | undefined } | undefined {
    if (!KEYED_KINDS.has(col.kind) || col.register === undefined) return undefined;
    const type = registerKeys.get(col.register);
    if (type === undefined) return undefined;
    return { type, codec: type.type === "String" ? undefined : keyCodecOf(type) };
}

/** A column holding a member's key in a value of another type, refused: the column, its register's key type, and what holds the value. */
function keyRefusal(key: string, col: SheetColumn<StructType, EastType>, keyType: EastType, held: string): Error {
    return new Error(`Sheet: ${col.kind} column "${key}" holds a key of the register "${col.register}", keyed by ${describeType(keyType)} — ${held}`);
}

/** Compile one rule accessor and check its payload — `String` or `DateTime`, or its Option. */
function ruleCell(
    key: string,
    rule: "actual" | "detail",
    rowType: StructType,
    accessor: (row: ExprType<StructType>) => unknown,
    tag: SheetRuleCellMeta["tag"],
): SheetRuleCellMeta {
    const fn = East.function([rowType], undefined, (_$, r) => accessor(r) as SubtypeExprOrValue<EastType>) as unknown as SheetRuleCellMeta["fn"];
    const out = (Expr.type(fn) as FunctionType).output as EastType;
    const payload = optionPayload(out);
    const unwrapped = payload ?? out;
    if (cellTagOf(unwrapped) !== tag) {
        throw new Error(`Sheet: column "${key}" has a \`${rule}\` rule returning ${describeType(out)} — it must return ${tag} or Option<${tag}>`);
    }
    return { key: sheetRuleCell(rule, key), fn, tag, optional: payload !== undefined };
}

/**
 * The unrendered cells a column's rules project (#844) — `detail` on any
 * column, `level` and `actual` on a date column, an action column's summary,
 * name and title, and a button column's `tip`, `when` and `disabled`
 * (east-workspace#1915). A column from data's `detail`
 * handed its member (east-workspace#1915) is no cell of the row's: each
 * member's is read at the day beside its cell ({@link SheetFromDataMeta}).
 *
 * @param key - The column key
 * @param col - The built column
 * @param rowType - The host's row type
 * @param memberDetail - Whether the column's `detail` is its members', read at the day
 * @returns The rule cells the row carries
 */
function ruleCellsOf(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType, memberDetail: boolean): SheetRuleCellMeta[] {
    const kind = col.kind;
    const cfg = col.config;
    const out: SheetRuleCellMeta[] = [];
    if (cfg.detail !== undefined && !memberDetail) out.push(ruleCell(key, "detail", rowType, cfg.detail, "String"));
    // An action column's summary, name and title (#1474).
    if (kind === "action") out.push(...actionRuleCells(key, col, rowType));
    // A button column's tip, whether a row has one, and why it is off (east-workspace#1915).
    if (kind === "button") out.push(...buttonRuleCells(key, col, rowType));
    // An audit column's who and what, beside the moment its cell holds — a column from data's are each member's.
    if (kind === "audit" && cfg.each === undefined) {
        const optional = optionPayload((rowType.fields as Record<string, EastType>)[key]!) !== undefined;
        for (const rule of ["by", "verb"] as const) {
            const fn = East.function([rowType], OptionType(StringType), ($, r) => {
                const change = $.const((r as unknown as Record<string, ExprType<EastType>>)[key]!);
                return optional
                    ? (change as unknown as ExprType<OptionType<RecordChangeType>>).match({
                        some: (_$2, c) => East.value(some(c[rule]), OptionType(StringType)),
                        none: (_$2) => East.value(none, OptionType(StringType)),
                    })
                    : East.value(some((change as unknown as ExprType<RecordChangeType>)[rule]), OptionType(StringType));
            }) as unknown as SheetRuleCellMeta["fn"];
            out.push({ key: sheetRuleCell(rule, key), fn, tag: "String", optional: true });
        }
    }
    if (kind !== "date") {
        if (cfg.level !== undefined || cfg.actual !== undefined) {
            throw new Error(`Sheet: column "${key}" is a ${kind} column — \`level\` and \`actual\` are date-column rules`);
        }
        return out;
    }
    if (cfg.level !== undefined) {
        const level = cfg.level;
        const fn = East.function([rowType], StringType, (_$, r) => resolveTag(level(r), SheetDateLevelType).match({
            week:  (_$2) => "week",
            day:   (_$2) => "day",
            range: (_$2) => "range",
            time:  (_$2) => "time",
        })) as unknown as SheetRuleCellMeta["fn"];
        out.push({ key: sheetRuleCell("level", key), fn, tag: "String", optional: false });
    }
    if (cfg.actual !== undefined) out.push(ruleCell(key, "actual", rowType, cfg.actual, "DateTime"));
    return out;
}

/**
 * Describe one column against the row type — the build-time refusals of
 * §3.12 live here, every one naming the column and the remedy.
 *
 * @param key - The column key
 * @param col - The built column
 * @param rowType - The host's row type
 * @param registerKeys - Each declared register's key type, by name: what a column over it holds one member's key as (east-workspace#1747)
 * @returns The column's metadata
 * @throws Error naming the column when the kind cannot sit on the field
 */
export function describeColumn(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType, registerKeys: ReadonlyMap<string, EastType>): SheetColumnMeta {
    const cfg = col.config;
    if (cfg.each === undefined) {
        for (const option of ["groups", "field", "read", "write"] as const) {
            if (cfg[option] !== undefined) {
                throw new Error(`Sheet: column "${key}" has \`${option}\`, which a column from data takes — give it \`each\`: the register whose members it makes a column for, or the struct's fields`);
            }
        }
        // A unit for each field is a column from data's, over a struct's fields (east-workspace#1844).
        if (fieldUnits(cfg.unit) !== undefined) {
            throw new Error(`Sheet: column "${key}" has a \`unit\` for each field, which a column from data over a struct's fields takes — give it one unit for every row, a String, or \`each\` naming the struct's fields`);
        }
    }
    const meta = cfg.each !== undefined ? describeFromData(key, col, rowType, registerKeys) : describeKind(key, col, rowType, registerKeys);
    const ruleCells = ruleCellsOf(key, col, rowType, meta.data?.detail !== undefined);
    if (cfg.options !== undefined && col.kind !== "enum" && col.kind !== "lookup" && col.kind !== "link") {
        throw new Error(`Sheet: column "${key}" is a ${col.kind} column — an \`options\` rule narrows an enum, lookup or link column's members`);
    }
    // A column from data's mark is its members' (`SheetFromDataMeta`); any other's reads the row.
    const mark = cfg.each === undefined && cfg.mark !== undefined ? rowMark(key, cfg.mark, rowType) : undefined;
    return { ...meta, ...(ruleCells.length > 0 ? { ruleCells } : {}), ...(mark !== undefined ? { mark } : {}) };
}

/** An author's East function value pinned, with its inputs and its output — or a refusal naming the column and the option. */
function pinDataFunction(key: string, option: "read" | "write" | "mark" | "detail", fn: unknown): { fn: ExprType<FunctionType>; inputs: EastType[]; output: EastType } {
    let expr: ExprType<EastType>;
    try {
        expr = East.value(fn as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
    } catch {
        throw new Error(`Sheet: column "${key}" has a \`${option}\` that is no East function — give it an East.function`);
    }
    const t = typeOf(expr) as { type: string; inputs?: EastType[]; output?: EastType };
    if (t.type !== "Function") {
        throw new Error(`Sheet: column "${key}" has a \`${option}\` that is ${t.type === "AsyncFunction" ? "an East.asyncFunction, and a cell is read and written as it is drawn and edited" : `${/^[AEIOU]/.test(t.type) ? "an" : "a"} ${t.type}`} — give it an East.function`);
    }
    return { fn: expr as unknown as ExprType<FunctionType>, inputs: t.inputs ?? [], output: t.output as EastType };
}

/** East types as a refusal lists a function's inputs. */
function spell(types: readonly EastType[]): string {
    return types.map(describeType).join(", ");
}

/** A column's `mark` over the row and the day, checked: an East function from the row and a DateTime to an optional `Record.Types.Mark`. */
function rowMark(key: string, fn: unknown, rowType: StructType): NonNullable<SheetColumnMeta["mark"]> {
    const mark = pinDataFunction(key, "mark", fn);
    if (mark.inputs.length !== 2 || !isTypeEqual(mark.inputs[0]!, rowType) || !isTypeEqual(mark.inputs[1]!, DateTimeType)
        || !isTypeEqual(mark.output, OptionType(RecordMarkType))) {
        throw new Error(`Sheet: column "${key}" has a \`mark\` over (${spell(mark.inputs)}) returning ${describeType(mark.output)} — it marks a cell over the row and the day: an East function from (RowType, DateTime) to Option<Record.Types.Mark>`);
    }
    return mark.fn as unknown as NonNullable<SheetColumnMeta["mark"]>;
}

/**
 * A custom column's payload — what its `parse` gives some of — and the cell arm it lands in: never a series, which only
 * the Record's display columns hold (east-workspace#1734's review), whose cell no custom print nor Details reads.
 */
function customPayload(key: string, cfg: SheetAnyColumnConfig): { payload: EastType; tag: SheetColumnMeta["cellTag"] } {
    const parseType = typeOf(East.value(cfg.parse as never) as ExprType<EastType>) as FunctionType;
    const payload = optionPayload(parseType.output as EastType);
    if (payload === undefined) {
        throw new Error(`Sheet: custom column "${key}" has a \`parse\` whose output is not an Option — it must return Option<payload>, \`none\` meaning unrecognised`);
    }
    const tag = cellTagOf(payload);
    if (tag === undefined || tag === "Series") {
        throw new Error(`Sheet: custom column "${key}" has payload ${describeType(payload)}, which no cell holds — use String, Integer, Float, DateTime, Boolean or Sheet.Types.Link`);
    }
    return { payload, tag };
}

/**
 * A column from data, described against the row type: the field it reads and
 * writes — its key, or the one `field` names — the value one cell holds,
 * which its kind decides, and the functions its cells are read and written
 * through, each checked against the field, the members' key, that value and
 * the day, or the defaults the field's shape makes obvious: a `Dict` keyed by
 * the member, and the struct `each` names. A member's key is at its register's
 * key type (east-workspace#1747), as is a cell's value of a kind holding a key
 * of its own register. A function may declare one more input after the day,
 * of the row's type: it is handed the row (east-workspace#1844), and the
 * column's metadata says which do. Over a struct's fields a `mark` may declare
 * the struct field's name after the field: it is then asked for each column
 * apart. A `detail` given as an East function over the field, the member and
 * the day (east-workspace#1915) — the member's key, or the struct field's name
 * — says each column's own words; a function of the row alone is the family's
 * detail, as it always was. Every refusal names the column and the remedy.
 */
function describeFromData(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType, registerKeys: ReadonlyMap<string, EastType>): SheetColumnMeta {
    const cfg = col.config;
    const kind = col.kind;
    const where = `Sheet: column "${key}"`;
    const aKind = `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} column`;
    const fields = rowType.fields as Record<string, EastType>;
    if (kind === "action") {
        throw new Error(`${where} is an action column, whose buttons, forms and side-panel entry follow one field — it makes no columns from data, so give it no \`each\``);
    }
    if (kind === "lookup") {
        throw new Error(`${where} is a lookup column, the sheet's driver and one column of its own — it makes no columns from data, so give it no \`each\``);
    }
    if (kind === "button") {
        throw new Error(`${where} is a button column, which draws one control in each row and holds no value — it makes no columns from data, so give it no \`each\``);
    }
    const shows = DISPLAY_KINDS.get(kind);
    if (shows !== undefined) {
        throw new Error(`${where} is ${aKind}, which draws one row's ${shows} — it makes no columns from data, so give it no \`each\``);
    }
    for (const option of ["fill", "options", "value"] as const) {
        if (cfg[option] !== undefined) {
            throw new Error(`${where} makes its columns from data, which take no \`${option}\` — ${option === "value" ? "each cell reads its member's value through `read`" : "the first version takes none"}`);
        }
    }
    if (kind === "age" && cfg.since !== undefined) {
        throw new Error(`${where} is an age column from data, which counts from each member's value — it takes no \`since\``);
    }

    // The field: the column's key, or one `field` names under a key of its own — and an age's always so, as it shows no field.
    const named = cfg.field;
    if (named !== undefined && fields[key] !== undefined) {
        throw new Error(`${where} is keyed by the row's "${key}" field, and reads and writes it — key it by a name of its own to read "${named}" with \`field\``);
    }
    if (kind === "age" && named === undefined) {
        throw new Error(`${where} is an age column, which shows no field — keyed by a name of its own, it names the field its columns read with \`field\``);
    }
    const field = named ?? key;
    const fieldType = fields[field];
    if (fieldType === undefined) {
        throw new Error(named !== undefined
            ? `${where} reads "${named}", which \`field\` names and the row type lacks (${Object.keys(fields).join(", ")})`
            : `${where} is not a field of the row type — key a column from data by the field it reads, or by a name of its own with \`field\` naming it (${Object.keys(fields).join(", ")})`);
    }
    const fieldSpelt = `its field "${field}" (${describeType(fieldType)})`;

    // What one cell holds, as the kind takes it: the kind's value, or an Option of it.
    let accepted: EastType[];
    let payloadType: EastType;
    let cellTag: SheetColumnMeta["cellTag"];
    let valueName: string;
    let steps: SheetStepsCodec | undefined;
    // A kind holding a key of its own register holds it at the register's key type (east-workspace#1747).
    const held = heldKey(col, registerKeys);
    if (kind === "cycle" && col.variantType !== undefined) {
        steps = stepsOf(key, col);
        accepted = [col.variantType];
        payloadType = StringType;
        cellTag = "String";
        valueName = `its variant (${Object.keys(col.variantType.cases as Record<string, EastType>).join(", ")})`;
    } else if (kind === "set" || kind === "link") {
        accepted = [SheetLinkType];
        payloadType = SheetLinkType;
        cellTag = "Link";
        valueName = "a Sheet.Types.Link";
    } else if (kind === "custom") {
        const { payload, tag } = customPayload(key, cfg);
        accepted = [payload];
        payloadType = payload;
        cellTag = tag;
        valueName = describeType(payload);
    } else if (kind === "age" || kind === "audit") {
        accepted = kind === "age" ? [DateTimeType, RecordChangeType] : [RecordChangeType];
        payloadType = DateTimeType;
        cellTag = "DateTime";
        valueName = kind === "age" ? "a DateTime or a Record.Types.Change" : "a Record.Types.Change";
    } else {
        payloadType = SCALAR_PAYLOAD[kind] as EastType;
        accepted = [held?.type ?? payloadType];
        cellTag = cellTagOf(payloadType)!;
        valueName = describeType(held?.type ?? payloadType);
    }
    const holds = (t: EastType): boolean => {
        const own = optionPayload(t) ?? t;
        return accepted.some((a) => isTypeEqual(a, own));
    };
    // A stamped code, an age and a change are never written; any other is, unless the author says not.
    const readOnly = kind === "stamped" || kind === "age" || kind === "audit";
    if (readOnly && cfg.write !== undefined) {
        throw new Error(`${where} is ${aKind}, which is read only — it takes no \`write\``);
    }
    const writes = !readOnly && cfg.editable !== false;
    if (cfg.read === undefined && cfg.write !== undefined) {
        throw new Error(`${where} has a \`write\` and no \`read\` — a write sets what its read reads, so give the column a \`read\` too`);
    }
    // A function that takes the row declares one more input for it, after the day (east-workspace#1844).
    const rowSpelt = ", then the row (RowType) where it takes it";
    const is = (type: EastType) => (given: EastType): boolean => isTypeEqual(given, type);
    /** Whether a function's inputs are the ones it is always handed and the row after them — `false` for those alone, `undefined` for any other inputs. */
    const takesRow = (given: readonly EastType[], handed: readonly ((given: EastType) => boolean)[]): boolean | undefined => {
        if (given.length !== handed.length && given.length !== handed.length + 1) return undefined;
        if (!handed.every((holds, i) => holds(given[i]!))) return undefined;
        if (given.length === handed.length) return false;
        return isTypeEqual(given[handed.length]!, rowType) ? true : undefined;
    };
    const row: SheetFromDataRow = { read: false, write: false, mark: false, detail: false };
    /**
     * The column's `mark`, pinned and checked: the first of the forms it may take whose inputs it declares, the row after
     * them or not — or a refusal spelling what it marks a cell over.
     */
    const markOf = (forms: readonly (readonly EastType[])[], spelt: string): { fn: ExprType<FunctionType>; form: number } | undefined => {
        if (cfg.mark === undefined) return undefined;
        const mark = pinDataFunction(key, "mark", cfg.mark);
        if (isTypeEqual(mark.output, OptionType(RecordMarkType))) {
            for (const [form, inputs] of forms.entries()) {
                const withRow = takesRow(mark.inputs, inputs.map(is));
                if (withRow === undefined) continue;
                row.mark = withRow;
                return { fn: mark.fn, form };
            }
        }
        throw new Error(`${where} has a \`mark\` over (${spell(mark.inputs)}) returning ${describeType(mark.output)} — it marks a cell over ${spelt}${rowSpelt}, returning Option<Record.Types.Mark>`);
    };
    /**
     * The column's `detail` where it is its members' (east-workspace#1915): an East function handed the field, the
     * member and the day, the row after them or not — pinned and checked, or a refusal spelling what it is handed. A
     * function of the row alone — an accessor, or an East function over the row and nothing else — is the family's
     * detail, a rule cell of the row as it always was, and none of this.
     */
    const detailOf = (inputs: readonly EastType[], spelt: string): ExprType<FunctionType> | undefined => {
        const given: unknown = cfg.detail;
        if (!(given instanceof Expr)) return undefined;
        const type = typeOf(given) as { type: string; inputs?: EastType[] };
        if (type.type === "Function" && type.inputs?.length === 1 && isTypeEqual(type.inputs[0]!, rowType)) return undefined;
        const detail = pinDataFunction(key, "detail", given);
        const withRow = takesRow(detail.inputs, inputs.map(is));
        if (withRow === undefined || cellTagOf(optionPayload(detail.output) ?? detail.output) !== "String") {
            throw new Error(`${where} has a \`detail\` over (${spell(detail.inputs)}) returning ${describeType(detail.output)} — it says a cell's detail over ${spelt}${rowSpelt}, returning String or Option<String>; one detail for every column is a function of the row alone`);
        }
        row.detail = withRow;
        return detail.fn;
    };

    let data: SheetFromDataMeta;
    let optional = false;
    const each = cfg.each!;
    if (typeof each === "string") {
        // A register's members carry their own units, where it gives them any (east-workspace#1844): no field names one.
        if (fieldUnits(cfg.unit) !== undefined) {
            throw new Error(`${where} makes a column for each member of "${each}" and has a \`unit\` for each field, which a column over a struct's fields takes — ` +
                "give it one unit for every column, a String, or leave `unit` out for each column to print the unit its member carries (`unit` on Record.register.members)");
        }
        // One column per member of a register: the functions take the member's key, at the register's key type.
        const memberKey = registerKeys.get(each) ?? StringType;
        const memberSpelt = `the member's key (${describeType(memberKey)})`;
        const entry = fieldType.type === "Dict" && isTypeEqual(fieldType.key as EastType, memberKey) && holds(fieldType.value as EastType) && optionPayload(fieldType.value as EastType) === undefined
            ? fieldType.value as EastType : undefined;
        let valueType: EastType;
        let read: ExprType<FunctionType>;
        let write: ExprType<FunctionType> | undefined;
        let clears = false;
        if (cfg.read === undefined) {
            if (entry === undefined) {
                throw new Error(`${where} makes a column for each member of "${each}" from ${fieldSpelt} — a field that is no Dict keyed by the member, of ${valueName}, takes a \`read\` and a \`write\``);
            }
            // The member's entry, or none; an edit sets it, and a clear removes it.
            valueType = OptionType(entry);
            read = East.function([fieldType, memberKey, DateTimeType], valueType, (_$, value, member, _day) =>
                (value as unknown as ExprType<DictType<EastType, EastType>>).tryGet(member)) as unknown as ExprType<FunctionType>;
            if (writes) {
                write = East.function([fieldType, memberKey, valueType, DateTimeType], fieldType, ($, value, member, given, _day) => {
                    const next = $.let((value as unknown as ExprType<DictType<EastType, EastType>>).copy());
                    $.match(given as unknown as ExprType<OptionType<EastType>>, {
                        some: ($2, set) => { $2(next.insertOrUpdate(member, set)); },
                        none: ($2) => { $2(next.tryDelete(member)); },
                    });
                    return next;
                }) as unknown as ExprType<FunctionType>;
                clears = true;
            }
        } else {
            const pinned = pinDataFunction(key, "read", cfg.read);
            const readRow = takesRow(pinned.inputs, [is(fieldType), is(memberKey), is(DateTimeType)]);
            if (readRow === undefined) {
                throw new Error(`${where} has a \`read\` over (${spell(pinned.inputs)}) — it reads ${fieldSpelt}, ${memberSpelt} and the day (DateTime)${rowSpelt}`);
            }
            row.read = readRow;
            if (!holds(pinned.output)) {
                throw new Error(`${where} has a \`read\` returning ${describeType(pinned.output)} — it returns ${valueName}, or an Option of it, for each member`);
            }
            valueType = pinned.output;
            read = pinned.fn;
            if (cfg.write !== undefined) {
                const own = optionPayload(valueType) ?? valueType;
                const pinnedWrite = pinDataFunction(key, "write", cfg.write);
                const writeRow = takesRow(pinnedWrite.inputs, [
                    is(fieldType), is(memberKey), (given) => isTypeEqual(given, own) || isTypeEqual(given, OptionType(own)), is(DateTimeType),
                ]);
                if (writeRow === undefined) {
                    throw new Error(`${where} has a \`write\` over (${spell(pinnedWrite.inputs)}) — it writes ${fieldSpelt} given ${memberSpelt}, the value its \`read\` gives (${describeType(own)}, or an Option of it) and the day (DateTime)${rowSpelt}`);
                }
                if (!isTypeEqual(pinnedWrite.output, fieldType)) {
                    throw new Error(`${where} has a \`write\` returning ${describeType(pinnedWrite.output)} — it returns the field's new value, ${describeType(fieldType)}`);
                }
                write = pinnedWrite.fn;
                row.write = writeRow;
                clears = optionPayload(pinnedWrite.inputs[2]!) !== undefined;
            } else if (writes) {
                throw new Error(`${where} reads ${fieldSpelt} through its \`read\` — give it a \`write\` too, or \`editable: false\` to show it read only`);
            }
        }
        optional = optionPayload(valueType) !== undefined;
        const mark = markOf([[fieldType, memberKey, DateTimeType]], `${fieldSpelt}, ${memberSpelt} and the day (DateTime)`)?.fn;
        const detail = detailOf([fieldType, memberKey, DateTimeType], `${fieldSpelt}, ${memberSpelt} and the day (DateTime)`);
        data = { from: "register", register: each, memberKey, groups: cfg.groups, valueType, clears, read, write, mark, detail, row };
    } else {
        // One column per field of a struct: the functions take the struct.
        if (cfg.groups !== undefined) {
            throw new Error(`${where} makes a column for each field of a struct, and \`groups\` heads a register's members — group a struct's columns with \`columnGroups\`, by the column's key`);
        }
        const given = Object.entries(each);
        if (given.length === 0) {
            throw new Error(`${where} has an \`each\` naming no field — name each field of the struct it makes a column for, with its header`);
        }
        let structType: StructType;
        let read: ExprType<FunctionType>;
        let write: ExprType<FunctionType> | undefined;
        if (cfg.read === undefined) {
            if (fieldType.type !== "Struct") {
                throw new Error(`${where} makes a column for each field of a struct from ${fieldSpelt} — a field that is no struct takes a \`read\` giving one, and a \`write\``);
            }
            // The struct itself; an edit writes the new one.
            structType = fieldType as StructType;
            read = East.function([fieldType, DateTimeType], fieldType, (_$, value, _day) => value) as unknown as ExprType<FunctionType>;
            if (writes) write = East.function([fieldType, fieldType, DateTimeType], fieldType, (_$, _value, next, _day) => next) as unknown as ExprType<FunctionType>;
        } else {
            const pinned = pinDataFunction(key, "read", cfg.read);
            const readRow = takesRow(pinned.inputs, [is(fieldType), is(DateTimeType)]);
            if (readRow === undefined) {
                throw new Error(`${where} has a \`read\` over (${spell(pinned.inputs)}) — over a struct's fields it reads ${fieldSpelt} and the day (DateTime)${rowSpelt}, giving the struct`);
            }
            row.read = readRow;
            if (pinned.output.type !== "Struct") {
                throw new Error(`${where} has a \`read\` returning ${describeType(pinned.output)} — over a struct's fields it gives the struct whose fields \`each\` names`);
            }
            structType = pinned.output as StructType;
            read = pinned.fn;
            if (cfg.write !== undefined) {
                const pinnedWrite = pinDataFunction(key, "write", cfg.write);
                const writeRow = takesRow(pinnedWrite.inputs, [is(fieldType), is(structType), is(DateTimeType)]);
                if (writeRow === undefined) {
                    throw new Error(`${where} has a \`write\` over (${spell(pinnedWrite.inputs)}) — over a struct's fields it writes ${fieldSpelt} given the struct its \`read\` gives (${describeType(structType)}) and the day (DateTime)${rowSpelt}`);
                }
                if (!isTypeEqual(pinnedWrite.output, fieldType)) {
                    throw new Error(`${where} has a \`write\` returning ${describeType(pinnedWrite.output)} — it returns the field's new value, ${describeType(fieldType)}`);
                }
                write = pinnedWrite.fn;
                row.write = writeRow;
            } else if (writes) {
                throw new Error(`${where} reads ${fieldSpelt} through its \`read\` — give it a \`write\` too, or \`editable: false\` to show it read only`);
            }
        }
        const struct = structType.fields as Record<string, EastType>;
        const members = given.map(([name, header]): SheetStructMember => {
            const valueType = struct[name];
            if (valueType === undefined) {
                throw new Error(`${where} names "${name}" in \`each\`, which is not a field of its struct (${Object.keys(struct).join(", ")})`);
            }
            if (!holds(valueType)) {
                throw new Error(`${where} makes a column of its struct's "${name}", which holds ${describeType(valueType)} — ${aKind}'s value is ${valueName}, or an Option of it`);
            }
            return { name, header, valueType, clears: optionPayload(valueType) !== undefined };
        });
        // A unit for each field, keyed as `each` is (east-workspace#1844): a field it leaves out prints none.
        for (const name of Object.keys(fieldUnits(cfg.unit) ?? {})) {
            if (each[name] === undefined) {
                throw new Error(`${where} has a unit for "${name}", which \`each\` makes no column of (${given.map(([field]) => field).join(", ")}) — a unit for each field is keyed as \`each\` is`);
            }
        }
        // One answer for every column of the family — or, handed the struct field's name, each column's own (east-workspace#1844).
        const mark = markOf(
            [[fieldType, DateTimeType], [fieldType, StringType, DateTimeType]],
            `${fieldSpelt}, the struct field's name (String) where it marks each field apart, and the day (DateTime)`,
        );
        // Each column's own detail, by its struct field's name, as a mark asked for each is handed it.
        const detail = detailOf([fieldType, StringType, DateTimeType], `${fieldSpelt}, the struct field's name (String) and the day (DateTime)`);
        data = { from: "fields", structType, members, read, write, mark: mark?.fn, markEach: mark?.form === 1, detail, row };
    }
    return {
        key, field, kind, config: cfg, fieldType, optional, payloadType, cellTag,
        editable: writes && data.write !== undefined,
        ...(col.register !== undefined ? { register: col.register } : {}),
        ...(held?.codec !== undefined ? { keys: held.codec } : {}),
        ...(steps !== undefined ? { register: `$steps:${key}`, steps, keys: steps } : {}),
        ...(kind === "set" || kind === "link" ? { form: "link" as const } : {}),
        ...(col.driverType !== undefined ? { driverType: col.driverType } : {}),
        data,
    };
}

/**
 * An age column, described against the row type: no field of its own, its
 * cell the moment `since` reads — a DateTime, or a Change's `at` — or none.
 */
function describeAge(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType): SheetColumnMeta {
    const fields = rowType.fields as Record<string, EastType>;
    if (fields[key] !== undefined) {
        throw new Error(`Sheet: column "${key}" is an age column, which shows no field — key it by a name of its own ("days_since"), not the row's "${key}" field`);
    }
    const since = col.config.since;
    if (since === undefined) throw new Error(`Sheet: age column "${key}" needs \`since\` — when its clock started, over the row`);
    const sinceFn = East.function([rowType], undefined, (_$, r) => since(r) as SubtypeExprOrValue<EastType>);
    const out = (Expr.type(sinceFn as Expr<EastType>) as FunctionType).output as EastType;
    const payload = optionPayload(out);
    const moment = payload ?? out;
    const change = isTypeEqual(moment, RecordChangeType);
    if (!change && moment.type !== "DateTime") {
        throw new Error(`Sheet: age column "${key}" has a \`since\` returning ${describeType(out)} — it must return a DateTime, a Record.Types.Change, or an Option of either`);
    }
    const derived = East.function([rowType], OptionType(DateTimeType), ($, r) => {
        const read = $.const(sinceFn as unknown as ExprType<FunctionType<[StructType], EastType>>);
        const value = $.const(read(r));
        const at = (v: ExprType<EastType>): ExprType<DateTimeType> => (change ? (v as unknown as ExprType<RecordChangeType>).at : v as ExprType<DateTimeType>);
        if (payload === undefined) return East.value(some(at(value)), OptionType(DateTimeType));
        return (value as unknown as ExprType<OptionType<EastType>>).match({
            some: (_$2, v) => East.value(some(at(v as ExprType<EastType>)), OptionType(DateTimeType)),
            none: (_$2) => East.value(none, OptionType(DateTimeType)),
        });
    }) as unknown as ExprType<FunctionType<[StructType], EastType>>;
    return {
        key, field: key, kind: "age", config: col.config, fieldType: OptionType(DateTimeType), optional: true,
        payloadType: DateTimeType, cellTag: "DateTime", editable: false, derived, derivedOptional: true,
    };
}

/**
 * A cycle over a variant, described against its field: the field holds the
 * variant, and its steps are checked ({@link stepsOf}). They become a register
 * keyed by the cases' names, under a `$` name no register of the author's
 * takes.
 */
function describeSteps(key: string, col: SheetColumn<StructType, EastType>, fieldType: EastType): SheetColumnMeta {
    if (!isTypeEqual(fieldType, col.variantType!)) {
        throw new Error(`Sheet: cycle column "${key}" steps through a variant's cases, but sits on ${fieldType.type === "Variant" ? "a field holding another variant" : `a ${describeType(fieldType)} field`} — it sits on a field holding the variant it steps through`);
    }
    const steps = stepsOf(key, col);
    return {
        key, field: key, kind: "cycle", config: col.config, fieldType, optional: false,
        payloadType: StringType, cellTag: "String", editable: col.config.editable !== false,
        register: `$steps:${key}`,
        steps, keys: steps,
    };
}

/**
 * A cycle over a variant's steps, checked — no case of its variant holds
 * data, and `steps` names every case once, in the order a click steps
 * through them — as a register keyed by the cases' names, and how a case and
 * its key cross.
 */
function stepsOf(key: string, col: SheetColumn<StructType, EastType>): SheetStepsCodec {
    const variantType = col.variantType!;
    const cases = variantType.cases as Record<string, EastType>;
    const names = Object.keys(cases);
    for (const [name, type] of Object.entries(cases)) {
        if (type.type !== "Null") {
            throw new Error(`Sheet: cycle column "${key}" steps through a variant whose "${name}" case holds ${describeType(type)} — a step has no value to give a case, so no case of a cycle's variant holds data`);
        }
    }
    const steps = col.config.steps ?? [];
    const named = new Set<string>();
    for (const step of steps) {
        if (cases[step.case] === undefined) {
            throw new Error(`Sheet: cycle column "${key}" has a step "${step.case}", which is not a case of its variant (${names.join(", ")})`);
        }
        if (named.has(step.case)) throw new Error(`Sheet: cycle column "${key}" names the case "${step.case}" twice in its steps — name each case once`);
        named.add(step.case);
    }
    const left = names.filter((name) => !named.has(name));
    if (left.length > 0) {
        throw new Error(`Sheet: cycle column "${key}" leaves ${left.map((name) => `"${name}"`).join(", ")} out of its steps — name every case of its variant, in the order a click steps through them`);
    }
    const members = East.value(steps.map((step) => ({
        key:     step.case,
        label:   step.label,
        kind:    key,
        aliases: step.aliases ?? [],
        meta:    step.meta !== undefined ? some(step.meta) : none,
        parent:  none,
        tone:    step.tone !== undefined ? some(resolveTag(step.tone, StatusValueType)) : none,
    })), SheetRegisterMembersType);
    const encode = East.function([variantType], StringType, (_$, v) => v.getTag()) as unknown as SheetStepsCodec["encode"];
    const decode = East.function([StringType], OptionType(variantType), ($, text) => {
        const byKey = $.const(new Map(names.map((name) => [name, variant(name, null)])), DictType(StringType, variantType));
        return byKey.tryGet(text);
    }) as unknown as SheetStepsCodec["decode"];
    return { type: variantType, members, encode, decode };
}

/** {@link describeColumn}'s kind-by-kind half. */
function describeKind(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType, registerKeys: ReadonlyMap<string, EastType>): SheetColumnMeta {
    if (col.kind === "age") return describeAge(key, col, rowType);
    if (col.kind === "button") return describeButton(key, col, rowType);
    const fields = rowType.fields as Record<string, EastType>;
    const fieldType = fields[key];
    if (fieldType === undefined) {
        throw new Error(`Sheet: column "${key}" is not a field of the row type — the columns map is keyed by the row's fields (${Object.keys(fields).join(", ")})`);
    }
    const cfg = col.config;
    const kind = col.kind;
    if (kind === "cycle" && col.variantType !== undefined) return describeSteps(key, col, fieldType);
    const payloadOf = optionPayload(fieldType);
    const optional = payloadOf !== undefined;
    const unwrapped = payloadOf ?? fieldType;

    // An action column (#1474): the field is its variant, or an Option of it.
    if (kind === "action") {
        const isOption = payloadOf !== undefined && col.variantType !== undefined && !isTypeEqual(fieldType, col.variantType);
        describeAction(key, col, fieldType, isOption);
        return {
            key, field: key, kind, config: cfg, fieldType, optional: isOption, payloadType: col.variantType!,
            cellTag: "Action", editable: cfg.editable !== false, action: buildActionCodec(col.variantType!),
        };
    }

    // An audit column: the change the app kept, read only — its cell the moment, its who and what rule cells.
    if (kind === "audit") {
        if (!isTypeEqual(unwrapped, RecordChangeType)) {
            throw new Error(`Sheet: audit column "${key}" must sit on a Record.Types.Change or Option<Record.Types.Change> field — got ${describeType(fieldType)}`);
        }
        const derived = East.function([rowType], OptionType(DateTimeType), ($, r) => {
            const change = $.const((r as unknown as Record<string, ExprType<EastType>>)[key]!);
            return optional
                ? (change as unknown as ExprType<OptionType<RecordChangeType>>).match({
                    some: (_$2, c) => East.value(some(c.at), OptionType(DateTimeType)),
                    none: (_$2) => East.value(none, OptionType(DateTimeType)),
                })
                : East.value(some((change as unknown as ExprType<RecordChangeType>).at), OptionType(DateTimeType));
        }) as unknown as ExprType<FunctionType<[StructType], EastType>>;
        return {
            key, field: key, kind, config: cfg, fieldType, optional, payloadType: DateTimeType,
            cellTag: "DateTime", editable: false, derived, derivedOptional: true,
        };
    }

    // A trace, a sparkline or a meter (east-workspace#1726) shows the row's numbers and takes no edit: no `editable`, no
    // `fill`, no `options`.
    const shows = DISPLAY_KINDS.get(kind);
    if (shows !== undefined) {
        for (const option of ["editable", "fill", "options"] as const) {
            if (cfg[option] !== undefined) {
                throw new Error(`Sheet: column "${key}" is a ${kind} column, which shows its ${shows} and is read only — it takes no \`${option}\``);
            }
        }
    }
    // A meter's max and tone over the row, checked (east-workspace#1730).
    const meter = kind === "meter" ? meterOf(key, cfg, rowType) : undefined;
    const metered = meter !== undefined ? { meter } : {};
    // A kind holding a member's key holds it at its register's key type (east-workspace#1747).
    const held = heldKey(col, registerKeys);

    // A derived read — the projection decides the payload; the field is free.
    if (cfg.value !== undefined && kind !== "set" && kind !== "link" && kind !== "stamped" && kind !== "custom") {
        const payloadType = SCALAR_PAYLOAD[kind] as EastType;
        const derived = East.function([rowType], undefined, (_$, r) => cfg.value!(r)) as unknown as ExprType<FunctionType<[StructType], EastType>>;
        const out = (Expr.type(derived) as FunctionType).output as EastType;
        const outPayload = optionPayload(out);
        const outUnwrapped = outPayload ?? out;
        if (held !== undefined && !isTypeEqual(outUnwrapped, held.type)) {
            throw keyRefusal(key, col, held.type, `its \`value\` projection returns one of that type, or its Option, and it returns ${describeType(out)}`);
        }
        if (held === undefined && !isTypeEqual(outUnwrapped, payloadType)) {
            // A display column's value is named whole; a primitive by its kind, as ever.
            const spelt = (t: EastType) => (shows !== undefined ? describeType(t) : (t as { type: string }).type);
            throw new Error(`Sheet: column "${key}" is a ${kind} column whose \`value\` projection returns ${spelt(outUnwrapped)} — a ${kind} column's projection must return ${spelt(payloadType)} or its Option`);
        }
        return {
            key, field: key, kind, config: cfg, fieldType, optional, payloadType,
            cellTag: cellTagOf(payloadType)!, editable: false,
            derived, derivedOptional: outPayload !== undefined,
            ...(col.register !== undefined ? { register: col.register } : {}),
            ...(held?.codec !== undefined ? { keys: held.codec } : {}),
            ...(col.driverType !== undefined ? { driverType: col.driverType } : {}),
            ...metered,
        };
    }

    if (kind === "set" || kind === "link") {
        let form: SheetLinkForm;
        let ownHalf: "from" | "to" | undefined;
        let otherField: string | undefined;
        if (isTypeEqual(fieldType, SheetLinkType) || isTypeEqual(unwrapped, SheetLinkType)) {
            form = "link";
        } else if (isTypeEqual(fieldType, SheetMembersType)) {
            form = "array";
            if (kind === "set") {
                ownHalf = "to";
            } else if (cfg.to !== undefined && cfg.from === undefined) {
                ownHalf = "from"; otherField = cfg.to as string;
            } else if (cfg.from !== undefined && cfg.to === undefined) {
                ownHalf = "to"; otherField = cfg.from as string;
            } else {
                throw new Error(`Sheet: link column "${key}" sits on an Array<Member> field, so it must name the OTHER half's field — \`to: "…"\` when this field holds the from members, \`from: "…"\` when it holds the to members`);
            }
            const otherType = otherField !== undefined ? fields[otherField] : undefined;
            if (otherField !== undefined && (otherType === undefined || !isTypeEqual(otherType, SheetMembersType))) {
                throw new Error(`Sheet: link column "${key}" names "${otherField}" as its other half, but that is not an Array<Sheet.Types.Member> field of the row`);
            }
        } else if ((unwrapped as { type: string }).type === "String") {
            form = "string";
        } else {
            throw new Error(`Sheet: ${kind} column "${key}" must sit on a Sheet.Types.Link, Array<Sheet.Types.Member> or String field — got ${(fieldType as { type: string }).type}`);
        }
        return {
            key, field: key, kind, config: cfg, fieldType, optional: form === "link" ? isTypeEqual(unwrapped, SheetLinkType) && optional : optional,
            payloadType: SheetLinkType, cellTag: "Link", editable: cfg.editable !== false,
            form,
            ...(ownHalf !== undefined ? { ownHalf } : {}),
            ...(otherField !== undefined ? { otherField } : {}),
            ...(col.register !== undefined ? { register: col.register } : {}),
            ...(col.driverType !== undefined ? { driverType: col.driverType } : {}),
        };
    }

    if (kind === "custom") {
        const { payload: parsed, tag } = customPayload(key, cfg);
        if (!isTypeEqual(parsed, unwrapped)) {
            throw new Error(`Sheet: custom column "${key}" parses to ${(parsed as { type: string }).type} but sits on a ${(unwrapped as { type: string }).type} field — the payload must be the field's type (or its Option's)`);
        }
        return { key, field: key, kind, config: cfg, fieldType, optional, payloadType: parsed, cellTag: tag, editable: cfg.editable !== false };
    }

    const payloadType = SCALAR_PAYLOAD[kind] as EastType;
    if (shows !== undefined && !isTypeEqual(unwrapped, payloadType)) {
        const held = describeType(payloadType);
        throw new Error(`Sheet: ${kind} column "${key}" must sit on ${/^[AEIOU]/.test(held) ? "an" : "a"} ${held} or Option<${held}> field, or read one through \`value\` — got ${describeType(fieldType)}`);
    }
    if (held !== undefined && !isTypeEqual(unwrapped, held.type)) {
        throw keyRefusal(key, col, held.type, `it sits on a field of that type, or its Option, and "${key}" holds ${describeType(fieldType)}`);
    }
    if (held === undefined && !isTypeEqual(unwrapped, payloadType)) {
        throw new Error(`Sheet: ${kind} column "${key}" must sit on a ${(payloadType as { type: string }).type} or Option<${(payloadType as { type: string }).type}> field — got ${(fieldType as { type: string }).type}`);
    }
    return {
        key, field: key, kind, config: cfg, fieldType, optional, payloadType,
        cellTag: cellTagOf(payloadType)!,
        // A stamped code and the numbers a display column shows are never written.
        editable: kind !== "stamped" && shows === undefined && cfg.editable !== false,
        ...(col.register !== undefined ? { register: col.register } : {}),
        ...(held?.codec !== undefined ? { keys: held.codec } : {}),
        ...(col.driverType !== undefined ? { driverType: col.driverType } : {}),
        ...metered,
    };
}

/**
 * A meter column's max and tone, compiled over the row and checked (east-workspace#1730): its `max` one Float for every
 * row or the row's own — a function of the row, told from a value by being one — and 100 without it; its `tone` a
 * function of the row to a status value, or a variant of some of its cases, kept by its case's name.
 *
 * @param key - The column, as a refusal names it
 * @param cfg - The column's config
 * @param rowType - The row type
 * @returns The max and the tone
 * @throws {Error} Naming the column, when its `max` gives no Float or its `tone` no status value
 */
function meterOf(key: string, cfg: SheetAnyColumnConfig, rowType: StructType): SheetMeterMeta {
    const given = cfg.max;
    const max = East.function([rowType], undefined, (_$, r) => (typeof given === "function" ? given(r) : given ?? 100)) as unknown as ExprType<FunctionType<[StructType], EastType>>;
    const maxOut = (Expr.type(max) as FunctionType).output as EastType;
    if (!isTypeEqual(maxOut, FloatType)) {
        throw new Error(`Sheet: meter column "${key}" has a \`max\` of ${describeType(maxOut)} — it is what the bar is a share of: a Float for every row, or one over the row`);
    }
    const tone = cfg.tone;
    if (tone === undefined) return { max: max as unknown as SheetMeterMeta["max"], tone: undefined };
    if (typeof tone !== "function") {
        throw new Error(`Sheet: meter column "${key}" has a \`tone\` that is no function of the row — give it one returning a status value: (row) => …`);
    }
    const toneOf = East.function([rowType], undefined, (_$, r) => tone(r)) as unknown as ExprType<FunctionType<[StructType], EastType>>;
    const toneOut = (Expr.type(toneOf) as FunctionType).output as EastType;
    if (!isSubtype(toneOut, StatusValueType)) {
        throw new Error(`Sheet: meter column "${key}" has a \`tone\` returning ${describeType(toneOut)} — a meter's tone is a status value: success, warning, danger, info or neutral, or a variant of some of them`);
    }
    const named = East.function([rowType], StringType, ($, r) => {
        const of = $.const(toneOf);
        return (of(r) as unknown as ExprType<VariantType>).getTag();
    });
    return { max: max as unknown as SheetMeterMeta["max"], tone: named as unknown as SheetMeterMeta["tone"] };
}

/**
 * Describe one band cell against the GROUP's row type (#740) — a column
 * declared over the group's field, keyed by the line column it sits under.
 *
 * @param cellKey - The line column the cell sits under, or `$title`
 * @param cell - The built band cell
 * @param groupType - The group's row type
 * @param registerKeys - Each declared register's key type, by name: what a cell over it holds one member's key as (east-workspace#1747)
 * @returns The cell's metadata
 * @throws Error naming the band cell when the kind cannot sit on the field, or is not a band kind
 */
export function describeGroupCell(cellKey: string, cell: SheetGroupCell<StructType>, groupType: StructType, registerKeys: ReadonlyMap<string, EastType>): SheetColumnMeta {
    if (cell.kind === "lookup" || cell.kind === "set" || cell.kind === "link" || cell.kind === "custom" || cell.kind === "action") {
        throw new Error(`Sheet: band cell "${cellKey}" is a ${cell.kind} cell — a band draws text, date, quantity, integer, reference, enum and stamped cells only`);
    }
    let meta: SheetColumnMeta;
    try {
        meta = describeColumn(cell.field, { kind: cell.kind, config: cell.config, ...(cell.register !== undefined ? { register: cell.register } : {}) }, groupType, registerKeys);
    } catch (e) {
        throw new Error(`Sheet: band cell "${cellKey}" — ${(e as Error).message.replace(/^Sheet: /, "")}`);
    }
    return { ...meta, key: cellKey, field: cell.field };
}
