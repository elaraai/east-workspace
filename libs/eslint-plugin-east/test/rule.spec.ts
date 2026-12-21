/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import * as ts from "typescript";
import { ESLint, Linter, type Rule } from "eslint";
import * as tsParser from "@typescript-eslint/parser";
import { eastRules } from "../src/rule.js";

const projDir = join(process.cwd(), "test-fixtures", "proj");
const rule = eastRules as unknown as Rule.RuleModule;
// typescript-eslint types its parser for its own config helper, not eslint's
const parser = tsParser as unknown as Linter.Parser;
const linter = new Linter({ configType: "flat" });

// Build one TS program for both fixtures up front — avoids parser global-cache
// issues where getSourceFile() returns undefined after linting a different file.
const tsconfigPath = join(projDir, "tsconfig.json");
const parsedConfig = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
const { fileNames, options: compilerOptions } = ts.parseJsonConfigFileContent(
  parsedConfig.config,
  ts.sys,
  projDir,
);
const tsProgram = ts.createProgram(fileNames, compilerOptions);

function lint(fixture: string, ruleConfig: unknown = "warn", text?: string) {
  const file = join(projDir, fixture);
  const code = text ?? readFileSync(file, "utf-8");
  return linter.verify(
    code,
    {
      files: ["**/*.ts"],
      languageOptions: { parser, parserOptions: { programs: [tsProgram] } },
      plugins: { east: { rules: { "east-rules": rule } } },
      rules: { "east/east-rules": ruleConfig as never },
    },
    file,
  );
}

test("eslint-plugin-east: flags East idioms in bad.ts", () => {
  const messages = lint("bad.ts");
  const text = messages.map((m) => m.message).join("\n");
  assert.match(text, /no-redundant-east-cast/);
  assert.match(text, /no-unexecuted-east-expression/);
  assert.match(text, /prefer-some-none/);
  // reported as warnings (severity 1)
  assert.ok(messages.every((m) => m.severity === 1));
});

test("eslint-plugin-east: silent on good.ts", () => {
  assert.equal(lint("good.ts").length, 0);
});

test("eslint-plugin-east: `disabled` option suppresses a rule", () => {
  const messages = lint("bad.ts", ["warn", { disabled: ["prefer-some-none"] }]);
  const text = messages.map((m) => m.message).join("\n");
  assert.doesNotMatch(text, /prefer-some-none/);
  assert.match(text, /no-redundant-east-cast/);
});

test("eslint-plugin-east: `only` runs just the named rules", () => {
  const messages = lint("bad.ts", ["warn", { only: ["prefer-some-none"] }]);
  assert.ok(messages.length > 0);
  assert.ok(messages.every((m) => m.message.startsWith("[prefer-some-none]")));
});

/** The fixture project's types with `file` reading as `code` — what eslint's
 * parser holds once a pass of fixes has changed the file. */
function typeErrorsOf(file: string, code: string): string[] {
  const host = ts.createCompilerHost(compilerOptions);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) =>
    name === file ? ts.createSourceFile(name, code, languageVersion, true) : getSourceFile(name, languageVersion, onError, shouldCreate);
  const program = ts.createProgram(fileNames, compilerOptions, host);
  const sourceFile = program.getSourceFile(file);
  assert.ok(sourceFile !== undefined);
  return [...program.getSyntacticDiagnostics(sourceFile), ...program.getSemanticDiagnostics(sourceFile)]
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
}

test("eslint-plugin-east: a fix the rule set marks automatic is an eslint fix, and one that needs an import another adds waits for the next pass", () => {
  const code = readFileSync(join(projDir, "fixable.ts"), "utf-8");
  const messages = lint("fixable.ts", ["warn", { only: ["prefer-some-none"] }]);
  // a, b and the two in c, which their types say are Options; then d's outer
  // and inner, which no type says anything of
  assert.equal(messages.length, 6);
  const typed = messages.slice(0, 4);
  assert.ok(typed.every((m) => m.suggestions === undefined));
  // `a` is the first to need `some` and `b` the first to need `none`: each
  // adds its name to the import, and is a fix of this pass
  const [a, b] = typed.slice(0, 2).map((m) => ({ text: code.slice(m.fix!.range[0], m.fix!.range[1]), to: m.fix!.text }));
  assert.ok(a!.text.startsWith(`, type ValueTypeOf } from "@elaraai/east";`));
  assert.ok(a!.to.startsWith(`, some, type ValueTypeOf } from "@elaraai/east";`));
  assert.ok(a!.to.endsWith(`export const a: Maybe = some(`));
  assert.ok(b!.to.startsWith(`, none, type ValueTypeOf } from "@elaraai/east";`));
  assert.ok(b!.to.endsWith(`export const b: Maybe = none`));
  // The two in `c` need the same imports. Made now without them, they would
  // leave a name nothing imports should the pass that adds it not come: they
  // are findings of this pass, and fixes of the next
  assert.deepEqual(typed.slice(2).map((m) => m.fix), [undefined, undefined]);
  // Untyped, the same edit is a suggestion: `--fix` leaves the call as written
  const untyped = messages.slice(4);
  assert.ok(untyped.every((m) => m.fix === undefined));
  assert.deepEqual(untyped.map((m) => m.suggestions?.map((s) => s.desc)), [["Use some(value)"], ["Use some(value)"]]);
});

/** eslint, fixing, over the fixture project, with the East rule alone. */
function fixer(parserOptions: Linter.ParserOptions): ESLint {
  return new ESLint({
    cwd: projDir,
    fix: true,
    overrideConfigFile: true,
    overrideConfig: [{
      files: ["**/*.ts"],
      languageOptions: { parser, parserOptions: { project: "./tsconfig.json", tsconfigRootDir: projDir, ...parserOptions } },
      plugins: { east: { rules: { "east-rules": rule } } },
      rules: { "east/east-rules": ["warn", { only: ["prefer-some-none"] }] },
    }],
  });
}

test("eslint-plugin-east: eslint's own fixer makes every automatic fix, over its passes, and the file type-checks", async () => {
  // As `eslint --fix` on the command line runs: never a single run, whatever
  // the environment says (CI=true makes eslint's API one), so every pass has
  // the project's types
  const eslint = fixer({ disallowAutomaticSingleRunInference: true });
  // `lintFiles` hands the fixed text back; nothing is written unless asked
  const [result] = await eslint.lintFiles(["fixable.ts"]);
  assert.ok(result !== undefined);
  // Left: the two calls of `d`, which no type says are Options
  assert.deepEqual(result.messages.map((m) => m.line), [9, 9]);
  assert.equal(result.output, [
    `import { IntegerType, OptionType, variant, none, some, type ValueTypeOf } from "@elaraai/east";`,
    ``,
    `const MaybeInt = OptionType(IntegerType);`,
    `type Maybe = ValueTypeOf<typeof MaybeInt>;`,
    ``,
    `export const a: Maybe = some(1n);`,
    `export const b: Maybe = none;`,
    `export const c: Maybe[] = [some(2n), none];`,
    `export const d = variant("some", variant("some", 3n));`,
    `export const kept = variant("other", 4n);`,
    ``,
  ].join("\n"));
  assert.deepEqual(typeErrorsOf(join(projDir, "fixable.ts"), result.output), []);
});

test("eslint-plugin-east: in a single run only the first pass has types: its fixes type-check as they stand, and the rule says nothing after", async () => {
  // typescript-eslint's single run (`eslint --fix-dry-run`; eslint's API where
  // CI=true, as this suite runs in CI): the project's program for a file's
  // first parse, and for each after it the changed text alone, where an import
  // names no module of East's
  const before = process.env["TSESTREE_SINGLE_RUN"];
  process.env["TSESTREE_SINGLE_RUN"] = "true";
  try {
    const [result] = await fixer({}).lintFiles(["fixable.ts"]);
    assert.ok(result !== undefined);
    // The first pass makes `a`'s fix, which adds `some` to the import. `b`'s
    // reaches back to the same import, so eslint leaves it for a pass with
    // types, which does not come; and the two in `c` waited for the names
    // `a` and `b` add. Nothing is left calling a name the file does not import.
    assert.equal(result.output, [
      `import { IntegerType, OptionType, variant, some, type ValueTypeOf } from "@elaraai/east";`,
      ``,
      `const MaybeInt = OptionType(IntegerType);`,
      `type Maybe = ValueTypeOf<typeof MaybeInt>;`,
      ``,
      `export const a: Maybe = some(1n);`,
      `export const b: Maybe = variant("none", null);`,
      `export const c: Maybe[] = [variant("some", 2n), variant("none", null)];`,
      `export const d = variant("some", variant("some", 3n));`,
      `export const kept = variant("other", 4n);`,
      ``,
    ].join("\n"));
    assert.deepEqual(typeErrorsOf(join(projDir, "fixable.ts"), result.output), []);
    // What eslint reports is its last pass's, which had no types: the next
    // lint, over the project, reports the five calls left
    assert.deepEqual(result.messages, []);
  } finally {
    if (before === undefined) delete process.env["TSESTREE_SINGLE_RUN"];
    else process.env["TSESTREE_SINGLE_RUN"] = before;
  }
});

test("eslint-plugin-east: passes no edit on where the program read another text than the one eslint lints", () => {
  // The program read the fixture from disk; eslint is handed it with a line
  // more. An edit is placed in the text the rules read, so none is passed on.
  const code = readFileSync(join(projDir, "fixable.ts"), "utf-8");
  const messages = lint("fixable.ts", ["warn", { only: ["prefer-some-none"] }], `\n${code}`);
  assert.equal(messages.length, 6);
  assert.ok(messages.every((m) => m.fix === undefined && m.suggestions === undefined));
});

test("eslint-plugin-east: a fix that changes what the code says is a suggestion, never made unasked", () => {
  const code = readFileSync(join(projDir, "bad.ts"), "utf-8");
  const [cast] = lint("bad.ts", ["warn", { only: ["no-redundant-east-cast"] }]);
  assert.ok(cast !== undefined);
  assert.equal(cast.fix, undefined);
  assert.equal(cast.suggestions?.length, 1);
  const suggestion = cast.suggestions[0]!;
  assert.equal(suggestion.desc, "Remove redundant cast");
  assert.equal(code.slice(suggestion.fix.range[0], suggestion.fix.range[1]), "[] as number[]");
  assert.equal(suggestion.fix.text, "[]");
});
