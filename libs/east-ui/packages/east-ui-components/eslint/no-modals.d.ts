/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** One entry of ESLint's `no-restricted-syntax`: an AST selector and what to say of a match. */
export interface RestrictedSyntax {
    readonly selector: string;
    readonly message: string;
}

/** One `patterns` entry of ESLint's `no-restricted-imports`: the modules refused, and what to say. */
export interface RestrictedModules {
    readonly group: readonly string[];
    readonly message: string;
}

/** What to draw in a dialog's place, said with every refusal. */
export const INSTEAD_OF_A_MODAL: string;

/** `no-restricted-syntax` entries: a dialog or a modal by name, by element and by what makes an overlay modal. */
export const NO_MODAL_SYNTAX: readonly RestrictedSyntax[];

/** `no-restricted-imports` `patterns` entries: the packages whose one job is to draw a dialog, a modal or a command palette. */
export const NO_MODAL_MODULES: readonly RestrictedModules[];
