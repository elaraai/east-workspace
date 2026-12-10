/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What an action's form holds, as its three places hold it — the grid's
 * popover, the inspector's inline form and a phone's bar (#1476, #1478,
 * #1479): a field's value along its path, and which required field is left
 * empty. A field emptied as it is typed in is empty whatever value it last
 * told: a number field that is cleared tells nothing (the hand test's F3), so
 * its own text is read too. A path steps into a variant through the case it
 * holds (#1549), and a field under a case it does not hold is not shown, and
 * not required.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, isVariant, some, variant, type option } from "@elaraai/east";
import { getSomeorUndefined, optionalVariantPaths } from "@elaraai/east-ui-components/internal";
import type { FieldSpecValue } from "@elaraai/east-ui/internal";

const stringEqual = equalFor(StringType);

/**
 * A value with one field along a path set: a step into a variant sets its
 * case's value while it holds that case, and leaves it as it is while it holds
 * another. Steps through schema-declared `Option<Variant>` wrappers via
 * {@link getSomeorUndefined} so inner cases named `"none"` or `"some"` are never
 * confused with the outer `Option`.
 *
 * @param value - The form's value
 * @param path - The field's path
 * @param to - Its new value
 * @param optVariants - Paths of `Option<Variant>` specs (from {@link optionalVariantPaths})
 * @param prefix - Internal traversal prefix
 * @returns The value with it set
 */
export function setAt(
    value: unknown,
    path: readonly string[],
    to: unknown,
    optVariants?: ReadonlySet<string>,
    prefix = "",
): unknown {
    if (path.length === 0) return to;
    const [head, ...rest] = path;
    const isOpt = optVariants?.has(prefix) ?? false;
    const target = isOpt ? getSomeorUndefined(value as option<unknown>) : value;
    if (isOpt && target === undefined) return value;
    const childPrefix = prefix === "" ? head! : `${prefix}\u001f${head!}`;
    const updated = isVariant(target)
        ? (stringEqual(target.type, head!) ? variant(head!, setAt(target.value, rest, to, optVariants, childPrefix)) : target)
        : { ...((target ?? {}) as Record<string, unknown>), [head!]: setAt(((target ?? {}) as Record<string, unknown>)[head!], rest, to, optVariants, childPrefix) };
    return isOpt ? some(updated) : updated;
}

/**
 * A field's value along a path: a step into a variant its case's value while
 * it holds that case, or `undefined` under an unset (`none`) `Option<Variant>`.
 *
 * @param value - The form's value
 * @param path - The field's path
 * @param optVariants - Paths of `Option<Variant>` specs (from {@link optionalVariantPaths})
 * @returns Its value, `undefined` for none, or for a case the variant does not hold
 */
export function getAt(
    value: unknown,
    path: readonly string[],
    optVariants?: ReadonlySet<string>,
): unknown {
    let at = value;
    let prefix = "";
    for (const name of path) {
        if (at === undefined || at === null) return undefined;
        if (optVariants?.has(prefix)) {
            at = getSomeorUndefined(at as option<unknown>);
            if (at === undefined) return undefined;
        }
        prefix = prefix === "" ? name : `${prefix}\u001f${name}`;
        at = isVariant(at) ? (stringEqual(at.type, name) ? at.value : undefined) : (at as Record<string, unknown>)[name];
    }
    return at;
}

/**
 * The first required field left empty: one holding no value, or a text input the viewer has emptied — never one under
 * a case its variant does not hold, which the form does not show.
 *
 * @param specs - The form's fields
 * @param value - The form's value as it stands
 * @param root - The element the form is drawn in, whose inputs are read
 * @returns The field, or `undefined` while every required one holds a value
 */
export function emptyRequired(specs: readonly FieldSpecValue[], value: unknown, root: HTMLElement | null): FieldSpecValue | undefined {
    const optVariants = optionalVariantPaths(specs);
    return specs.find((spec) => {
        if (spec.optional) return false;
        if (getAt(value, spec.path, optVariants) === undefined) {
            // Under a case its variant does not hold: down the path, a variant holding another case or an unset Option<Variant>.
            let at = value;
            let prefix = "";
            for (const name of spec.path) {
                if (at === undefined || at === null) return true;
                if (optVariants.has(prefix)) {
                    at = getSomeorUndefined(at as option<unknown>);
                    if (at === undefined) return false;
                }
                if (isVariant(at) && !stringEqual(at.type, name)) return false;
                prefix = prefix === "" ? name : `${prefix}\u001f${name}`;
                at = isVariant(at) ? at.value : (at as Record<string, unknown>)[name];
            }
            return true;
        }
        const input = root?.querySelector<HTMLInputElement>(`[data-field="${spec.path.join(".")}"] input:not([type=radio]):not([type=checkbox])`);
        return input !== null && input !== undefined && input.value.trim() === "";
    });
}

/** The first control of a form: a text box, a choice's radio or a date's segment (K5; the hand test's F1 for a date field). */
export const FIRST_CONTROL = "input:not([type=hidden]), textarea, [role=radio], [role=spinbutton]";
