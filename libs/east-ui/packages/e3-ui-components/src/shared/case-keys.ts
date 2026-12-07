/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * {@link caseKeys}: an {@link EntryKeys} combinator that scopes an inner key
 * policy (e.g. `randomKeys`, `madeFromKeys`, `drawnFromKeys`, `nextIntegerKeys`)
 * to a single case of a `Variant` primary key — used by composite records with
 * a single solution source `s` whose key type `K_s` is `String` or `Integer`.
 *
 * All key parsing, printing and variant wrapping go through `@elaraai/east`
 * (`parseFor`, `printFor`, `variant`, `isVariant`).
 *
 * @packageDocumentation
 */
import {
    StringType,
    equalFor,
    isValueOf,
    isVariant,
    parseFor,
    printFor,
    variant,
    type EastType,
    type EastTypeValue,
    type VariantType,
} from "@elaraai/east";
import type { EntryKeys, KnownKeys } from "@elaraai/east-ui-components";

const stringEqual = equalFor(StringType);

/**
 * Wraps an inner {@link EntryKeys} policy inside one case `caseName` of a
 * `Variant` primary key, translating known keys, `from` and `taken` between
 * the Variant's `.east` id representation and the inner case's id
 * representation (`String` as raw text; any other type as its `.east` literal).
 *
 * @param caseName - The solution source's Variant case name (e.g. `"own"`)
 * @param variantKeyType - The composite record's `Variant` primary key type
 * @param inner - Key policy for the case's inner key type `K_s`
 * @returns An {@link EntryKeys} policy producing `.east`-printed Variant keys in `caseName`
 * @throws {Error} When `variantKeyType` is not a `Variant` declaring `caseName`
 */
export function caseKeys(
    caseName: string,
    variantKeyType: EastType | EastTypeValue,
    inner: EntryKeys,
): EntryKeys {
    const innerType = caseTypeOf(variantKeyType, caseName);
    if (innerType === undefined) {
        throw new Error(`caseKeys: Variant key declares no case "${caseName}"`);
    }
    const parseOuter = parseFor(variantKeyType as EastType);
    const printOuter = printFor(variantKeyType as EastType);
    const isStringInner = innerType.type === "String";
    const parseInner = isStringInner
        ? (id: string) => ({ success: true as const, value: id })
        : parseFor(innerType as EastType);
    const printInner = isStringInner
        ? (value: unknown) => value as string
        : printFor(innerType as EastType);

    const wrap = (innerId: string): string | undefined => {
        const parsed = parseInner(innerId);
        if (!parsed.success) return undefined;
        return printOuter(variant(caseName, parsed.value) as never);
    };

    const unwrapSameCase = (outerId: string): string | undefined => {
        const parsed = parseOuter(outerId);
        if (!parsed.success || !isVariant(parsed.value) || !stringEqual(parsed.value.type, caseName)) {
            return undefined;
        }
        return printInner(parsed.value.value);
    };

    const unwrapFrom = (outerId: string): string | undefined => {
        const parsed = parseOuter(outerId);
        if (!parsed.success || !isVariant(parsed.value)) return undefined;
        if (stringEqual(parsed.value.type, caseName)) return printInner(parsed.value.value);
        // Duplicating an external row into a String-keyed solution source can derive from the source row's String id.
        if (isStringInner && isValueOf(parsed.value.value, StringType)) return parsed.value.value;
        return undefined;
    };

    return {
        make(known: KnownKeys, from: string | undefined, taken: string | undefined): string | undefined {
            const innerKnown: KnownKeys = {
                has(innerId: string): boolean {
                    const outer = wrap(innerId);
                    // Unwrappable candidates (e.g. non-String randomKeys or Integer overflow) must NOT report
                    // "taken", or inner key loops spin forever; letting inner.make return `made` lets line 104
                    // fail cleanly with `undefined`.
                    return outer === undefined ? false : known.has(outer);
                },
                *ids(): Iterable<string> {
                    for (const outerId of known.ids()) {
                        const innerId = unwrapSameCase(outerId);
                        if (innerId !== undefined) yield innerId;
                    }
                },
            };
            const innerFrom = from === undefined ? undefined : unwrapFrom(from);
            const innerTaken = taken === undefined ? undefined : unwrapSameCase(taken);
            const made = inner.make(innerKnown, innerFrom, innerTaken);
            return made === undefined ? undefined : wrap(made);
        },
    };
}

/** Extracts the inner key type of `caseName` from either a `VariantType` or a `Variant` `EastTypeValue`. */
function caseTypeOf(keyType: EastType | EastTypeValue, caseName: string): EastType | EastTypeValue | undefined {
    if (keyType.type !== "Variant") return undefined;
    if ("cases" in keyType) {
        const cases = (keyType as VariantType).cases as Record<string, EastType | undefined>;
        return Object.hasOwn(cases, caseName) ? cases[caseName] : undefined;
    }
    const found = (keyType.value as { name: string; type: EastTypeValue }[]).find((c) => stringEqual(c.name, caseName));
    return found?.type;
}
