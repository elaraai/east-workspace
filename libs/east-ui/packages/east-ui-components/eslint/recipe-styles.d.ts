/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import type { Rule } from "eslint";
import type ts from "typescript";

/** A place an element is styled where it is written: its span in the file, the property, and which kind it is. */
export interface InlineStyle {
    readonly start: number;
    readonly end: number;
    /** The property a style prop sets; `css` for a `css` object written in place. */
    readonly prop: string;
    readonly kind: "prop" | "css";
}

/**
 * The places in a source file where an element is styled where it is written.
 *
 * @param sourceFile - The file, from a program with its types
 * @param checker - The program's type checker
 * @returns Each place's span in the file, the property it sets and which kind it is, in the file's order
 */
export function inlineStyles(sourceFile: ts.SourceFile, checker: ts.TypeChecker): InlineStyle[];

/**
 * A file's ceiling, where it has one: by its path from the package, wherever lint was started from.
 *
 * @param filename - The file's path, as lint gives it
 * @param ceilings - Each file's ceiling, by its path from the package
 * @returns Its ceiling, or `undefined` where it has none
 */
export function ceilingOf(filename: string, ceilings: Readonly<Record<string, number>>): number | undefined;

/** What a file is told against its ceiling: the message, and what it says. */
export interface CeilingVerdict {
    readonly messageId: "over" | "stale" | "cleared";
    readonly data: Readonly<Record<string, string>>;
}

/**
 * What a file with a ceiling is told: nothing at its ceiling, that something was added over it, and to lower the
 * ceiling under it.
 *
 * @param found - How many styles written on their elements the file holds
 * @param ceiling - Its ceiling
 * @returns The message to report and its data, or `undefined` where it passes
 */
export function ceilingVerdict(found: number, ceiling: number): CeilingVerdict | undefined;

/** The rule `east-ui/recipe-styles`, its messages and its options' schema as it declares them. */
declare const rule: Rule.RuleModule & {
    readonly meta: {
        readonly messages: Readonly<Record<"prop" | "css" | "over" | "stale" | "cleared", string>>;
        readonly schema: readonly [{ readonly properties: { readonly ceilings: { readonly additionalProperties: { readonly minimum: number } } } }];
    };
};
export default rule;
