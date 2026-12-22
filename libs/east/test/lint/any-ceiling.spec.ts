/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `east-any/ceiling`, and the ceilings it and east-ui-components' `east-ui/recipe-styles` share.
 *
 * The rule, run by ESLint over a source text as it runs over East's files: a file with no ceiling holds no `any`,
 * each refused where it is written; what is counted is every `any` written in a type, and nothing that only spells
 * the word; a file at its ceiling passes, one over it is told what was added, one under it to lower its ceiling,
 * and one at none to remove it. A ceiling is found by the file's path from its package, wherever lint was started
 * from. And every ceiling East keeps names a file East has.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Linter, type Rule } from "eslint";
import parser from "@typescript-eslint/parser";

interface Verdict { messageId: string; data: Record<string, string> }
interface Ceilings {
    ceilingOf(filename: string, ceilings: Readonly<Record<string, number>>): number | undefined;
    ceilingVerdict(found: number, ceiling: number): Verdict | undefined;
}

// The rule and its ceilings are plain JavaScript beside the lint configuration, which imports them: from this spec
// as built (`dist/test/lint/`), three directories up.
const beside = (file: string) => new URL(`../../../eslint/${file}`, import.meta.url).href;
const { ceilingOf, ceilingVerdict } = await import(beside("ceilings.js")) as Ceilings;
const rule = (await import(beside("any-ceiling.js")) as { default: Rule.RuleModule }).default;
const { ANY_CEILINGS } = await import(beside("any-ceilings.js")) as { ANY_CEILINGS: Readonly<Record<string, number>> };

/** What the rule says of a source text at a path, under some ceilings: each message's line and which it is. */
function said(text: string, file: string, ceilings: Record<string, number> = {}): string[] {
    const messages = new Linter({ configType: "flat" }).verify(text, [{
        files: ["**/*.ts"],
        languageOptions: { parser },
        plugins: { "east-any": { rules: { ceiling: rule } } },
        rules: { "east-any/ceiling": ["error", { ceilings }] },
    }], { filename: file });
    // A text the parser refuses, or a rule that threw, proves nothing of the rule.
    assert.deepEqual(messages.filter((m) => m.ruleId !== "east-any/ceiling").map((m) => m.message), [], text);
    return messages.map((m) => `${m.line} ${m.messageId}`);
}

const THREE = [
    "export const a: any = 1;",
    "export function f(...rest: any[]): Array<any> { return rest; }",
].join("\n");

describe("east-any/ceiling", () => {
    test("a file with no ceiling holds none: each `any` is refused where it is written", () => {
        assert.deepEqual(said(THREE, "src/new.ts"), ["1 any", "2 any", "2 any"]);
        // Another file's ceiling is not this one's.
        assert.deepEqual(said(THREE, "src/new.ts", { "src/old.ts": 3 }), ["1 any", "2 any", "2 any"]);
        assert.deepEqual(said("export const a: unknown = 1;", "src/new.ts"), []);
    });

    test("every `any` written in a type is counted, and nothing that only spells the word", () => {
        const text = [
            "type Alias = any;",
            "export const cast = (x: unknown) => x as any;",
            "export const held: Map<string, any> = new Map();",
            "export function call(fn: (...args: any[]) => any): Alias { return fn(); }",
            "// any, in a comment",
            "export const text = 'any';",
            "export const anyOf = (xs: readonly unknown[]) => xs.length > 0;",
            "export interface Shape { any: number }",
        ].join("\n");
        assert.deepEqual(said(text, "src/new.ts"), ["1 any", "2 any", "3 any", "4 any", "4 any"]);
        // The same file at a ceiling of the five it holds.
        assert.deepEqual(said(text, "src/new.ts", { "src/new.ts": 5 }), []);
    });

    test("a file at its ceiling passes, over it is told what was added, under it to lower it, and at none to remove it", () => {
        assert.deepEqual(said(THREE, "src/old.ts", { "src/old.ts": 3 }), []);
        assert.deepEqual(said(THREE, "src/old.ts", { "src/old.ts": 2 }), ["1 over"]);
        assert.deepEqual(said(THREE, "src/old.ts", { "src/old.ts": 7 }), ["1 stale"]);
        assert.deepEqual(said("export const a = 1;", "src/old.ts", { "src/old.ts": 7 }), ["1 cleared"]);
        // A file with a ceiling is told once, at its head, never at each `any`.
        assert.deepEqual(said(`${THREE}\n${THREE.replaceAll("export ", "")}`, "src/old.ts", { "src/old.ts": 3 }), ["1 over"]);
    });

    test("each verdict names a message the rule holds, and a ceiling of none is refused by its options", () => {
        const messages = rule.meta?.messages ?? {};
        for (const id of ["any", "over", "stale", "cleared"]) assert.equal(typeof messages[id], "string", id);
        assert.throws(() => said(THREE, "src/old.ts", { "src/old.ts": 0 }));
    });
});

describe("a rule's ceilings", () => {
    test("a file's ceiling passes at it, fails over it, and is lowered under it", () => {
        assert.equal(ceilingVerdict(5, 5), undefined);
        assert.deepEqual(ceilingVerdict(7, 5), { messageId: "over", data: { found: "7", ceiling: "5", added: "2" } });
        assert.deepEqual(ceilingVerdict(3, 5), { messageId: "stale", data: { found: "3", ceiling: "5" } });
        assert.deepEqual(ceilingVerdict(0, 5), { messageId: "cleared", data: { found: "0", ceiling: "5" } });
    });

    test("a file's ceiling is found by its path from the package, wherever lint was started from", () => {
        const ceilings = { "src/decision/queue.tsx": 69, "src/ontology/index.tsx": 106 };
        assert.equal(ceilingOf("src/decision/queue.tsx", ceilings), 69);
        assert.equal(ceilingOf(path.join(path.sep, "repo", "libs", "pkg", "src", "decision", "queue.tsx"), ceilings), 69);
        assert.equal(ceilingOf(path.join(path.sep, "repo", "libs", "pkg", "src", "ontology", "index.tsx"), ceilings), 106);
        // A file of another folder with the same name, and one that only ends alike, have none.
        assert.equal(ceilingOf(path.join(path.sep, "repo", "libs", "pkg", "src", "plan", "queue.tsx"), ceilings), undefined);
        assert.equal(ceilingOf(path.join(path.sep, "repo", "libs", "pkg", "notsrc", "decision", "queue.tsx"), ceilings), undefined);
        assert.equal(ceilingOf(path.join(path.sep, "repo", "libs", "pkg", "src", "sheet", "Editor.tsx"), {}), undefined);
    });

    test("every ceiling East keeps is a count of one or more, for a file East has", () => {
        const root = fileURLToPath(new URL("../../../", import.meta.url));
        const gone = Object.keys(ANY_CEILINGS).filter((file) => !existsSync(path.join(root, file)));
        assert.deepEqual(gone, [], "a file that is gone keeps no ceiling: remove its line from eslint/any-ceilings.js");
        const counts = Object.entries(ANY_CEILINGS).filter(([, count]) => !Number.isInteger(count) || count < 1).map(([file]) => file);
        assert.deepEqual(counts, []);
    });
});
