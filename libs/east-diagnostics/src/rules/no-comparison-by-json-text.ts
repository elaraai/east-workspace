/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import type * as ts from "typescript";
import type { EastRule, RuleContext } from "../types.js";
import { importsEastPackage } from "../east-source.js";
import { constInitializer, isGlobalBuiltin, skipValueWrappers } from "../east-value.js";

const NAME = "no-comparison-by-json-text";
const CODE = 990038;

/** Is `e` the JSON text of a value: `JSON.stringify(…)`, or a `const` bound to one? */
function isJsonText(e: ts.Expression, ctx: RuleContext, depth: number): boolean {
  const t = ctx.ts;
  const expr = skipValueWrappers(e, t);
  if (t.isCallExpression(expr)) {
    const callee = expr.expression;
    return t.isPropertyAccessExpression(callee) && t.isIdentifier(callee.expression) && callee.expression.text === "JSON" &&
      callee.name.text === "stringify" && expr.arguments.length > 0 && isGlobalBuiltin(callee.expression, ctx);
  }
  if (t.isIdentifier(expr) && depth < 3) {
    const bound = constInitializer(expr, ctx);
    return bound !== undefined && isJsonText(bound, ctx, depth + 1);
  }
  return false;
}

// Two values compared by their JSON text are compared by something else than
// what they are. The text differs with the order an object's keys were set in,
// so two equal values compare unequal; it drops `undefined` and writes `NaN` as
// `null` and a Map or a Set as `{}`, so two unequal values compare equal; and
// `JSON.stringify` throws on a bigint, which is what an East Integer decodes
// to. `equalFor(T)` compares two East values as East defines equality, whatever
// their TypeScript types say of them: this rule reads no type, so it holds a
// value typed `any` or by a mirror, where the rules that know an East value by
// its type are blind. Plain data is compared by its fields, or deeply.
//
// Only a comparison of two texts is flagged, each a `JSON.stringify(…)` or a
// `const` bound to one: a value's text kept and compared with another's later
// is the same comparison. A text held against a string written out checks the
// text itself.
export const noComparisonByJsonText: EastRule = {
  name: NAME,
  code: CODE,
  description:
    "Flag === / !== between the JSON text of two values (JSON.stringify of each) — use equalFor(T) for East values, the fields or a deep comparison for plain data.",
  check(node, ctx) {
    const t = ctx.ts;
    if (!t.isBinaryExpression(node)) return;
    const k = t.SyntaxKind;
    const op = node.operatorToken.kind;
    if (op !== k.EqualsEqualsEqualsToken && op !== k.ExclamationEqualsEqualsToken && op !== k.EqualsEqualsToken && op !== k.ExclamationEqualsToken) return;
    const sf = ctx.sourceFile;
    if (!importsEastPackage(sf, t)) return;
    if (!isJsonText(node.left, ctx, 0) || !isJsonText(node.right, ctx, 0)) return;
    const start = node.getStart(sf);
    ctx.report({
      ruleName: NAME,
      code: CODE,
      start,
      length: node.getEnd() - start,
      messageText:
        "Two values are compared by their JSON text. The text differs with the order an object's keys were set in, drops `undefined`, writes `NaN` as `null` and a Map or Set as `{}`, and `JSON.stringify` throws on a bigint. Compare East values with `equalFor(T)(a, b)`, and plain data by its fields or with `isDeepStrictEqual` (node:util).",
      category: "warning",
    });
  },
};
