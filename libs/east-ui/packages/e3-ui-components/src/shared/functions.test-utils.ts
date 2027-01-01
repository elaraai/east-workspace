/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Rows that hold a function, for the tests of what asks whether a row changed:
 * another function is a change, and the same one made again is none. East's
 * `equalFor` calls every two functions equal; the builders ask `unchangedFor`.
 */

import { East, FunctionType, IntegerType, StringType, StructType, type ValueTypeOf } from "@elaraai/east";

/** What a row's function takes and gives. */
export const Rule = FunctionType([IntegerType], IntegerType);

/** A row with a function. */
export const Ruled = StructType({ name: StringType, rule: Rule });

/** `x => x + n`, for a given n: a new function each time it is asked, of one program. */
export const adds = East.compile(East.function([IntegerType], Rule, (_$, n) => East.function([IntegerType], IntegerType, (_$2, x) => x.add(n))), []);

/** A row whose function adds `n`, made anew. */
export const ruled = (n: bigint): ValueTypeOf<typeof Ruled> => ({ name: "Press 1", rule: adds(n) });
