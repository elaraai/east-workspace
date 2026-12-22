/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `east-ui/recipe-styles`: each case of the fixture, and what the rule says
 * of it — a Chakra style prop on an element refused, on a Chakra tag, through
 * a wrapper that passes it on, through a spread of this code's own, and as a
 * condition; a `css` object written in place refused, alone, in an array and
 * as an arm of a choice; a recipe's styles, an empty `css`, a recipe's
 * variant props and its palette, a component's own prop of a style's name, an
 * inline `style`, an element's own attributes and a page's own tag left
 * alone. And the rule holds a message for each thing a file's ceiling says
 * of it. How a ceiling is found and judged is East's
 * (`libs/east/eslint/ceilings.js`), and is tested there
 * (`libs/east/test/lint/any-ceiling.spec.ts`).
 *
 * Without types, as the agent plugin lints a file the moment it is written,
 * the rule finds what the file itself shows: all of those but what a wrapper
 * or a spread carries, and none that is not one.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Linter } from "eslint";
import tsparser from "@typescript-eslint/parser";
import ts from "typescript";
import rule, { inlineStyles, inlineStylesShown, type InlineStyle } from "../../eslint/recipe-styles.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixtures", "styles.tsx");

/** Each place, as `<line> <kind> <property>`. */
const told = (source: ts.SourceFile, places: readonly InlineStyle[]): string[] =>
    places.map((place) => `${source.getLineAndCharacterOfPosition(place.start).line + 1} ${place.kind} ${place.prop}`);

/** The line a case is on. */
const lineIn = (source: ts.SourceFile) => (text: string): number => source.text.split("\n").findIndex((l) => l.includes(text)) + 1;

test("east-ui/recipe-styles refuses a style written on an element, and nothing else", () => {
    const config = ts.getParsedCommandLineOfConfigFile(path.join(here, "..", "..", "tsconfig.typecheck.json"), {}, {
        ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n")); },
    })!;
    const program = ts.createProgram({ rootNames: [fixture], options: { ...config.options, noEmit: true } });
    const source = program.getSourceFile(fixture)!;
    const said = told(source, inlineStyles(source, program.getTypeChecker()));
    const line = lineIn(source);
    const carried = [
        `${line('<Card marginTop="2" />')} prop marginTop`,
        `${line("<Box {...pad} />")} prop padding`,
    ];
    assert.deepEqual(said, [
        `${line('<Box gap="2" />')} prop gap`,
        `${line('<Box fontSize="12px" color="fg.muted" />')} prop fontSize`,
        `${line('<Box fontSize="12px" color="fg.muted" />')} prop color`,
        `${line('<Box _hover={{ color: "fg" }} />')} prop _hover`,
        `${line('<HStack alignItems="center" />')} prop alignItems`,
        `${line('<chakra.button type="button" padding="0" />')} prop padding`,
        ...carried,
        `${line('<Box css={{ display: "flex" }} />')} css css`,
        `${line('<Box css={[styles.row, { color: "fg" }]} />')} css css`,
        `${line("<Box css={on ? styles.row : { opacity: 0.5 }} />")} css css`,
    ]);

    // The file alone, with no program behind it.
    const alone = ts.createSourceFile(fixture, source.text, ts.ScriptTarget.Latest, true);
    assert.deepEqual(told(alone, inlineStylesShown(alone)), said.filter((place) => !carried.includes(place)));
});

/** What the rule says of a file eslint parses with no program. */
function linted(code: string, filename: string, ceilings: Record<string, number> = {}): string[] {
    return new Linter().verify(code, [{
        files: ["**/*.tsx"],
        languageOptions: { parser: tsparser, parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { "east-ui": { rules: { "recipe-styles": rule } } },
        rules: { "east-ui/recipe-styles": ["error", { ceilings }] },
    }], { filename }).map((m) => `${m.line} ${m.messageId}`);
}

test("with no program the rule says what the file shows, and of a ceiling only that it is passed", () => {
    const code = 'import { Box, Portal as Out, Stack } from "@chakra-ui/react";\nimport { Row } from "./row.js";\n'
        + 'export const a = <Box gap="2" />;\nexport const b = <Stack direction="row" gap="2" />;\nexport const c = <Out container={x}><Row gap="2" /></Out>;\n';
    // A Stack's direction and a Portal's container are their own, and what `Row` takes is its types' to say.
    assert.deepEqual(linted(code, "src/a.tsx"), ["3 prop", "4 prop"]);
    // It holds three with types, so at that ceiling the two seen here are no word on it; over a lower one, they are.
    assert.deepEqual(linted(code, "src/a.tsx", { "src/a.tsx": 3 }), []);
    assert.deepEqual(linted(code, "src/a.tsx", { "src/a.tsx": 1 }), ["1 over"]);
});

test("the rule holds a message for each thing a ceiling says of a file, and refuses a ceiling of none", () => {
    // What a place is told, and what a file is told against its ceiling: over it, under it, and at none.
    for (const id of ["prop", "css", "over", "stale", "cleared"]) assert.equal(typeof rule.meta.messages[id as keyof typeof rule.meta.messages], "string");
    // A ceiling of none is refused by the rule's options: the file's line is removed.
    assert.equal(rule.meta.schema[0]!.properties.ceilings.additionalProperties.minimum, 1);
});
