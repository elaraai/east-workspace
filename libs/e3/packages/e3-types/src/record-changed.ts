/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Whether a record's value changed, as the East programs ask it that write a
 * record: e3's own, and those a page builds for a Save.
 *
 * `==` calls every two functions equal, so a row whose function alone changed
 * would pass for unchanged (#2165). Its patch tells. Whether a type can hold a
 * function is asked once, as the program is built: values of one that holds
 * none are compared with `!=`, which costs less than a patch does.
 */

import {
  East,
  Expr,
  isDataType,
  type BlockBuilder,
  type BooleanType,
  type EastType,
  type ExprType,
  type NullType,
  type VariantExpr,
} from '@elaraai/east';

/**
 * Whether two values of one type differ: `!=`, or, where their type holds a
 * function, whether the patch between them is any but `unchanged`.
 *
 * @param was - The value before
 * @param is - The value after
 * @returns The check, a Boolean expression
 */
export function differs(was: Expr, is: Expr): ExprType<BooleanType> {
  if (isDataType(Expr.type(was))) return East.notEqual<EastType>(was, is);
  return (East.diff<EastType>(was, is) as unknown as VariantExpr<{ unchanged: NullType }>).hasTag('unchanged').not();
}

/**
 * Runs `then` with the patch between two values, where they differ as
 * {@link differs} tells it. The patch is made once: after the `!=`, or, where
 * the type holds a function, before the check, which reads it.
 *
 * @param $ - The block the check is made in
 * @param diff - Makes the patch: `East.diff`, or a program's own function of it
 * @param was - The value before
 * @param is - The value after
 * @param then - Builds what is done with the patch, in a block of its own
 */
export function whereChanged<Ret>(
  $: BlockBuilder<Ret>, diff: (was: Expr, is: Expr) => Expr, was: Expr, is: Expr, then: ($: BlockBuilder<Ret>, patch: Expr) => void,
): void {
  if (isDataType(Expr.type(was))) {
    $.if(East.notEqual<EastType>(was, is), ($) => { then($, diff(was, is)); });
  } else {
    const patch = $.let(diff(was, is));
    $.if((patch as unknown as VariantExpr<{ unchanged: NullType }>).hasTag('unchanged').not(), ($) => { then($, patch); });
  }
}
