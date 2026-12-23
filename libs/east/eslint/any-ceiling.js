/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The lint rule `east-any/ceiling`: East's own source holds no more `any`
 * than it did, file by file.
 *
 * East's type machinery was written with `any` throughout, 4,093 of them when
 * the rule was added, and the packages built on East refuse it outright
 * (`@typescript-eslint/no-explicit-any`, docs/conventions/EAST_TS_INTEROP.md
 * §11). Here the count is held instead, so it can only fall. A file listed in
 * `./any-ceilings.js` has a ceiling, the number of `any` it holds: at it the
 * file passes; over it, it fails, since one was added; under it, it fails
 * too, until its ceiling is lowered to match, so the list only shrinks
 * (`./ceilings.js`). A file that is not listed holds none: each `any` in it is
 * refused where it is written, as `no-explicit-any` refuses one.
 *
 * What is counted is what `no-explicit-any` reports: every `any` keyword
 * written in a type.
 */

import { ceilingOf, ceilingVerdict } from "./ceilings.js";

const WHY = "A value typed `any` is one no rule that reads types can see (docs/conventions/EAST_TS_INTEROP.md §11): type it by what it is — an `Expr`, an `EastType`, a type parameter, or `unknown` and the check made of it.";

/** The rule: each `any` reported where it is written, or a file against its ceiling. */
export default {
    meta: {
        type: "problem",
        docs: { description: "Hold each file's count of explicit `any` to its ceiling: a file with no ceiling holds none, and a ceiling only goes down." },
        schema: [{
            type: "object",
            properties: { ceilings: { type: "object", additionalProperties: { type: "integer", minimum: 1 } } },
            additionalProperties: false,
        }],
        messages: {
            any: `\`any\` is refused: this file has no ceiling, so it holds none. ${WHY}`,
            over: `This file holds {{found}} uses of \`any\` and its ceiling is {{ceiling}}: {{added}} added. ${WHY}`,
            stale: "This file holds {{found}} uses of `any`, under its ceiling of {{ceiling}}: lower its ceiling in eslint/any-ceilings.js to {{found}}. A ceiling only goes down.",
            cleared: "This file holds no `any` now: remove its ceiling of {{ceiling}} from eslint/any-ceilings.js.",
        },
    },
    create(context) {
        const ceilings = context.options[0]?.ceilings ?? {};
        const found = [];
        return {
            TSAnyKeyword(node) {
                found.push(node);
            },
            "Program:exit"(node) {
                const ceiling = ceilingOf(context.filename, ceilings);
                if (ceiling === undefined) {
                    for (const any of found) context.report({ node: any, messageId: "any" });
                    return;
                }
                const verdict = ceilingVerdict(found.length, ceiling);
                if (verdict !== undefined) context.report({ node, loc: { line: 1, column: 0 }, ...verdict });
            },
        };
    },
};
