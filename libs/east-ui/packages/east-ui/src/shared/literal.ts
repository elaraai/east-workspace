/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A primitive value as a `LiteralValueType` — the case named for its East
 * type, holding it: a Table's cell, a Stat's value.
 *
 * Not exported from the package barrel — factory-internal only.
 *
 * @packageDocumentation
 */

import {
    type BlobType,
    type BooleanType,
    type DateTimeType,
    type EastType,
    type Expr,
    type FloatType,
    type IntegerType,
    type NullType,
    type StringType,
    type SubtypeExprOrValue,
    LiteralValueType,
    variant,
} from "@elaraai/east";

/** The name of an East type a `LiteralValueType` has a case for: a primitive's. */
export type LiteralCase = keyof LiteralValueType["cases"];

/**
 * Whether an East type, by its name, is one a `LiteralValueType` has a case for.
 *
 * @param name - The East type's name (`"Integer"`, `"Struct"`)
 * @returns Whether a literal holds a value of it
 */
export function isLiteralCase(name: string): name is LiteralCase {
    return Object.hasOwn(LiteralValueType.cases, name);
}

/**
 * A primitive value as a `LiteralValueType`: the case named for its type,
 * holding it.
 *
 * @remarks
 * The case is the value's own East type, by name, so each arm holds the value
 * at the type its name says — which TypeScript cannot follow from the name.
 *
 * @param name - The value's East type, by name
 * @param value - The value: an expression of that type
 * @returns The literal, for a slot of type `LiteralValueType`
 *
 * @internal
 */
export function literalCase(name: LiteralCase, value: Expr<EastType>): SubtypeExprOrValue<LiteralValueType> {
    switch (name) {
        case "Null": return variant("Null", value as Expr<NullType>);
        case "Boolean": return variant("Boolean", value as Expr<BooleanType>);
        case "Integer": return variant("Integer", value as Expr<IntegerType>);
        case "Float": return variant("Float", value as Expr<FloatType>);
        case "String": return variant("String", value as Expr<StringType>);
        case "DateTime": return variant("DateTime", value as Expr<DateTimeType>);
        case "Blob": return variant("Blob", value as Expr<BlobType>);
    }
}
