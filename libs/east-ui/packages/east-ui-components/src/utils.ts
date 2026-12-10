/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { NullType, fromEastTypeValue, isTypeEqual, match, type EastType, type EastTypeValue, type option } from "@elaraai/east";


export const getSomeorUndefined = <T,>(opt: option<T> | undefined): T | undefined => {
    if (opt == null) return undefined;
    return match(opt, {
        some: (value) => value,
    }, undefined);
};

/**
 * Paths of specs whose declared East type is `Option<Variant>` (`optional: true`),
 * keyed by `\u001f`-joined path segments. Child specs emitted directly under a
 * variant case omit the `"some"` wrapper segment, so traversal consults this set
 * before unwrapping an `Option` via {@link getSomeorUndefined} instead of guessing
 * from runtime tag names.
 */
export function optionalVariantPaths(
    specs: readonly { readonly path: readonly string[]; readonly optional: boolean; readonly type: EastTypeValue }[],
    dropHead = 0,
): ReadonlySet<string> {
    const out = new Set<string>();
    for (const spec of specs) {
        if (!spec.optional || spec.path.length <= dropHead) continue;
        const t = fromEastTypeValue(spec.type) as EastType;
        if (
            t.type === "Variant"
            && Object.keys(t.cases).length === 2
            && t.cases.none !== undefined
            && isTypeEqual(t.cases.none as EastType, NullType)
            && (t.cases.some as EastType | undefined)?.type === "Variant"
        ) {
            out.add(spec.path.slice(dropHead).join("\u001f"));
        }
    }
    return out;
}