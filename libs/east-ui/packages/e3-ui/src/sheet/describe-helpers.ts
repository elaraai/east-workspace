/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Leaf helpers shared by `describe.ts` and `variant.ts` (keeping a strict DAG
 * with zero circular module-initialization hazards).
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BooleanType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    NullType,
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
} from "@elaraai/east";
import { StatusValueType } from "@elaraai/east-ui";
import { resolveTag } from "@elaraai/east-ui/internal";
import { SheetLinkType, type SheetColumnKindLiteral } from "./types.js";
import { SheetRegisterMembersType } from "./link.js";
import type { SheetAnyColumnConfig, SheetColumn } from "./columns.js";
import { keyOfTextOrNone, keyTextOf } from "../schedule/window.js";
import { cellTagOf, describeType, optionPayload, typeOf, type SheetColumnMeta, type SheetKeyCodec, type SheetStepsCodec } from "./column-meta.js";

/** Key codec when a keyed column's register uses a key type other than String. @internal */
export function keyCodecOf(keyType: EastType): SheetKeyCodec {
    return { type: keyType, encode: keyTextOf(keyType), decode: keyOfTextOrNone(keyType) };
}

const SERIES_ARRAY_TYPE = ArrayType(FloatType);

/** Scalar cell payload type per column kind. @internal */
export const SCALAR_PAYLOAD: Partial<Record<SheetColumnKindLiteral, EastType>> = {
    text: StringType, lookup: StringType, reference: StringType, enum: StringType, stamped: StringType,
    date: DateTimeType, quantity: FloatType, integer: IntegerType,
    title: StringType, person: StringType, cycle: StringType, boolean: BooleanType, toggle: BooleanType,
    trace: SERIES_ARRAY_TYPE, sparkline: SERIES_ARRAY_TYPE, meter: FloatType,
};

/** The kinds that hold one member's key of their register: in a field of the register's key type, or its Option (east-workspace#1747). @internal */
export const KEYED_KINDS: ReadonlySet<SheetColumnKindLiteral> = new Set<SheetColumnKindLiteral>(["reference", "enum", "person", "cycle"]);

/** Validate a `custom` column or subcell's `parse` output and return its payload type & cell tag. @internal */
export function customPayload(key: string, cfg: SheetAnyColumnConfig, label = `custom column "${key}"`): { payload: EastType; tag: SheetColumnMeta["cellTag"] } {
    const parseType = typeOf(East.value(cfg.parse as never) as ExprType<EastType>) as FunctionType;
    const payload = optionPayload(parseType.output as EastType);
    if (payload === undefined) {
        throw new Error(`Sheet: ${label} has a \`parse\` whose output is not an Option — it must return Option<payload>, \`none\` meaning unrecognised`);
    }
    const tag = cellTagOf(payload);
    if (tag === undefined || tag === "Series") {
        throw new Error(`Sheet: ${label} has payload ${describeType(payload)}, which no cell holds — use String, Integer, Float, DateTime, Boolean or Sheet.Types.Link`);
    }
    return { payload, tag };
}

/** Validate and compile a `cycle` over a variant's steps. @internal */
export function stepsOf(key: string, col: SheetColumn<StructType, EastType>, label = `cycle column "${key}"`, memberKind = key): SheetStepsCodec {
    const variantType = col.variantType!;
    const cases = variantType.cases as Record<string, EastType>;
    const names = Object.keys(cases);
    for (const [name, type] of Object.entries(cases)) {
        if (!isTypeEqual(type, NullType)) {
            throw new Error(`Sheet: ${label} steps through a variant whose "${name}" case holds ${describeType(type)} — a step has no value to give a case, so no case of a cycle's variant holds data`);
        }
    }
    const steps = col.config.steps ?? [];
    const named = new Set<string>();
    for (const step of steps) {
        if (cases[step.case] === undefined) {
            throw new Error(`Sheet: ${label} has a step "${step.case}", which is not a case of its variant (${names.join(", ")})`);
        }
        if (named.has(step.case)) throw new Error(`Sheet: ${label} names the case "${step.case}" twice in its steps — name each case once`);
        named.add(step.case);
    }
    const left = names.filter((name) => !named.has(name));
    if (left.length > 0) {
        throw new Error(`Sheet: ${label} leaves ${left.map((name) => `"${name}"`).join(", ")} out of its steps — name every case of its variant, in the order a click steps through them`);
    }
    const members = East.value(steps.map((step) => ({
        key:     step.case,
        label:   step.label,
        kind:    memberKind,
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

export { SheetLinkType };
