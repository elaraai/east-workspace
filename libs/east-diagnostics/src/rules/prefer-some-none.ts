/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import type * as ts from "typescript";
import type { EastFix, EastRule, EastTextChange, RuleContext } from "../types.js";
import { importDeclarationOf, importedNameOf, resolvesToEastImport } from "../east-source.js";
import { isEastExprType } from "../east-type.js";

const NAME = "prefer-some-none";
const CODE = 990003;

/** The members of each type in `types`, a union's taken apart. */
function membersOf(types: readonly ts.Type[]): ts.Type[] {
  return types.flatMap((type) => (type.isUnion() ? type.types : [type]));
}

/** The string-literal values of `type` (a literal or a union of them). */
function literalsOf(type: ts.Type): string[] {
  return membersOf([type]).flatMap((m) => (m.isStringLiteral() ? [m.value] : []));
}

/** The variant-shaped members of `expected` (an object with a `value` and a
 * string-literal `type`), each with its tags. An `Expr` member (a factory's
 * authoring input) or a string shorthand is none. */
function variantMembers(expected: readonly ts.Type[], at: ts.Node, ctx: RuleContext): { member: ts.Type; tags: string[] }[] {
  const out: { member: ts.Type; tags: string[] }[] = [];
  for (const member of membersOf(expected)) {
    if (isEastExprType(member)) continue;
    if (ctx.checker.getPropertyOfType(member, "value") === undefined) continue;
    const tag = ctx.checker.getPropertyOfType(member, "type");
    if (tag === undefined) continue;
    out.push({ member, tags: literalsOf(ctx.checker.getTypeOfSymbolAtLocation(tag, at)) });
  }
  return out;
}

/** The types of property `name` across the members of `types`. */
function propertyTypes(types: readonly ts.Type[], name: string, at: ts.Node, ctx: RuleContext): ts.Type[] {
  return membersOf(types).flatMap((m) => {
    const prop = ctx.checker.getPropertyOfType(m, name);
    return prop === undefined ? [] : [ctx.checker.getTypeOfSymbolAtLocation(prop, at)];
  });
}

/** Does `type` say nothing about what is expected — `any`, `unknown`, a type
 * parameter still being inferred? */
function uninformative(type: ts.Type, ctx: RuleContext): boolean {
  const t = ctx.ts;
  return (type.flags & (t.TypeFlags.Any | t.TypeFlags.Unknown | t.TypeFlags.TypeParameter)) !== 0;
}

/** The tag an argument writes out — a string literal, alone or `as const` — or
 * `undefined` for any other expression. */
function writtenTag(arg: ts.Expression | undefined, ctx: RuleContext): string | undefined {
  const t = ctx.ts;
  if (arg === undefined) return undefined;
  if (t.isStringLiteralLike(arg)) return arg.text;
  if (t.isAsExpression(arg) && t.isConstTypeReference(arg.type) && t.isStringLiteralLike(arg.expression)) return arg.expression.text;
  return undefined;
}

/** What `e` may be expected to be, as the types it could take — empty when
 * nothing says. The payload of the generic `variant(tag, payload)` gets no
 * context from TypeScript (its type is inferred from the payload itself), so
 * the expected type is read down from the enclosing value's instead: the payload
 * of an East `variant(tag, …)` is the `value` of each expected member with that
 * tag — `some(payload)`, which is `variant("some", payload)`, the same — and a
 * property of an object literal is that property of the literal's expected
 * types. Anywhere else, TypeScript's own contextual type. */
function expectedTypes(e: ts.Expression, ctx: RuleContext, depth = 0): ts.Type[] {
  const t = ctx.ts;
  const parent = e.parent;
  if (depth < 8 && t.isPropertyAssignment(parent) && parent.initializer === e && (t.isIdentifier(parent.name) || t.isStringLiteral(parent.name))) {
    const literal = expectedTypes(parent.parent, ctx, depth + 1);
    if (literal.length > 0) return propertyTypes(literal, parent.name.text, e, ctx);
  }
  if (depth < 8 && t.isCallExpression(parent) && t.isIdentifier(parent.expression) && resolvesToEastImport(parent.expression, ctx.checker, t)) {
    const builder = importedNameOf(parent.expression, ctx.checker, t);
    const payloadOf = builder === "variant" && parent.arguments[1] === e ? { tag: writtenTag(parent.arguments[0], ctx) }
      : builder === "some" && parent.arguments[0] === e ? { tag: "some" }
        : undefined;
    if (payloadOf !== undefined) {
      const tag = payloadOf.tag;
      if (tag === undefined) return [];
      const matches = variantMembers(expectedTypes(parent, ctx, depth + 1), e, ctx).filter((m) => m.tags.includes(tag));
      return propertyTypes(matches.map((m) => m.member), "value", e, ctx);
    }
  }
  const direct = ctx.checker.getContextualType(e);
  return direct !== undefined && !uninformative(direct, ctx) ? [direct] : [];
}

/** A symbol, an import's followed to what it names. */
function named(symbol: ts.Symbol, ctx: RuleContext): ts.Symbol {
  return (symbol.flags & ctx.ts.SymbolFlags.Alias) !== 0 ? ctx.checker.getAliasedSymbol(symbol) : symbol;
}

/** What makes `name` East's own at `at`: nothing, where it already is; one
 * edit, adding it to the import that binds `variant`; or `undefined` where it
 * cannot be — the module `variant` came from exports none, something else is
 * called `name` there, or `variant` is not bound by a list of names. */
function importing(name: "some" | "none", callee: ts.Identifier, at: ts.Node, ctx: RuleContext): EastTextChange[] | undefined {
  const t = ctx.ts;
  const declaration = importDeclarationOf(ctx.checker.getSymbolAtLocation(callee), t);
  if (declaration === undefined) return undefined;
  const module = ctx.checker.getSymbolAtLocation(declaration.moduleSpecifier);
  const exported = module === undefined ? undefined : ctx.checker.getExportsOfModule(module).find((s) => s.name === name);
  if (exported === undefined) return undefined;
  // A value, a type or a namespace of that name: an import binds all three
  const meaning = t.SymbolFlags.Value | t.SymbolFlags.Type | t.SymbolFlags.Namespace | t.SymbolFlags.Alias;
  const visible = ctx.checker.getSymbolsInScope(at, meaning).find((s) => s.name === name);
  if (visible !== undefined) return named(visible, ctx) === named(exported, ctx) ? [] : undefined;
  const bindings = declaration.importClause?.namedBindings;
  if (bindings === undefined || !t.isNamedImports(bindings)) return undefined;
  const specifier = bindings.elements.find((e) => e.name.text === callee.text);
  if (specifier === undefined) return undefined;
  return [{ start: specifier.getEnd(), length: 0, newText: `, ${name}` }];
}

/** Does this stretch of source hold a comment? Asked only of a stretch holding
 * the tag and a `null`, neither of which can spell one. */
function holdsComment(text: string): boolean {
  return /\/[/*]/.test(text);
}

/** The fix: `some(value)` for `variant("some", value)`, `none` for
 * `variant("none", null)`. East defines each as exactly that call, so the value
 * and its type are the same. Where the type the call lands in says it is an
 * Option (`option`), the fix applies unasked; where nothing says, the call may
 * be a case of a variant no type names, and the fix is offered. None where the
 * call says more than a tag and a payload (type arguments, a comment the edit
 * would drop, a `none` holding anything but `null`), or where `some` / `none`
 * cannot be East's at the call. */
function fixOf(node: ts.CallExpression, callee: ts.Identifier, tag: "some" | "none", option: boolean, ctx: RuleContext): EastFix | undefined {
  const t = ctx.ts;
  const sf = ctx.sourceFile;
  if (node.typeArguments !== undefined || node.questionDotToken !== undefined) return undefined;
  const start = node.getStart(sf);
  const [first, payload] = node.arguments;
  let changes: EastTextChange[];
  if (tag === "some") {
    if (node.arguments.length !== 2 || first === undefined || payload === undefined || t.isSpreadElement(payload)) return undefined;
    // The callee is renamed and the tag taken out, up to the payload: the
    // payload, the lines it is laid out over and what follows stay as written
    const from = first.getStart(sf);
    const to = payload.getStart(sf);
    if (holdsComment(sf.text.slice(from, to))) return undefined;
    const name = callee.getStart(sf);
    changes = [{ start: name, length: callee.getEnd() - name, newText: "some" }, { start: from, length: to - from, newText: "" }];
  } else {
    if (node.arguments.length > 2 || (payload !== undefined && payload.kind !== t.SyntaxKind.NullKeyword)) return undefined;
    const length = node.getEnd() - start;
    if (holdsComment(sf.text.slice(start, start + length))) return undefined;
    changes = [{ start, length, newText: "none" }];
  }
  const imported = importing(tag, callee, node, ctx);
  if (imported === undefined) return undefined;
  return {
    description: tag === "some" ? "Use some(value)" : "Use none",
    changes: [...changes, ...imported],
    ...(option ? { automatic: true } : {}),
  };
}

// `some(x)` / `none` are the canonical Option constructors; `variant("some", x)`
// and `variant("none", null)` produce the same value but are discouraged. A
// variant whose type has other cases beside one named `none` or `some` (a text
// decoration's `none`, a path's `some` step) is not an Option, and keeps its
// `variant(…)`; the rule reads that type through the payloads the value sits in.
export const preferSomeNone: EastRule = {
  name: NAME,
  code: CODE,
  description: 'Prefer some()/none over variant("some", …)/variant("none", null) for an Option.',
  check(node, ctx) {
    const t = ctx.ts;
    if (!t.isCallExpression(node)) return;
    const callee = node.expression;
    if (!t.isIdentifier(callee) || callee.text !== "variant") return;
    // Only the East `variant` — an unrelated local function that happens to be
    // called `variant` (in a file that never touches East) is not our business.
    if (!resolvesToEastImport(callee, ctx.checker, t)) return;

    const tag = writtenTag(node.arguments[0], ctx);
    if (tag !== "some" && tag !== "none") return;

    const expected = variantMembers(expectedTypes(node, ctx), node, ctx);
    if (expected.some((m) => m.tags.some((other) => other !== "some" && other !== "none"))) return;
    // The type says Option where it expects both cases, `some` and `none`, and
    // names every case it expects. Where none says, the call is flagged all the
    // same: a value bound without a type, or a generic parameter, whose type is
    // inferred from the call and so expects the one case the call wrote
    const tags = new Set(expected.flatMap((m) => m.tags));
    const option = tags.has("some") && tags.has("none") && expected.every((m) => m.tags.length > 0);

    const sf = ctx.sourceFile;
    const start = node.getStart(sf);
    const fix = fixOf(node, callee, tag, option, ctx);
    ctx.report({
      ruleName: NAME,
      code: CODE,
      start,
      length: node.getEnd() - start,
      messageText:
        (tag === "some"
          ? 'Use `some(value)` instead of `variant("some", value)`.'
          : 'Use `none` instead of `variant("none", null)`.') +
        " If this is the case of a variant that is not an Option, type the value it builds (`ValueTypeOf<typeof T>`) so the case can be told apart.",
      category: "warning",
      ...(fix === undefined ? {} : { fix }),
    });
  },
};
