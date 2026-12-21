/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A driver's values, read into East values.
 *
 * What a database driver gives for a column or a field is not known to
 * TypeScript: it is `unknown` until it is checked. East's `isValueOf` makes
 * the check, and these say what the check found in the value's type, so a
 * driver's value is never typed by a cast, nor left as `any` for East's rules
 * to miss.
 *
 * @packageDocumentation
 */

import { BooleanType, DateTimeType, FloatType, IntegerType, StringType, isValueOf } from "@elaraai/east";
import type { EastType, ValueTypeOf } from "@elaraai/east";

/**
 * Whether a driver's value is a value of an East type, known to TypeScript as
 * one where it is.
 *
 * @typeParam T - The East type checked against
 * @param value - What the driver gave
 * @param type - The East type
 * @returns True when `value` is a value of `type`, as East's `isValueOf` says
 *
 * @example
 * ```ts
 * if (isNativeValueOf(value, FloatType)) {
 *     return variant('Float', value);  // a number here
 * }
 * ```
 *
 * @internal
 */
export function isNativeValueOf<T extends EastType>(value: unknown, type: T): value is ValueTypeOf<T> {
    return isValueOf(value, type);
}

/**
 * What a value is, for a message that refuses it: `[object Date]`,
 * `[object Uint8Array]`, `[object Undefined]`.
 *
 * @param value - The value refused
 * @returns Its class, as JavaScript names it
 */
function classOf(value: unknown): string {
    return Object.prototype.toString.call(value);
}

/**
 * The integer a driver gave for an integer column.
 *
 * A driver gives one as a number, as a bigint, or as its digits in text
 * (PostgreSQL's eight-byte integers; text SQLite keeps in an integer column);
 * a boolean is 0 or 1.
 *
 * @param value - What the driver gave
 * @returns The integer
 *
 * @throws {RangeError} When a number is not whole
 * @throws {SyntaxError} When text is not an integer's digits
 * @throws {TypeError} When the value is none of a number, a bigint, text or a boolean
 *
 * @example
 * ```ts
 * nativeInteger(42);    // 42n
 * nativeInteger("42");  // 42n
 * ```
 *
 * @internal
 */
export function nativeInteger(value: unknown): bigint {
    if (isNativeValueOf(value, FloatType) || isNativeValueOf(value, IntegerType) || isNativeValueOf(value, StringType) || isNativeValueOf(value, BooleanType)) {
        return BigInt(value);
    }
    throw new TypeError(`Cannot convert ${classOf(value)} to an integer`);
}

/**
 * The moment a driver gave for a date and time column.
 *
 * A driver gives one as a `Date`, as its text, or as the milliseconds since
 * 1970; JavaScript's `Date` reads each.
 *
 * @param value - What the driver gave
 * @returns The moment
 *
 * @throws {TypeError} When the value is none of a `Date`, text or a number
 *
 * @example
 * ```ts
 * nativeDateTime("2025-01-15T10:30:00.000Z");  // that moment
 * ```
 *
 * @internal
 */
export function nativeDateTime(value: unknown): Date {
    if (isNativeValueOf(value, StringType) || isNativeValueOf(value, FloatType) || isNativeValueOf(value, DateTimeType)) {
        return new Date(value);
    }
    throw new TypeError(`Cannot convert ${classOf(value)} to a date and time`);
}
