/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import * as ts from "typescript";
import { ESLintUtils, type TSESLint } from "@typescript-eslint/utils";
import { runEastRules, type EastRulesOptions, type EastTextChange } from "@elaraai/east-diagnostics";

export type Options = [EastRulesOptions];
export type MessageIds = "east" | "eastFix";

/** What the rule's docs say beyond a description: that it reads types, in typescript-eslint's own key for it, so a run without a program knows to leave it out. */
interface RuleDocs {
  requiresTypeChecking: boolean;
}

const createRule = ESLintUtils.RuleCreator<RuleDocs>(
  (name) => `https://github.com/elaraai/east/tree/main/libs/eslint-plugin-east#${name}`,
);

/** Does `program` hold its one file alone: a single root, and no import
 * followed to another (`noResolve`)? typescript-eslint builds such a program
 * for a file it has parsed before in a single run (`eslint --fix-dry-run`;
 * eslint's API where `CI=true`; its `TSESTREE_SINGLE_RUN`), which is every fix
 * pass after the first: the changed text, with no project behind it. There an
 * import names no module of East's, and TypeScript throws when asked what one
 * binds. */
function alone(program: ts.Program): boolean {
  return program.getCompilerOptions().noResolve === true && program.getRootFileNames().length === 1;
}

/** A diagnostic's edits, as eslint makes them. */
function editing(changes: readonly EastTextChange[]): TSESLint.ReportFixFunction {
  return (fixer) => changes.map((c) => fixer.replaceTextRange([c.start, c.start + c.length], c.newText));
}

// One rule that runs the whole east-diagnostics set against the file's TS
// program (obtained via typescript-eslint parser services) and reports each
// diagnostic. Requires type-aware linting (parserOptions.project / projectService).
//
// A diagnostic's fix goes with it. One the rule set marks `automatic` (it
// builds the same value at the same type) is an eslint fix, which `--fix`
// makes; any other is a suggestion, for a person to take in the editor.
//
// Every rule reads the types a file imports, so a program that holds the file
// alone is passed over (`alone`, below).
export const eastRules = createRule<Options, MessageIds>({
  name: "east-rules",
  meta: {
    type: "problem",
    fixable: "code",
    hasSuggestions: true,
    docs: {
      description:
        "East-specific idiom diagnostics: prefer some()/none, no redundant casts, no unexecuted East expressions, etc.",
      requiresTypeChecking: true,
    },
    messages: { east: "{{message}}", eastFix: "{{description}}" },
    schema: [
      {
        type: "object",
        properties: {
          disabled: { type: "array", items: { type: "string" } },
          only: { type: "array", items: { type: "string" } },
          preferExplicitEastType: {
            type: "object",
            properties: { mode: { type: "string", enum: ["under-determined", "all-raw-values"] } },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
    ],
  },
  defaultOptions: [{}],
  create(context, [options]) {
    return {
      "Program:exit"() {
        const services = ESLintUtils.getParserServices(context);
        const program = services.program;
        const sourceFile = program.getSourceFile(context.filename);
        if (sourceFile === undefined) return;
        if (alone(program)) return;

        const diagnostics = runEastRules(ts, program, sourceFile, program.getTypeChecker(), options);
        // An edit is placed in the text the rules read: where eslint holds
        // another (a program built before the file changed), none is passed on
        const editable = sourceFile.text === context.sourceCode.text;
        // eslint makes the fixes of a pass it can make together, and each must
        // leave code that stands by itself: a later pass may not come, or may
        // have no types to finish with. Two fixes may hold the same edit (the
        // import each of two calls needs). The first to hold it is made in this
        // pass; the others wait for the next, where the import is there and
        // their fix no longer holds it.
        const held = new Set<string>();
        const first = (changes: readonly EastTextChange[]): boolean => {
          const keys = changes.map((c) => `${c.start}:${c.length}:${c.newText}`);
          const shared = keys.some((key) => held.has(key));
          for (const key of keys) held.add(key);
          return !shared;
        };
        for (const d of diagnostics) {
          const start = sourceFile.getLineAndCharacterOfPosition(d.start);
          const end = sourceFile.getLineAndCharacterOfPosition(d.start + d.length);
          const fix = editable ? d.fix : undefined;
          const edits = fix?.automatic === true && first(fix.changes) ? fix.changes : [];
          context.report({
            loc: {
              start: { line: start.line + 1, column: start.character },
              end: { line: end.line + 1, column: end.character },
            },
            messageId: "east",
            data: { message: `[${d.ruleName}] ${d.messageText}` },
            ...(edits.length > 0 ? { fix: editing(edits) } : {}),
            ...(fix !== undefined && fix.automatic !== true
              ? { suggest: [{ messageId: "eastFix" as const, data: { description: fix.description }, fix: editing(fix.changes) }] }
              : {}),
          });
        }
      },
    };
  },
});