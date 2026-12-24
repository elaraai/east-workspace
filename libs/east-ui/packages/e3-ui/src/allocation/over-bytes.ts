/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An app's own function over what the board hands it, across the payload: the
 * board's request types carry the app's booking row type, which no closed
 * payload can, so the request crosses as beast2 bytes and is read back at its
 * own type (`check`, and a panel's `summary`, #2113).
 *
 * @packageDocumentation
 */

import { BlobType, East, Expr, isTypeEqual, type EastType, type ExprType, type FunctionType, type SubtypeExprOrValue } from "@elaraai/east";

/**
 * An app's function over a request of the booking row type, checked, then wrapped
 * so the request crosses as bytes.
 *
 * @param fn - The app's function
 * @param asks - The request type over the booking row type
 * @param answers - What it answers
 * @param refusal - What a function of another type is refused with, naming the prop
 * @returns The function over bytes
 * @throws {Error} With `refusal` when the function asks or answers another type
 * @internal
 */
export function overBytes<O extends EastType>(fn: unknown, asks: EastType, answers: O, refusal: string): ExprType<FunctionType<[BlobType], O>> {
    const author = East.value(fn as SubtypeExprOrValue<FunctionType>) as ExprType<FunctionType>;
    const type = Expr.type(author as unknown as Expr) as EastType;
    if (type.type !== "Function" || type.inputs.length !== 1 || !isTypeEqual(type.inputs[0]!, asks) || !isTypeEqual(type.output, answers)) {
        throw new Error(refusal);
    }
    return East.function([BlobType], answers as EastType, ($, bytes) => {
        const call = $.const(author as unknown as ExprType<FunctionType<[EastType], EastType>>);
        return call(bytes.decodeBeast(asks, "v2"));
    }) as unknown as ExprType<FunctionType<[BlobType], O>>;
}
