/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import * as ts from "typescript";
import { ESLintUtils, type TSESLint } from "@typescript-eslint/utils";
import { runEastRules, type EastRulesOptions, type EastTextChange } from "@elaraai/east-diagnostics";

export type Options = [EastRulesOptions];
export type MessageIds = "east" | "eastFix";

const createRule = ESLintUtils.RuleCreator(
  (name) => `https://github.com/elaraai/east/tree/main/libs/eslint-plugin-east#${name}`,
);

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
export const eastRules = createRule<Options, MessageIds>({
  name: "east-rules",
  meta: {
    type: "problem",
    fixable: "code",
    hasSuggestions: true,
    docs: {
      description:
        "East-specific idiom diagnostics: prefer some()/none, no redundant casts, no unexecuted East expressions, etc.",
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

        const diagnostics = runEastRules(ts, program, sourceFile, program.getTypeChecker(), options);
        // An edit is placed in the text the rules read: where eslint holds
        // another (a program built before the file changed), none is passed on
        const editable = sourceFile.text === context.sourceCode.text;
        // eslint makes a file's fixes together, and refuses one that reaches
        // into another. Two fixes may hold the same edit (the import each of two
        // calls needs), and a fix reaches from its first edit to its last, so
        // the first fix to hold an edit carries it and the rest leave it out.
        // Should eslint not make that one in this pass, its next pass finds the
        // diagnostic still there, the first again, carrying the edit.
        const carried = new Set<string>();
        const unshared = (changes: readonly EastTextChange[]): EastTextChange[] =>
          changes.filter((c) => {
            const key = `${c.start}:${c.length}:${c.newText}`;
            if (carried.has(key)) return false;
            carried.add(key);
            return true;
          });
        for (const d of diagnostics) {
          const start = sourceFile.getLineAndCharacterOfPosition(d.start);
          const end = sourceFile.getLineAndCharacterOfPosition(d.start + d.length);
          const fix = editable ? d.fix : undefined;
          const edits = fix?.automatic === true ? unshared(fix.changes) : [];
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