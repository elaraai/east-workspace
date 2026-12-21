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
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import rule, { inlineStyles } from "../../eslint/recipe-styles.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixtures", "styles.tsx");

test("east-ui/recipe-styles refuses a style written on an element, and nothing else", () => {
    const config = ts.getParsedCommandLineOfConfigFile(path.join(here, "..", "..", "tsconfig.typecheck.json"), {}, {
        ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n")); },
    })!;
    const program = ts.createProgram({ rootNames: [fixture], options: { ...config.options, noEmit: true } });
    const source = program.getSourceFile(fixture)!;
    const said = inlineStyles(source, program.getTypeChecker())
        .map((place) => `${source.getLineAndCharacterOfPosition(place.start).line + 1} ${place.kind} ${place.prop}`);
    const line = (text: string) => source.text.split("\n").findIndex((l) => l.includes(text)) + 1;
    assert.deepEqual(said, [
        `${line('<Box gap="2" />')} prop gap`,
        `${line('<Box fontSize="12px" color="fg.muted" />')} prop fontSize`,
        `${line('<Box fontSize="12px" color="fg.muted" />')} prop color`,
        `${line('<Box _hover={{ color: "fg" }} />')} prop _hover`,
        `${line('<HStack alignItems="center" />')} prop alignItems`,
        `${line('<chakra.button type="button" padding="0" />')} prop padding`,
        `${line('<Card marginTop="2" />')} prop marginTop`,
        `${line("<Box {...pad} />")} prop padding`,
        `${line('<Box css={{ display: "flex" }} />')} css css`,
        `${line('<Box css={[styles.row, { color: "fg" }]} />')} css css`,
        `${line("<Box css={on ? styles.row : { opacity: 0.5 }} />")} css css`,
    ]);
});

test("the rule holds a message for each thing a ceiling says of a file, and refuses a ceiling of none", () => {
    // What a place is told, and what a file is told against its ceiling: over it, under it, and at none.
    for (const id of ["prop", "css", "over", "stale", "cleared"]) assert.equal(typeof rule.meta.messages[id as keyof typeof rule.meta.messages], "string");
    // A ceiling of none is refused by the rule's options: the file's line is removed.
    assert.equal(rule.meta.schema[0]!.properties.ceilings.additionalProperties.minimum, 1);
});
