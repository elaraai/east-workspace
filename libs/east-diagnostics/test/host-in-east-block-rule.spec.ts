/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { analyze, analyzeProgram, analyzeTsx } from "./harness.js";

const PRELUDE = `import { East, Expr, IntegerType, FloatType, StringType, BooleanType, ArrayType, DictType, StructType, variant, some, none } from "@elaraai/east";\n`;
const RULE = "no-host-in-east-block";

function rule(source: string) {
  return analyze(source).filter((d) => d.ruleName === RULE);
}
const inFn = (body: string, params = "($)") => `${PRELUDE}export const f = East.function([], IntegerType, ${params} => {\n${body}\n});\n`;

// ── FIRES: host constructs inside an East block ─────────────────────────
test("flags a host builtin call (BigInt)", () => {
  assert.equal(rule(inFn(`  const x = BigInt(1);\n  return $.const(1n, IntegerType);`)).length, 1);
});

test("flags a JS Array method on a plain JS array (.indexOf)", () => {
  assert.equal(rule(inFn(`  const i = [1n, 2n, 3n].indexOf(2n);\n  return $.const(1n, IntegerType);`)).length, 1);
});

test("flags an in-block TS closure (definition + call)", () => {
  // Clause E flags the `dbl` declaration; clause A flags the `dbl(2n)` call.
  assert.equal(rule(inFn(`  const dbl = (x: bigint): bigint => x * 2n;\n  return $.const(dbl(2n), IntegerType);`)).length, 2);
});

test("flags an in-block closure that returns East via a JS `?:` (the ratioExpr shape)", () => {
  // The closure body uses a JS string-comparison `?:` over East branches, so
  // clause B stays quiet (condition is not East) — but Clause E flags the
  // closure DECLARATION itself.
  const src = `${PRELUDE}export const f = East.function([IntegerType], IntegerType, ($, n) => {\n  const pick = (key: string): Expr<IntegerType> => key === "a" ? n : n.add(1n);\n  return $.let(pick("a"), IntegerType);\n});\n`;
  // Clause E (pick declaration) + clause A (pick("a") call).
  assert.equal(rule(src).length, 2);
});

test("flags an in-block `function` declaration", () => {
  assert.equal(rule(inFn(`  function dbl(x: bigint): bigint { return x * 2n; }\n  return $.const(1n, IntegerType);`)).length, 1);
});

// ── BUG-1/FP-1: East methods chained off an in-block `any` macro/its params ──
test("does not double-flag East methods chained off an in-block `any` macro or its params", () => {
  // `sdiv` is an in-block TS macro: clause E flags its declaration, clause A flags
  // the `sdiv(x, y)` call. The East methods chained off its `any` params
  // (`b.greater`, `.ifElse`, `a.divide`) and off its `any` result (`.multiply`)
  // must NOT add separate host-call tags — they are East ops, not host calls.
  const src = `${PRELUDE}export const f = East.function([FloatType, FloatType], FloatType, ($, x, y) => {\n  const sdiv = (a: any, b: any): any => b.greater(0.0).ifElse(() => a.divide(b), () => 0.0);\n  return $.const(sdiv(x, y).multiply(100.0), FloatType);\n});\n`;
  assert.equal(rule(src).length, 2); // clause E (decl) + clause A (sdiv call)
});

test("does not flag an East method chained off an in-block macro CALL result (roundI(x).negate())", () => {
  const src = `${PRELUDE}export const f = East.function([FloatType], FloatType, ($, x) => {\n  const roundI = (v: any): any => v.add(0.5);\n  return $.const(roundI(x).negate(), FloatType);\n});\n`;
  assert.equal(rule(src).length, 2); // clause E (decl) + clause A (roundI call); `.negate()` is East
});

test("still flags a genuine host builtin call inside an in-block macro body", () => {
  // A6 exempts East METHODS chained off the macro/its params — never a host call
  // like `BigInt(...)` rooted on a global.
  const src = `${PRELUDE}export const f = East.function([], IntegerType, ($) => {\n  const mk = (v: any): any => BigInt(v);\n  return $.const(mk(1), IntegerType);\n});\n`;
  assert.equal(rule(src).length, 3); // clause E (mk decl) + clause A (BigInt host call) + clause A (mk call)
});

test("flags a host for-of loop emitting East IR", () => {
  assert.equal(rule(inFn(`  const acc = $.let(0n, IntegerType);\n  for (const x of [1n, 2n]) { $.assign(acc, acc.add(x)); }\n  return acc;`)).length, 1);
});

test("flags a host `?:` selecting East values (autofix to ifElse)", () => {
  const hits = rule(`${PRELUDE}export const f = East.function([IntegerType], IntegerType, ($, n) => {\n  const cond = $.let(n.greater(0n), BooleanType);\n  return cond ? n : n.add(1n);\n});\n`);
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.fix!.changes[0]!.newText, /\.ifElse\(/);
});

test("flags host `&&` on East booleans", () => {
  const hits = rule(`${PRELUDE}export const f = East.function([IntegerType], BooleanType, ($, n) => {\n  const a = $.let(n.greater(0n), BooleanType);\n  const b = $.let(n.less(10n), BooleanType);\n  return a && b;\n});\n`);
  assert.equal(hits.length, 1);
});

test("flags host string interpolation", () => {
  assert.equal(rule(`${PRELUDE}export const f = East.function([StringType], StringType, ($, s) => {\n  return $.const(\`p\${s}\`, StringType);\n});\n`).length, 1);
});

test("flags host index access on a JS array (`adopt[ti]`)", () => {
  // The `disc` JS array's `$.let` elements are no-let-const-in-expression's job;
  // this asserts the no-host-in-east-block index-access fire on `disc[0]`.
  const src = inFn(`  const disc = [$.let(1.0, FloatType), $.let(2.0, FloatType)];\n  const ti = 0;\n  return $.const(BigInt(0), IntegerType);\n  void disc[ti];`);
  assert.ok(rule(src).some((d) => /index access/.test(d.messageText)));
});

// ── SILENT: idiomatic East inside the block ─────────────────────────────
test("silent on $.const / $.let bindings of East values", () => {
  assert.equal(rule(inFn(`  const a = $.const(42n, IntegerType);\n  const m = $.let(new Map(), DictType(StringType, IntegerType));\n  return a;`)).length, 0);
});

test("silent on East Expr method chains", () => {
  assert.equal(rule(`${PRELUDE}export const f = East.function([IntegerType], IntegerType, ($, n) => {\n  return n.add(1n).multiply(2n);\n});\n`).length, 0);
});

test("silent on East collection ops with `$`-callbacks", () => {
  assert.equal(rule(inFn(`  const data = $.const([1n, 2n, 3n], ArrayType(IntegerType));\n  const doubled = $.let(data.map(($, x) => x.add(1n)));\n  return doubled.get(0n);`)).length, 0);
});

test("silent on East.value / variant / some / none / Expr.match", () => {
  assert.equal(rule(inFn(`  const v = $.const(East.value(1.0), FloatType);\n  const o = $.let(some(1n));\n  const r = $.let(Expr.match(o, { some: (_$, x) => x, none: (_$) => 0n }));\n  return r;`)).length, 0);
});

test("silent on East type constructors used in a block (@elaraai imports)", () => {
  assert.equal(rule(inFn(`  const xs = $.let([], ArrayType(StructType({ a: IntegerType })));\n  return $.const(1n, IntegerType);`)).length, 0);
});

test("silent on calling a bound East function (A0)", () => {
  assert.equal(rule(inFn(`  const inc = $.const(East.function([IntegerType], IntegerType, ($, x) => x.add(1n)));\n  return inc(2n);`)).length, 0);
});

test("silent on a JS-condition ternary over host values", () => {
  assert.equal(rule(`${PRELUDE}export const f = East.function([IntegerType], IntegerType, ($, n) => {\n  const ti = 0;\n  return ti === 0 ? n : n.add(1n);\n});\n`).length, 0);
});

test("silent outside any East block", () => {
  assert.equal(rule(`${PRELUDE}const i = [1n, 2n].indexOf(1n);\nexport const _u = i;\n`).length, 0);
});

// ── A7: platform-function definitions are East calls, not host macros ───
test("silent on calling a project-local East.platform definition (A7)", () => {
  const src = `${PRELUDE}const fetchRows = East.platform("proj.fetch_rows", [IntegerType], ArrayType(IntegerType));\nexport const f = East.function([IntegerType], ArrayType(IntegerType), ($, n) => $.return(fetchRows(n)));\n`;
  assert.equal(rule(src).length, 0);
});

test("silent on an East.asyncPlatform definition called inside an asyncFunction (A7)", () => {
  const src = `${PRELUDE}const load = East.asyncPlatform("proj.load", [StringType], StringType);\nexport const f = East.asyncFunction([StringType], StringType, ($, s) => $.return(load(s)));\n`;
  assert.equal(rule(src).length, 0);
});

test("silent on a genericPlatform definition call (A7)", () => {
  const src = `${PRELUDE}const pick = East.genericPlatform("proj.pick", ["T"], ["T"], "T");\nexport const f = East.function([IntegerType], IntegerType, ($, n) => $.return(pick([IntegerType], n)));\n`;
  assert.equal(rule(src).length, 0);
});

test("silent on a platform call nested as an argument to an East constructor (a downstream project's shape)", () => {
  // `$.let(some(run(frame, q)), …)` — `some(…)` is A5, the inner platform call A7.
  const src = `${PRELUDE}const run = East.platform("proj.run", [IntegerType], IntegerType);\nexport const f = East.function([ArrayType(IntegerType)], ArrayType(IntegerType), ($, xs) =>\n  $.return(xs.map(($, q) => {\n    const r = $.let(some(run(q)));\n    return q;\n  })));\n`;
  assert.equal(rule(src).length, 0);
});

// ── A9: library-declared East-producing members on project-local objects ─
test("silent on East API reached through a project-local object (A9 — the member declared in a package's .d.ts)", () => {
  // `lib` is a project const, so A5 (import-rooted) cannot apply; the member
  // `value` is declared in @elaraai/east's .d.ts and the call yields an Expr.
  const src = `${PRELUDE}const lib = { e: East };\nexport const f = East.function([], IntegerType, ($) => {\n  return $.const(lib.e.value(1n), IntegerType);\n});\n`;
  assert.equal(rule(src).length, 0);
});

test("still flags reading a JS Map of Exprs with .get(...) (default-lib members are host)", () => {
  const src = inFn(`  const m = new Map<string, Expr<typeof IntegerType>>();\n  const v = m.get("k");\n  return $.const(1n, IntegerType);`);
  assert.equal(rule(src).length, 1);
});

test("silent on members of an object BUILT BY an @elaraai factory when the library is in-program SOURCE (A9 factory arm)", () => {
  // The monorepo self-dogfooding shape: the library (here synthetic, .ts source
  // so the .d.ts arm cannot apply) exports a `Registry.config` factory; the
  // object it builds has Expr-producing members called inside a block.
  const files = {
    "/proj/fake-ui.ts": `export interface KindExpr { readonly __kind: true }
export interface BlockBuilder<T> { let(v: unknown): KindExpr }
export const Registry = {
  config(_kinds: Record<string, unknown>) {
    return { Case: { open: (): KindExpr => ({ __kind: true }) } };
  },
};
export function fn(cb: ($: BlockBuilder<null>) => KindExpr): KindExpr { return cb(null as never); }
`,
    "/proj/kinds.ts": `import { Registry } from "@elaraai/fake-ui";
export const kinds = Registry.config({ open: {} });
`,
    "/proj/main.ts": `import { fn } from "@elaraai/fake-ui";
import { kinds } from "@proj/kinds";
export const f = fn(($) => kinds.Case.open());
`,
  };
  const hits = analyzeProgram(files, "/proj/main.ts", {
    baseUrl: "/proj",
    paths: { "@elaraai/fake-ui": ["./fake-ui.ts"], "@proj/kinds": ["./kinds.ts"] },
  }).filter((d) => d.ruleName === RULE);
  assert.equal(hits.length, 0);
});

// ── A11: library-declared builders of statements, handed the block builder ─
test("silent on a library's builder of statements that is handed the block builder (A11 — an e3 index's read)", () => {
  // The shape of `e3.index(def).read(entries).events({…}).each($, …)`: `read`
  // gives an Expr with the index's readers on it (A9), `events` is a method on
  // that Expr (A2), and `each` — whose result is no Expr, a statement having
  // none — is library API handed `$` (A11).
  const files = {
    "/proj/fake-e3.ts": `export interface KindExpr { readonly __kind: true }
export interface BlockBuilder<T> { let(v: unknown): KindExpr }
export interface Read { each($: BlockBuilder<null>, body: ($: BlockBuilder<null>, row: KindExpr) => void): void }
export interface EntriesExpr extends KindExpr { events(window: object): Read }
export const e3 = {
  index(_def: object) {
    return { read: (_entries: KindExpr): EntriesExpr => ({ __kind: true, events: () => ({ each() {} }) }) };
  },
};
export function fn(cb: ($: BlockBuilder<null>, entries: KindExpr) => KindExpr): KindExpr { return cb(null as never, null as never); }
`,
    "/proj/indexes.ts": `import { e3 } from "@elaraai/fake-e3";
export const byPress = e3.index({});
`,
    "/proj/main.ts": `import { fn } from "@elaraai/fake-e3";
import { byPress } from "@proj/indexes";
export const f = fn(($, entries) => {
  byPress.read(entries).events({ key: "P1" }).each($, ($, row) => { $.let(row); });
  return $.let(1);
});
`,
  };
  const hits = analyzeProgram(files, "/proj/main.ts", {
    baseUrl: "/proj",
    paths: { "@elaraai/fake-e3": ["./fake-e3.ts"], "@proj/indexes": ["./indexes.ts"] },
  }).filter((d) => d.ruleName === RULE);
  assert.equal(hits.length, 0);
});

test("still flags a member that is handed the block builder where its parameter is no block builder, however it is declared", () => {
  // A declaration file of a package that is no East one: `inspect` takes
  // anything, as `console.log` and `util.inspect` do, and `forEach` any
  // collection. Handing either `$` makes neither a builder of East statements.
  const files = {
    "/proj/fake-east.ts": `export interface KindExpr { readonly __kind: true }
export interface BlockBuilder<T> { let(v: unknown): KindExpr }
export function fn(cb: ($: BlockBuilder<null>) => KindExpr): KindExpr { return cb(null as never); }
`,
    "/proj/vendor.d.ts": `export declare const vendor: {
  inspect(...values: unknown[]): string;
  forEach(items: unknown, each: (item: unknown) => void): void;
};
`,
    "/proj/main.ts": `import { fn } from "@elaraai/fake-east";
import { vendor } from "vendor";
export const f = fn(($) => {
  vendor.inspect($);
  vendor.forEach($, () => {});
  return $.let(1);
});
`,
  };
  const hits = analyzeProgram(files, "/proj/main.ts", {
    baseUrl: "/proj",
    paths: { "@elaraai/fake-east": ["./fake-east.ts"], "vendor": ["./vendor.d.ts"] },
  }).filter((d) => d.ruleName === RULE);
  assert.equal(hits.length, 2);
});

test("takes a member that declares a block builder parameter as East's by the package that declares it", () => {
  // The same declaration, in a package that is no East one and in one that is:
  // a declaration file is an East package's where its nearest package.json
  // names it `@elaraai/…`, as this package's own does.
  const declaration = `import type { BlockBuilder } from "@elaraai/fake-east";
export declare const steps: { each($: BlockBuilder<null>, body: ($: BlockBuilder<null>) => void): void };
`;
  const program = (dts: string) => {
    const files = {
      "/proj/fake-east.ts": `export interface KindExpr { readonly __kind: true }
export interface BlockBuilder<T> { let(v: unknown): KindExpr }
export function fn(cb: ($: BlockBuilder<null>) => KindExpr): KindExpr { return cb(null as never); }
`,
      [dts]: declaration,
      "/proj/main.ts": `import { fn } from "@elaraai/fake-east";
import { steps } from "steps";
export const f = fn(($) => {
  steps.each($, ($) => { $.let(2); });
  return $.let(1);
});
`,
    };
    return analyzeProgram(files, "/proj/main.ts", {
      baseUrl: "/proj",
      paths: { "@elaraai/fake-east": ["/proj/fake-east.ts"], "steps": [dts] },
    }).filter((d) => d.ruleName === RULE);
  };
  assert.equal(program("/proj/steps.d.ts").length, 1, "a package that is no East one");
  assert.equal(program(join(process.cwd(), "__east_diagnostics_steps__.d.ts")).length, 0, "an East package");
});

test("still flags a project's own helper that is handed the block builder", () => {
  // Handing `$` to a TS macro authored in project source does not make it East:
  // the macro is still an authoring-time expansion.
  const src = `${PRELUDE}const each = (b: unknown, n: number): number => n;\nexport const f = East.function([], IntegerType, ($) => {\n  const lib = { each };\n  lib.each($, 1);\n  return $.const(1n, IntegerType);\n});\n`;
  assert.equal(rule(src).length, 1);
});

// ── A12: library-declared block-bound IR builders / handles ──────────────
test("silent on an East library's block-bound IR builder and fluent handles (A12 — NetBuilder / TensorRef)", () => {
  const files = {
    "/proj/fake-nn.ts": `export interface KindExpr { readonly __kind: true }
export interface BlockBuilder<T> { let(v: unknown): KindExpr }
export class TensorRef {
  at($: BlockBuilder<null>): TensorRef { return this; }
  linear(_in: bigint, _out: bigint): TensorRef { return this; }
  silu(): TensorRef { return this; }
}
export class NetBuilder {
  constructor($: BlockBuilder<null>) {}
  at($: BlockBuilder<null>): NetBuilder { return this; }
  input(_name: string, _rank: bigint): TensorRef { return new TensorRef(); }
  build(_outs: Record<string, TensorRef>): KindExpr { return { __kind: true }; }
}
export const NeuralNet = {
  builder($: BlockBuilder<null>): NetBuilder { return new NetBuilder($); },
  build($: BlockBuilder<null>, cb: ($: BlockBuilder<null>, g: NetBuilder) => Record<string, TensorRef>): KindExpr {
    const g = new NetBuilder($);
    return g.build(cb($, g));
  },
};
export function fn(cb: ($: BlockBuilder<null>) => KindExpr): KindExpr { return cb(null as never); }
`,
    "/proj/main.ts": `import { fn, NeuralNet } from "@elaraai/fake-nn";
export const f = fn(($) => {
  const g = NeuralNet.builder($);
  const x = g.input("x", 2n);
  const y = x.linear(4n, 2n).silu();
  return g.build({ y });
});
export const f2 = fn(($) => NeuralNet.build($, (_$, g) => ({ y: g.input("x", 2n).silu() })));
`,
  };
  const hits = analyzeProgram(files, "/proj/main.ts", {
    baseUrl: "/proj",
    paths: { "@elaraai/fake-nn": ["./fake-nn.ts"] },
  }).filter((d) => d.ruleName === RULE);
  assert.equal(hits.length, 0);
});

test("still flags a project-local builder class even if it declares at($: BlockBuilder)", () => {
  const files = {
    "/proj/fake-east.ts": `export interface KindExpr { readonly __kind: true }
export interface BlockBuilder<T> { let(v: unknown): KindExpr }
export function fn(cb: ($: BlockBuilder<null>) => KindExpr): KindExpr { return cb(null as never); }
`,
    "/proj/local-builder.ts": `import type { BlockBuilder, KindExpr } from "@elaraai/fake-east";
export class LocalBuilder {
  constructor($: BlockBuilder<null>) {}
  at($: BlockBuilder<null>): LocalBuilder { return this; }
  step(): LocalBuilder { return this; }
  done(): KindExpr { return { __kind: true }; }
}
`,
    "/proj/main.ts": `import { fn } from "@elaraai/fake-east";
import { LocalBuilder } from "./local-builder";
export const f = fn(($) => {
  const b = new LocalBuilder($);
  b.step();
  return b.done();
});
`,
  };
  const hits = analyzeProgram(files, "/proj/main.ts", {
    baseUrl: "/proj",
    paths: { "@elaraai/fake-east": ["./fake-east.ts"] },
  }).filter((d) => d.ruleName === RULE);
  assert.equal(hits.length, 2);
});

// ── A10: literal constant folding ────────────────────────────────────────
test("silent on literal constant folding (['…','…'].join over literals)", () => {
  assert.equal(rule(inFn(`  const patch = ["--- a", "+++ b"].join("\\n");\n  return $.const(1n, IntegerType);`)).length, 0);
});

test("still flags a fold-shaped call referencing a variable", () => {
  assert.equal(rule(inFn(`  const sep = ",";\n  const s = ["a", "b"].join(sep);\n  return $.const(1n, IntegerType);`)).length, 1);
});

// ── JSX scope: composition exempt, nested East callbacks covered ────────
test("flags a host call inside a BlockBuilder callback nested in JSX (the Reactive shape)", () => {
  const src = `${PRELUDE}export const f = East.function([ArrayType(IntegerType)], IntegerType, ($, xs) => {\n  const el = <panel rows={xs.map(($, x) => { const b = BigInt(1); return x; })} />;\n  return $.const(1n, IntegerType);\n});\n`;
  const hits = analyzeTsx(src).filter((d) => d.ruleName === RULE);
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.messageText, /Host call/);
});

test("still silent on host expressions embedded directly in JSX (composition)", () => {
  const src = `${PRELUDE}const W = [1, 2];\nexport const f = East.function([ArrayType(IntegerType)], IntegerType, ($, xs) => {\n  const el = <panel title={\`p\${1}\`} width={W[0]} />;\n  return $.const(1n, IntegerType);\n});\n`;
  assert.equal(analyzeTsx(src).filter((d) => d.ruleName === RULE).length, 0);
});

test("flags host data generation inside a JSX-attribute callback", () => {
  // Inside an East function the DATA must be East all the way down — a host
  // callback computing values in an attribute (`items={Array.from(…, (_, i) =>
  // …)}`) is host-mixing, JSX position notwithstanding. Author the constant at
  // module scope, or generate in East (`East.Array.range(…).map(($, i) => …)`).
  // Expected hits: `String(i)` + `Math.floor(i / 2)` (clause A) and the
  // `` `U-${…}` `` template (clause D).
  const src = `${PRELUDE}export const f = East.function([], IntegerType, ($) => {\n  const el = <grid items={Array.from({ length: 4 }, (_, i) => ({ id: \`U-\${String(i)}\`, x: Math.floor(i / 2) }))} />;\n  return $.const(1n, IntegerType);\n});\n`;
  assert.equal(analyzeTsx(src).filter((d) => d.ruleName === RULE).length, 3);
});

test("silent on JSX-composition helpers declared and called inside a block (clause E + A8)", () => {
  const src = `${PRELUDE}export const f = East.function([ArrayType(IntegerType)], IntegerType, ($, xs) => {\n  const section = (label: string) => <chip title={label} />;\n  const a = section("a");\n  const chips = ["x", "y"].map((d) => <chip title={d} />);\n  const rows = [];\n  rows.push(<chip title="z" />);\n  return $.const(1n, IntegerType);\n});\n`;
  assert.equal(analyzeTsx(src).filter((d) => d.ruleName === RULE).length, 0);
});
