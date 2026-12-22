/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the lint rules over Chakra's style props share (`inline-places.js`,
 * `recipe-styles.js`): which property is one of Chakra's style props, which
 * declaration is this code's own, and which element is the page's own tag.
 * Each reads a program with its types, as typed linting builds one, but for
 * `chakraStyleNames`, `chakraTags` and `chakraOwnProp`, which serve a file
 * that has none.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";

/** Chakra's package. */
const CHAKRA = "@chakra-ui/react";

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
 * The names of a style that a component of Chakra's takes as a prop of its own, where it styles nothing: a Stack's
 * `direction` picks how it lays out, a Portal's `container` where it draws. By what the component's name begins with,
 * since each part of one is exported flat too (`DatePickerTable`). Read off Chakra's types, whose components declare
 * no other but as the page's own attributes (`width`, `height`, `color`), which a Chakra element draws as styles.
 */
const OWN_PROPS = [
    [/^(?:Flex|[HV]?Stack|ColorPicker)/, ["direction"]],
    [/^(?:Carousel|Pagination)/, ["page"]],
    [/^Carousel/, ["padding"]],
    [/^Portal/, ["container"]],
    [/^Theme/, ["appearance"]],
    [/^DatePicker/, ["columns", "offset"]],
    [/^Float/, ["offset"]],
    [/^PinInput/, ["mask"]],
    [/^CodeBlock/, ["maxLines"]],
    [/^Status/, ["ring"]],
    [/^Dialog/, ["scrollBehavior"]],
];

/**
 * Whether a prop is one a component of Chakra's takes as its own, whatever its name is as a style.
 *
 * @param tag - The component's name, or that of the group it is in (`Dialog` for `Dialog.Root`)
 * @param name - The prop
 * @returns Whether it styles nothing there
 */
export function chakraOwnProp(tag, name) {
    return OWN_PROPS.some(([component, props]) => component.test(tag) && props.includes(name));
}

/** The names, once read. */
let names;

/**
 * The names of Chakra's style props and conditions, read off the declarations `chakraStyle` looks a property up in:
 * what a lint with no program has to go by.
 *
 * @returns Each name
 */
export function chakraStyleNames() {
    if (names !== undefined) return names;
    const generated = path.join(path.dirname(createRequire(import.meta.url).resolve(`${CHAKRA}/package.json`)), "dist", "types", "styled-system", "generated");
    names = new Set(["system.gen.d.ts", "conditions.gen.d.ts"]
        .flatMap((file) => [...readFileSync(path.join(generated, file), "utf8").matchAll(/^ {2}(\w+)\??:/gm)].map((found) => found[1])));
    return names;
}

/**
 * The names a file imports from Chakra, whose elements are Chakra's own: `Box`, and `Dialog` for `<Dialog.Root>`.
 *
 * @param sourceFile - The file
 * @returns Chakra's name for each, by the name the file gives it (`import { Carousel as Slides }`)
 */
export function chakraTags(sourceFile) {
    const tags = new Map();
    for (const statement of sourceFile.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== CHAKRA) continue;
        const bindings = statement.importClause?.namedBindings;
        if (bindings !== undefined && ts.isNamedImports(bindings)) for (const element of bindings.elements) tags.set(element.name.text, (element.propertyName ?? element.name).text);
    }
    return tags;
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
