/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { analyze, analyzeProgram, applyFix, typeErrors } from "./harness.js";

const PRELUDE = `import { East, IntegerType, FloatType, ArrayType, variant, some, none } from "@elaraai/east";\n`;

function wrap(body: string): string {
  return `${PRELUDE}export const f = East.function([], IntegerType, ($) => {\n${body}\n  return 1n;\n});\n`;
}

function rule(source: string, ruleName: string) {
  return analyze(source).filter((d) => d.ruleName === ruleName);
}

// ── prefer-some-none ────────────────────────────────────────────────
test('prefer-some-none: flags variant("some", x)', () => {
  assert.equal(rule(wrap(`  const v = $.const(variant("some", 1n));`), "prefer-some-none").length, 1);
});

test('prefer-some-none: flags variant("none", null)', () => {
  assert.equal(rule(wrap(`  const v = $.const(variant("none", null));`), "prefer-some-none").length, 1);
});

test("prefer-some-none: silent on a normal variant tag", () => {
  assert.equal(rule(wrap(`  const v = $.const(variant("active", 1n));`), "prefer-some-none").length, 0);
});

test("prefer-some-none: flags an Option's case built as a variant in host code", () => {
  const src = `import { OptionType, IntegerType, variant, type ValueTypeOf } from "@elaraai/east";\nconst MaybeInt = OptionType(IntegerType);\nexport const a: ValueTypeOf<typeof MaybeInt> = variant("some", 1n);\nexport const b: ValueTypeOf<typeof MaybeInt> = variant("none", null);\n`;
  assert.equal(rule(src, "prefer-some-none").length, 2);
});

test("prefer-some-none: silent on a `none` or `some` case of a variant that is not an Option", () => {
  // A text decoration's `none`, a path's `some` step: `none` / `some()` would
  // build the same value but name it an Option it is not.
  const src = `import { VariantType, NullType, StringType, variant, type ValueTypeOf } from "@elaraai/east";\nconst DecorationType = VariantType({ none: NullType, underline: NullType });\nconst StepType = VariantType({ field: StringType, some: NullType });\nexport const d: ValueTypeOf<typeof DecorationType> = variant("none", null);\nexport const path: ValueTypeOf<typeof StepType>[] = [variant("field", "a"), variant("some", null)];\n`;
  assert.equal(rule(src, "prefer-some-none").length, 0);
});

test("prefer-some-none: reads the expected type through an enclosing variant's payload", () => {
  // A plan row's group summary is its own variant, `none` among its cases; typed,
  // the fixture says so, and the rule reads it through `variant("group", …)`.
  const src = `import { VariantType, StructType, NullType, IntegerType, variant, type ValueTypeOf } from "@elaraai/east";\nconst SummaryType = VariantType({ none: NullType, cells: IntegerType });\nconst KindType = VariantType({ group: StructType({ summary: SummaryType }) });\nexport const g: ValueTypeOf<typeof KindType> = variant("group", { summary: variant("none", null) });\nexport const f = (): ValueTypeOf<typeof KindType> => variant("group", { summary: variant("none", null) });\n`;
  assert.equal(rule(src, "prefer-some-none").length, 0);
});

test("prefer-some-none: still flags an untyped payload's `none`, and an Option inside a typed payload", () => {
  const src = `import { VariantType, StructType, IntegerType, OptionType, variant, type ValueTypeOf } from "@elaraai/east";\nconst KindType = VariantType({ span: StructType({ rollup: OptionType(IntegerType) }) });\nexport const untyped = variant("group", { summary: variant("none", null) });\nexport const typed: ValueTypeOf<typeof KindType> = variant("span", { rollup: variant("none", null) });\n`;
  assert.equal(rule(src, "prefer-some-none").length, 2);
});

test("prefer-some-none: silent on an unrelated local `variant` function (non-East)", () => {
  // A file that never imports East defining its own `variant` — not our business.
  const src = `const variant = (tag: string, v: unknown) => ({ tag, v });\nexport const _u = variant("some", 1);\n`;
  assert.equal(rule(src, "prefer-some-none").length, 0);
});

/** `source` with the rule's fixes made one at a time, each found afresh, until
 * none is left to make. */
function fixedSomeNone(source: string): string {
  let out = source;
  for (let i = 0; i < 20; i++) {
    const fix = rule(out, "prefer-some-none").find((d) => d.fix !== undefined)?.fix;
    if (fix === undefined) return out;
    out = applyFix(out, fix);
  }
  throw new Error("the fixes never ran out");
}

const OPTION = `const MaybeInt = OptionType(IntegerType);\ntype Maybe = ValueTypeOf<typeof MaybeInt>;\n`;

test("prefer-some-none: the fix writes `some(value)` and `none`, applies unasked, and the file still type-checks", () => {
  const src = `import { OptionType, IntegerType, variant, some, none, type ValueTypeOf } from "@elaraai/east";\n${OPTION}export const a: Maybe = variant("some", 1n);\nexport const b: Maybe = variant("none", null);\nexport const c: Maybe = variant("none");\nexport const used = [some(2n), none];\n`;
  const hits = rule(src, "prefer-some-none");
  assert.deepEqual(hits.map((d) => d.fix?.automatic), [true, true, true]);
  // Both names are East's here already, so the import is left alone: `some`
  // renames the callee and takes the tag out, `none` replaces the call
  assert.deepEqual(hits.map((d) => d.fix?.changes.length), [2, 1, 1]);
  const fixed = fixedSomeNone(src);
  assert.match(fixed, /a: Maybe = some\(1n\);\nexport const b: Maybe = none;\nexport const c: Maybe = none;\n/);
  assert.equal(rule(fixed, "prefer-some-none").length, 0);
  assert.deepEqual(typeErrors(fixed), []);
});

test("prefer-some-none: the fix applies unasked only where the type says Option — offered where no type says, or the type is any variant", () => {
  const src = `import { East, IntegerType, OptionType, variant, some, none, type ValueTypeOf } from "@elaraai/east";\n${OPTION}declare function takeOption(v: Maybe): void;\ndeclare function takeAny(v: variant): void;\nexport const typed: Maybe = variant("none", null);\ntakeOption(variant("some", 1n));\nexport const untyped = variant("none", null);\ntakeAny(variant("none", null));\nexport const f = East.function([], IntegerType, ($) => {\n  const v = $.const(variant("some", 1n));\n  return 1n;\n});\nexport const used = [some(2n), none];\n`;
  const hits = rule(src, "prefer-some-none");
  assert.deepEqual(hits.map((d) => d.fix?.automatic), [true, true, undefined, undefined, undefined]);
  // Offered all the same: the edit is the one the typed call gets
  assert.ok(hits.every((d) => d.fix !== undefined));
});

test("prefer-some-none: reads the expected type through `some(…)` as through `variant(\"some\", …)`, so fixing the Option leaves its payload's own `none` alone", () => {
  // A pooling mode's `none` inside an Option: the Option is built with
  // `some(…)`, the mode keeps its `variant(…)` — before the fix and after
  const src = `import { VariantType, StructType, NullType, OptionType, variant, some, type ValueTypeOf } from "@elaraai/east";\nconst PoolingType = VariantType({ none: NullType, full: NullType });\nconst ConfigType = StructType({ pooling: OptionType(PoolingType) });\nexport const a: ValueTypeOf<typeof ConfigType> = { pooling: some(variant("none", null)) };\nexport const b: ValueTypeOf<typeof ConfigType> = { pooling: variant("some", variant("none", null)) };\n`;
  const hits = rule(src, "prefer-some-none");
  assert.equal(hits.length, 1);
  assert.equal(src.slice(hits[0]!.start, hits[0]!.start + hits[0]!.length), `variant("some", variant("none", null))`);
  assert.equal(hits[0]!.fix?.automatic, true);
  const fixed = fixedSomeNone(src);
  assert.match(fixed, /a: ValueTypeOf<typeof ConfigType> = \{ pooling: some\(variant\("none", null\)\) \};\nexport const b: ValueTypeOf<typeof ConfigType> = \{ pooling: some\(variant\("none", null\)\) \};\n$/);
  assert.equal(rule(fixed, "prefer-some-none").length, 0);
  assert.deepEqual(typeErrors(fixed), []);
});

test("prefer-some-none: a tag written `as const` is the tag — flagged and fixed as the bare literal is", () => {
  const src = `import { OptionType, FloatType, VariantType, NullType, variant, some, none, type ValueTypeOf } from "@elaraai/east";\nconst MaybeFloat = OptionType(FloatType);\nconst ModeType = VariantType({ none: NullType, full: NullType });\nexport const a: ValueTypeOf<typeof MaybeFloat> = variant("none" as const, null);\nexport const b: ValueTypeOf<typeof MaybeFloat> = variant("some" as const, 0.5);\nexport const mode: ValueTypeOf<typeof ModeType> = variant("none" as const, null);\nexport const used = [some(1.5), none];\n`;
  assert.equal(rule(src, "prefer-some-none").length, 2);
  const fixed = fixedSomeNone(src);
  assert.match(fixed, /MaybeFloat> = none;\nexport const b: ValueTypeOf<typeof MaybeFloat> = some\(0\.5\);\nexport const mode: ValueTypeOf<typeof ModeType> = variant\("none" as const, null\);\n/);
  assert.deepEqual(typeErrors(fixed), []);
});

test("prefer-some-none: the fix adds `some` / `none` to the import that binds `variant`, on one line or many", () => {
  const body = `${OPTION}export const a: Maybe = variant("some", 1n);\nexport const b: Maybe = variant("none", null);\nexport const kept = variant("other", 1n);\n`;
  const oneLine = fixedSomeNone(`import { OptionType, IntegerType, variant, type ValueTypeOf } from "@elaraai/east";\n${body}`);
  assert.match(oneLine, /^import \{ OptionType, IntegerType, variant, none, some, type ValueTypeOf \} from "@elaraai\/east";\n/);
  assert.match(oneLine, /= some\(1n\);\nexport const b: Maybe = none;\nexport const kept = variant\("other", 1n\);\n$/);
  assert.deepEqual(typeErrors(oneLine), []);
  const manyLines = fixedSomeNone(`import {\n    variant,\n    OptionType,\n    IntegerType,\n    type ValueTypeOf,\n} from "@elaraai/east";\n${body}`);
  assert.match(manyLines, /^import \{\n {4}variant, none, some,\n {4}OptionType,/);
  assert.deepEqual(typeErrors(manyLines), []);
});

test("prefer-some-none: the fix keeps the payload as written — over lines, with a trailing comma, one Option in another, inside an East block", () => {
  const src = `import { variant, some, none } from "@elaraai/east";\nexport const spread = variant(\n    "some",\n    [1n, 2n],\n);\nexport const nested = variant('some', variant("some", variant("none", null)));\n`;
  const hits = rule(src, "prefer-some-none");
  assert.equal(hits.length, 4);
  // No edit reaches into another, so a tool makes them all in one pass
  const all = { description: "all", changes: hits.flatMap((d) => d.fix!.changes) };
  const spans = [...all.changes].sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i - 1]!.start + spans[i - 1]!.length <= spans[i]!.start);
  assert.equal(applyFix(src, all), `import { variant, some, none } from "@elaraai/east";\nexport const spread = some(\n    [1n, 2n],\n);\nexport const nested = some(some(none));\n`);
  const inBlock = fixedSomeNone(wrap(`  const v = $.const(variant("some", 1n));\n  const w = $.const(variant("none", null));`));
  assert.match(inBlock, /\$\.const\(some\(1n\)\);\n {2}const w = \$\.const\(none\);/);
});

test("prefer-some-none: flagged with no fix where the edit would drop or change something — a comment, type arguments, a `none` holding more than `null`", () => {
  const src = `import { variant, some, none } from "@elaraai/east";\nexport const a = variant("some", /* why */ 1n);\nexport const b = variant<"some", bigint>("some", 1n);\nexport const c = variant("none", null as null);\nexport const d = variant(/* absent */ "none", null);\nexport const used = [some(2n), none];\n`;
  const hits = rule(src, "prefer-some-none");
  assert.equal(hits.length, 4);
  assert.deepEqual(hits.map((d) => d.fix), [undefined, undefined, undefined, undefined]);
});

test("prefer-some-none: flagged with no fix where `some` / `none` is not East's at the call — a parameter of that name, a local type, a package that exports neither", () => {
  // A parameter called `some` hides East's, imported or not; a type called
  // `none` would collide with the import the fix adds
  const shadowed = `import { variant, some } from "@elaraai/east";\nexport const f = (some: bigint) => variant("some", some);\nexport const g = (x: bigint) => variant("some", x);\nexport const used = some(1n);\n`;
  assert.deepEqual(rule(shadowed, "prefer-some-none").map((d) => d.fix === undefined), [true, false]);
  const unimported = `import { variant } from "@elaraai/east";\nexport const f = (some: bigint) => variant("some", some);\ntype none = null;\nexport const n: none = null;\nexport const g = variant("none", null);\n`;
  assert.deepEqual(rule(unimported, "prefer-some-none").map((d) => d.fix), [undefined, undefined]);
  const dir = process.cwd();
  const entry = join(dir, "__prefer_some_none_entry__.ts");
  const files = {
    [join(dir, "node_modules/@elaraai/variant-fixture/index.d.ts")]:
      `declare module "@elaraai/variant-fixture" {\n  export function variant<T extends string, V>(type: T, value: V): { type: T; value: V };\n}\n`,
    [entry]: `import { variant } from "@elaraai/variant-fixture";\nexport const a = variant("some", 1n);\n`,
  };
  const hits = analyzeProgram(files, entry, {}).filter((d) => d.ruleName === "prefer-some-none");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.fix, undefined);
});

// ── no-handrolled-variant ───────────────────────────────────────────
test("no-handrolled-variant: flags an object literal where a variant is expected", () => {
  const src = `${PRELUDE}import type { variant } from "@elaraai/east";\ndeclare function take(v: variant<"a" | "b", bigint>): void;\ntake({ type: "a", value: 1n });\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-handrolled-variant").length, 1);
});

test("no-handrolled-variant: silent when using variant()", () => {
  const src = `${PRELUDE}import type { variant } from "@elaraai/east";\ndeclare function take(v: variant<"a" | "b", bigint>): void;\ntake(variant("a", 1n));\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-handrolled-variant").length, 0);
});

test("no-handrolled-variant: silent on an options object the expected union also admits", () => {
  // A factory taking an Option or its own options object: `{ max }` spells no tag.
  const src = `${PRELUDE}import type { variant } from "@elaraai/east";\ndeclare function take(v: variant<"a", bigint> | { max: number }): void;\ntake({ max: 1 });\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-handrolled-variant").length, 0);
});

test("no-handrolled-variant: flags a variant built by hand whatever slot it lands in — a hand-written `{ type; value }` parameter, `unknown`, none at all", () => {
  // None of these slots says "variant", and each object is one all the same: a
  // fixture handed through an untyped parameter never reaches East as one.
  const src = `${PRELUDE}declare function struct(s: { type: string; value: bigint }): void;\ndeclare function opaque(v: unknown): void;\nstruct({ type: "a", value: 1n });\nopaque({ type: "b", value: { label: "x" } });\nexport const loose = { type: "c", value: null };\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-handrolled-variant").length, 3);
});

test("no-handrolled-variant: flags a variant spelled out in a test matcher, nested or not", () => {
  // `expect(x).toMatchObject({ value: { type: "some", value: 50 } })` — the
  // expectation is a variant built by hand; `some(50)` is the one East builds.
  const src = `${PRELUDE}declare function match<E extends object>(expected: E): void;\nmatch({ value: { type: "some", value: 50 } });\nmatch({ type: "none", value: null });\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-handrolled-variant").length, 2);
});

test("no-handrolled-variant: silent on an object that is more than a tag and a payload, and in a file that does not use East", () => {
  const withMore = `${PRELUDE}export const row = { type: "a", value: 1n, label: "x" };\n`;
  assert.equal(analyze(withMore).filter((d) => d.ruleName === "no-handrolled-variant").length, 0);
  const plain = `export const option = { type: "a", value: 1 };\n`;
  assert.equal(analyze(plain).filter((d) => d.ruleName === "no-handrolled-variant").length, 0);
});

test("no-handrolled-variant: silent where East's own host-side API asks for a `{ type, value }` — a merge `Resolution`", () => {
  // `mergeWithResolutionsFor` takes a plain TypeScript union, not a variant.
  const src = `${PRELUDE}import type { Resolution } from "@elaraai/east";\nexport const r: Resolution = { type: "manual", value: 1n };\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-handrolled-variant").length, 0);
});

test("no-handrolled-variant: silent where a library's own type declares `type` and `value` — flagged where this project's does", () => {
  // A third-party input's props are a `{ type, value }` of its own, not East's;
  // the same object for a parameter this project typed by hand is a variant.
  const dir = process.cwd();
  const entry = join(dir, "__handrolled_variant_entry__.ts");
  const files = {
    [join(dir, "node_modules/ui-lib-fixture/index.d.ts")]:
      `declare module "ui-lib-fixture" {\n  export interface InputProps { type: string; value: string }\n  export function input(props: InputProps): void;\n}\n`,
    [entry]: `${PRELUDE}import { input } from "ui-lib-fixture";\ndeclare function own(props: { type: string; value: string }): void;\ninput({ type: "text", value: "hello" });\nown({ type: "text", value: "hello" });\n`,
  };
  const hits = analyzeProgram(files, entry, {}).filter((d) => d.ruleName === "no-handrolled-variant");
  assert.equal(hits.length, 1);
  assert.equal(files[entry]!.slice(hits[0]!.start - 4, hits[0]!.start), "own(");
});

// ── no-east-namespaced-type ─────────────────────────────────────────
test("no-east-namespaced-type: flags East.IntegerType", () => {
  const src = `${PRELUDE}export const t = East.IntegerType;\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-east-namespaced-type").length, 1);
});

test("no-east-namespaced-type: silent on East.value / East.function", () => {
  assert.equal(rule(wrap(`  const a = $.let(1n, IntegerType);`), "no-east-namespaced-type").length, 0);
});

// ── prefer-let-const-over-east-value ────────────────────────────────
test("prefer-let-const-over-east-value: flags East.value() declaration inside a block", () => {
  assert.equal(rule(wrap(`  const xs = East.value([1n, 2n]);`), "prefer-let-const-over-east-value").length, 1);
});

test("prefer-let-const-over-east-value: silent at module level", () => {
  const src = `${PRELUDE}export const xs = East.value([1n, 2n]);\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "prefer-let-const-over-east-value").length, 0);
});

test("prefer-let-const-over-east-value: flags `return East.value(...)` inside a block", () => {
  const src = `${PRELUDE}export const g = East.function([], IntegerType, ($) => { return East.value(1n); });\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "prefer-let-const-over-east-value").length, 1);
});

test("prefer-let-const-over-east-value: flags East.value() as a .map callback's concise body", () => {
  const src = `${PRELUDE}export const g = East.function([ArrayType(IntegerType)], ArrayType(IntegerType), ($, xs) => {\n  const ys = $.let(xs.map(($, x) => East.value(x.add(1n), IntegerType)), ArrayType(IntegerType));\n  return ys;\n});\n`;
  const hits = analyze(src).filter((d) => d.ruleName === "prefer-let-const-over-east-value");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.fix?.changes[0]?.newText, "x.add(1n)");
});

test("prefer-let-const-over-east-value: silent for a plain-value .map callback", () => {
  const src = `${PRELUDE}export const g = East.function([ArrayType(IntegerType)], ArrayType(IntegerType), ($, xs) => {\n  const ys = $.let(xs.map(($, x) => x.add(1n)), ArrayType(IntegerType));\n  return ys;\n});\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "prefer-let-const-over-east-value").length, 0);
});

test("prefer-let-const-over-east-value: silent for a free factory arrow (type is load-bearing)", () => {
  const src = `${PRELUDE}export const g = East.function([], IntegerType, ($) => {\n  const make = (n: bigint) => East.value(n, IntegerType);\n  return $.const(make(1n));\n});\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "prefer-let-const-over-east-value").length, 0);
});

// ── no-relative-src-import ──────────────────────────────────────────
test("no-relative-src-import: flags a relative ../src import", () => {
  const src = `import { Console } from "../src/console.js";\nexport const x = Console;\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-relative-src-import").length, 1);
});

test("no-relative-src-import: flags a deep @elaraai/.../src import", () => {
  const src = `import { East } from "@elaraai/east/src/index.js";\nexport const x = East;\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-relative-src-import").length, 1);
});

test("no-relative-src-import: silent on the published package name", () => {
  const src = `${PRELUDE}export const x = East;\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-relative-src-import").length, 0);
});

test("no-relative-src-import: silent when a package imports its OWN src (./src self-import)", () => {
  // The fixture lives at the package root, so `./src/...` resolves inside the
  // importing file's own package — the one legitimate relative-src import (a
  // package cannot import its own published name). `../src` (escaping the package)
  // still fires, as the test above asserts.
  const src = `import { thing } from "./src/thing.js";\nexport const x = thing;\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-relative-src-import").length, 0);
});

// ── no-let-const-in-expression ──────────────────────────────────────
test("no-let-const-in-expression: flags $.let as a struct-field value (`field: $.let(...)`)", () => {
  const src = `import { East, IntegerType, StructType } from "@elaraai/east";\nexport const f = East.function([IntegerType], StructType({ x: IntegerType }), ($, n) => {\n  return { x: $.let(n.add(1n), IntegerType) };\n});\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-let-const-in-expression").length, 1);
});

test("no-let-const-in-expression: flags $.let as an array element", () => {
  assert.equal(rule(wrap(`  const xs = [$.let(1n, IntegerType)];`), "no-let-const-in-expression").length, 1);
});

test("no-let-const-in-expression: flags $.let passed as an argument ($.if($.let(...)))", () => {
  const src = wrap(`  $.if($.let(true, IntegerType), ($) => {});`);
  assert.equal(rule(src, "no-let-const-in-expression").length, 1);
});

test("no-let-const-in-expression: flags chaining off $.let", () => {
  assert.equal(rule(wrap(`  const y = $.let(0n, IntegerType).add(1n);`), "no-let-const-in-expression").length, 1);
});

test("no-let-const-in-expression: flags $.const buried as a call argument inside $.let's value", () => {
  // Reported miss: `$.let(East.max(preds.get(i), $.const(0.0)))` — the inner
  // $.const is an argument to a call nested in $.let's value (same AST shape as
  // `n.add($.const(2n))`), so it must still fire even though the outer $.let is
  // a valid const initializer.
  const src = `${PRELUDE}export const g = East.function([IntegerType], IntegerType, ($, n) => {
  const y = $.let(n.add($.const(2n)), IntegerType);
  return y;
});\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-let-const-in-expression").length, 1);
});

test("no-let-const-in-expression: silent for a plain const declaration", () => {
  assert.equal(rule(wrap(`  const a = $.let(0n, IntegerType);`), "no-let-const-in-expression").length, 0);
});

test("no-let-const-in-expression: silent when parenthesized then assigned", () => {
  assert.equal(rule(wrap(`  const a = ($.let(0n, IntegerType));`), "no-let-const-in-expression").length, 0);
});

test("no-let-const-in-expression: silent on `return $.const(...)` (canonical)", () => {
  const src = `${PRELUDE}export const g = East.function([], IntegerType, ($) => { return $.const(42n, IntegerType); });\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-let-const-in-expression").length, 0);
});

test("no-let-const-in-expression: silent on a concise arrow body `($) => $.const(...)`", () => {
  const src = `${PRELUDE}export const g = East.function([], IntegerType, ($) => $.const(42n, IntegerType));\n`;
  assert.equal(analyze(src).filter((d) => d.ruleName === "no-let-const-in-expression").length, 0);
});