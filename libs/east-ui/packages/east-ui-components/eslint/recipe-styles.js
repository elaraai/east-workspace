/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The lint rule `east-ui/recipe-styles`: what a component draws is styled by
 * its slot recipe, never where the element is written.
 *
 * A slot recipe names the theme's tokens, the token guard holds those to the
 * design system, and one recipe is read by every place that draws the part. A
 * style written on the element is checked by none of that: it is how a part
 * drifts off the design system one `gap` and one `fontSize` at a time, and
 * how the same box comes to be drawn two ways.
 *
 * What is refused: a Chakra style prop on an element (`gap`, `color`,
 * `fontSize`, a condition such as `_hover`), one this code's own spread
 * carries onto it, and a `css` object written in place — alone, in an array
 * beside a recipe's styles, or as an arm of a choice. What is left alone:
 * `css` given a recipe's styles (`css={styles.row}`); a recipe's variant
 * props (`size`, `variant`) and `colorPalette`, which picks one of the
 * theme's palettes for a recipe; a prop a component of this code declares
 * itself, whatever its name; `style`, where a place worked out as the
 * component renders goes, which `east-ui/inline-places` holds; and the page's
 * own tags, which take no Chakra prop.
 *
 * A file written before the rule may be given a ceiling: the number of such
 * styles it holds (`ceilings`, by its path from the package). At its ceiling
 * it passes. Over it, it fails, since something was added. Under it, it fails
 * too, until the ceiling is lowered to what it holds now: a ceiling only goes
 * down, and one at none is removed. The ceilings are East's
 * (`libs/east/eslint/ceilings.js`), which its own `east-any/ceiling` keeps too.
 *
 * A style is told from a component's own prop by its type, so `make lint` is
 * the rule's word. Where a file is linted with no program, as the agent plugin
 * lints one the moment it is written, the rule goes by what the file itself
 * shows (`inlineStylesShown`): less than all of it, and nothing that is not so.
 */

import ts from "typescript";
import { ceilingOf, ceilingVerdict } from "../../../../east/eslint/ceilings.js";
import { chakraOwnProp, chakraStyle, chakraStyleNames, chakraTags, intrinsic, ours } from "./chakra-props.js";

/** The prop that picks one of the theme's palettes for a recipe: a choice of tokens, as a variant is. */
const PALETTE = "colorPalette";

/**
 * Whether a prop of an element styles it where it is written: one Chakra's styled system declares, which no component
 * of this code declares as its own.
 *
 * @param symbol - The prop, as the element's props type holds it
 * @returns Whether it is a style of the element's own
 */
function styles(symbol) {
    return chakraStyle(symbol) && !(symbol.declarations ?? []).some(ours);
}

/**
 * The `css` objects written in place in what a `css` prop is given: the value itself, a member of an array, an arm of
 * a choice.
 *
 * @param expression - What `css` is given
 * @param found - The objects found so far
 * @returns The objects written in place, in the order they are written
 */
function written(expression, found = []) {
    let e = expression;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isObjectLiteralExpression(e)) {
        if (e.properties.length > 0) found.push(e);
    } else if (ts.isArrayLiteralExpression(e)) {
        for (const element of e.elements) written(ts.isSpreadElement(element) ? element.expression : element, found);
    } else if (ts.isConditionalExpression(e)) {
        written(e.whenTrue, found);
        written(e.whenFalse, found);
    } else if (ts.isBinaryExpression(e)) {
        const op = e.operatorToken.kind;
        if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.QuestionQuestionToken) {
            written(e.left, found);
            written(e.right, found);
        }
    }
    return found;
}

/**
 * The places in a source file where an element is styled where it is written.
 *
 * @param sourceFile - The file, from a program with its types
 * @param checker - The program's type checker
 * @returns Each place's span in the file, the property it sets (`css` for an object written in place) and which of
 * the two it is, in the file's order
 */
export function inlineStyles(sourceFile, checker) {
    return places(sourceFile, (attributes, name) => styles(checker.getContextualType(attributes)?.getProperty(name)), (spread) => {
        // Each property of this code's own that lands on one of Chakra's. A wrapper's `...props` passes its caller's
        // through, and those are refused where the caller writes them.
        const target = checker.getContextualType(spread.parent);
        return checker.getTypeAtLocation(spread.expression).getProperties()
            .filter((property) => property.name !== "css" && property.name !== "style" && property.name !== PALETTE && styles(target?.getProperty(property.name))
                && (property.declarations ?? []).some((d) => ours(d) && (ts.isPropertyAssignment(d) || ts.isShorthandPropertyAssignment(d))))
            .map((property) => property.name);
    });
}

/**
 * The places a source file shows an element styled where it is written, with no types to go by: a style prop's name on
 * an element the file imports from Chakra, and a `css` object written in place. What a wrapper of this code's passes on
 * and what a spread carries take their types to tell, and are left to `inlineStyles`, which finds these too.
 *
 * @param sourceFile - The file, parsed with its parents set
 * @returns Each place, as `inlineStyles` gives it
 */
export function inlineStylesShown(sourceFile) {
    const tags = chakraTags(sourceFile);
    return places(sourceFile, (attributes, name) => {
        let tag = attributes.parent.tagName;
        while (ts.isPropertyAccessExpression(tag)) tag = tag.expression;
        const component = ts.isIdentifier(tag) ? tags.get(tag.text) : undefined;
        return component !== undefined && chakraStyleNames().has(name) && !chakraOwnProp(component, name);
    }, () => []);
}

/**
 * The places an element is styled where it is written, by what tells a style prop.
 *
 * @param sourceFile - The file
 * @param isStyle - Whether a prop named on an element, given its attributes, is a style of the element's own
 * @param spreadStyles - The styles a spread carries onto its element, by name
 * @returns Each place, in the file's order
 */
function places(sourceFile, isStyle, spreadStyles) {
    const hits = [];
    const hit = (node, prop, kind) => hits.push({ start: node.getStart(sourceFile), end: node.getEnd(), prop, kind });
    const visit = (node) => {
        if (ts.isJsxAttribute(node) && !intrinsic(node.parent)) {
            const name = node.name.getText(sourceFile);
            if (name === "css") {
                const value = node.initializer !== undefined && ts.isJsxExpression(node.initializer) ? node.initializer.expression : undefined;
                if (value !== undefined) for (const object of written(value)) hit(object, "css", "css");
            } else if (name !== "style" && name !== PALETTE && isStyle(node.parent, name)) {
                hit(node, name, "prop");
            }
        }
        if (ts.isJsxSpreadAttribute(node) && !intrinsic(node.parent)) for (const name of spreadStyles(node)) hit(node, name, "prop");
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return hits;
}

const WHERE = "Move it into the component's slot recipe (east-ui-components' src/theme/slot-recipes/) and read it with useSlotStyles, as `css={styles.slot}`; a place worked out as the component renders goes through `style`. See docs/conventions/EAST_UI_DESIGN_GATE.md.";

/** The rule, over the program typed linting builds, or the file alone where there is none: each place reported where it is written, or a file against its ceiling. */
export default {
    meta: {
        type: "problem",
        docs: { description: "Style what a component draws in its slot recipe, never by a Chakra style prop or a `css` object where the element is written." },
        schema: [{
            type: "object",
            properties: { ceilings: { type: "object", additionalProperties: { type: "integer", minimum: 1 } } },
            additionalProperties: false,
        }],
        messages: {
            prop: `\`{{prop}}\` is a Chakra style prop: a component's styles come from its slot recipe, where they name the theme's tokens. ${WHERE}`,
            css: `A \`css\` object written in place is a style of the element's own: a component's styles come from its slot recipe, where they name the theme's tokens. ${WHERE}`,
            over: `This file holds {{found}} styles written on their elements and its ceiling is {{ceiling}}: {{added}} added. ${WHERE}`,
            stale: "This file holds {{found}} styles written on their elements, under its ceiling of {{ceiling}}: lower its ceiling in eslint.config.js to {{found}}. A ceiling only goes down.",
            cleared: "This file holds no style written on an element now: remove its ceiling of {{ceiling}} from eslint.config.js.",
        },
    },
    create(context) {
        const program = context.sourceCode.parserServices?.program ?? undefined;
        const ceilings = context.options[0]?.ceilings ?? {};
        return {
            Program(node) {
                const sourceFile = program !== undefined ? program.getSourceFile(context.filename)
                    : ts.createSourceFile(context.filename, context.sourceCode.text, ts.ScriptTarget.Latest, true);
                if (sourceFile === undefined) return;
                const found = program !== undefined ? inlineStyles(sourceFile, program.getTypeChecker()) : inlineStylesShown(sourceFile);
                const ceiling = ceilingOf(context.filename, ceilings);
                if (ceiling !== undefined) {
                    // Without types some of a file's styles go unseen: over its ceiling it is over it, and under it says nothing.
                    const verdict = program === undefined && found.length < ceiling ? undefined : ceilingVerdict(found.length, ceiling);
                    if (verdict !== undefined) context.report({ node, loc: { line: 1, column: 0 }, ...verdict });
                    return;
                }
                for (const place of found) {
                    context.report({
                        loc: { start: context.sourceCode.getLocFromIndex(place.start), end: context.sourceCode.getLocFromIndex(place.end) },
                        messageId: place.kind,
                        data: { prop: place.prop },
                    });
                }
            },
        };
    },
};
