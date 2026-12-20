/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the lint rules over Chakra's style props share (`inline-places.js`,
 * `recipe-styles.js`): which property is one of Chakra's style props, which
 * declaration is this code's own, and which element is the page's own tag.
 * Each reads a program with its types, as typed linting builds one.
 */

import ts from "typescript";

/**
 * Whether a property is one Chakra's styled system declares: one of its CSS properties, or a condition holding some
 * (`_hover`).
 *
 * @param symbol - The property, as the element's props type holds it
 * @returns Whether Chakra's styled system declares it
 */
export function chakraStyle(symbol) {
    return (symbol?.declarations ?? []).some((d) => /styled-system[\\/]generated[\\/](system|conditions)\.gen\.d\.ts$/.test(d.getSourceFile().fileName));
}

/**
 * Whether a declaration is in the code being linted, not a library's.
 *
 * @param node - The declaration
 * @returns Whether its file is outside `node_modules`
 */
export function ours(node) {
    return !/[\\/]node_modules[\\/]/.test(node.getSourceFile().fileName);
}

/**
 * Whether a JSX element's attributes are those of the page's own tag (`div`, `svg`), which takes no Chakra prop.
 *
 * @param attributes - The element's attributes
 * @returns Whether its tag is a lower-case name
 */
export function intrinsic(attributes) {
    const tag = attributes.parent.tagName;
    return ts.isIdentifier(tag) && /^[a-z]/.test(tag.text);
}
