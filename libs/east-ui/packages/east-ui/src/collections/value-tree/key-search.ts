/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Key-search grammar and predicates for a COLLECTION's canonical key order
 * (#520, extracted in #719).
 *
 * A search over a Set / Dict addresses one contiguous run of rows in the
 * canonical East key order: a whole-key `.east` literal (exact), a String
 * prefix, or — for struct keys — exact leading fields optionally followed by
 * a prefix on the next String field. {@link parseKeyInput} turns typed text
 * into that wire query (or a hint when it cannot parse);
 * {@link keyRangePredicates} builds the monotone lower / upper row predicates
 * of a range query over already-decoded keys — the client-side mirror of the
 * server's fence search, for inline values. {@link toSeekQuery} writes a query
 * as the East value a keyed paged source's `seek` is asked, and
 * {@link keyQueryRange} restates one as a single range of the key's flattened
 * leaves, so a search can be asked inside a longer key that the key ends: an
 * index's `{ik, k}`, under one `ik` (#1621).
 *
 * A source's `seek` answers one run, and text typed over a composite record's
 * keys may match several: the keys of each source whose keys are Strings. So a
 * paged source is searched through {@link seekKeyRuns}, or — for a host that
 * asks by request — {@link findKeyRuns}, which ask it once for each run and
 * hand back every one that holds a match, in the keys' order (#2063). Asked of
 * its `seek` as typed, such a query is refused by the server.
 *
 * No DOM, no React: the browser's search box, the builders' Search Records and
 * the terminal's `/find` share it.
 *
 * @packageDocumentation
 */

import {
    compareFor, equalFor, isVariant, keyAtOrPast, keyLeafAt, keyLeaves, none, parseFor, printFor, some, StringType, variant,
    type EastTypeValue, type KeyLeaf, type ValueTypeOf, type option,
} from "@elaraai/east";
import type { SeekQueryType, SeekRangeType } from "../../contracts/source.js";

/**
 * Where a query landed in the collection's canonical key order.
 *
 * @property found - Whether any row matched
 * @property row - First matched row (for a miss, the query's insertion row)
 * @property count - Number of matched rows
 */
export interface DatasetKeyMatchRange {
    found: boolean;
    row: number;
    count: number;
}

/**
 * A key query in wire form: a whole-key `.east` literal (`key`), a String
 * prefix (`prefix`), exact leading-field literals for struct keys (`fields`,
 * declaration order) optionally followed by a `prefix` on the next (String)
 * field, or a half-open `from` / `to` RANGE over a leading prefix of the key's
 * FLATTENED field path, naming at least one end. Every form addresses one
 * contiguous row range in the canonical key order.
 */
export type DatasetKeyQuery =
    | { key: string }
    | { prefix: string }
    | { fields: string[]; prefix?: string }
    | { from: string[]; to?: string[] }
    | { from?: string[]; to: string[] };

/** A parsed search input: a wire query, or the hint to show instead. */
export type ParsedKeyInput =
    | { kind: "query"; query: DatasetKeyQuery }
    | { kind: "hint"; hint: string };

/**
 * A struct key type's ordered field list, or null for non-struct keys.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @returns The fields, or null
 */
export function structKeyFields(keyType: EastTypeValue): { name: string; type: EastTypeValue }[] | null {
    if (keyType.type !== "Struct") return null;
    const fields = keyType.value as { name: string; type: EastTypeValue }[];
    return fields.length > 0 ? fields : null;
}

/** Splits on commas at top level — outside `"…"` strings (with `\`
 *  escapes) and outside parentheses/brackets — so typed field values can
 *  themselves contain commas. */
function splitTopLevel(text: string): string[] {
    const parts: string[] = [];
    let current = "";
    let inString = false;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (inString) {
            current += ch;
            if (ch === "\\" && i + 1 < text.length) {
                current += text[i + 1]!;
                i++;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
            current += ch;
        } else if (ch === "(" || ch === "[" || ch === "{") {
            depth++;
            current += ch;
        } else if (ch === ")" || ch === "]" || ch === "}") {
            depth--;
            current += ch;
        } else if (ch === "," && depth === 0) {
            parts.push(current);
            current = "";
        } else {
            current += ch;
        }
    }
    parts.push(current);
    return parts;
}

/**
 * A variant key type's cases in canonical East order (ascending by case name),
 * or null for non-variant keys.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @returns The ordered cases, or null
 */
export function variantKeyCases(keyType: EastTypeValue): { name: string; type: EastTypeValue }[] | null {
    if (keyType.type !== "Variant") return null;
    const cases = casesInOrder(keyType);
    return cases.length > 0 ? cases : null;
}

/** Whether a type is `Option<String>` (`Variant<{ none: Null, some: String }>`). */
function isOptionStringType(keyType: EastTypeValue): boolean {
    if (keyType.type !== "Variant") return false;
    const cases = keyType.value as { name: string; type: EastTypeValue }[];
    return cases.length === 2
        && cases.some((c) => equalString(c.name, "none") && c.type.type === "Null")
        && cases.some((c) => equalString(c.name, "some") && c.type.type === "String");
}

/**
 * The cases of a Variant key whose payload is `String`, in canonical East
 * order — the cases a bare-text search fans out across.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @returns The `String`-keyed cases in ascending case-name order (empty for non-Variant keys)
 */
export function variantStringCases(keyType: EastTypeValue): { name: string; type: EastTypeValue }[] {
    const cases = variantKeyCases(keyType);
    if (cases === null) return [];
    return cases.filter((c) => c.type.type === "String");
}

/**
 * The human key signature for placeholders and parse hints.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @returns `(name: Kind, …)` for struct keys, `case: Kind | …` for variant keys, else the kind name
 */
export function keySignature(keyType: EastTypeValue): string {
    const fields = structKeyFields(keyType);
    if (fields !== null) return `(${fields.map((f) => `${f.name}: ${f.type.type}`).join(", ")})`;
    const cases = variantKeyCases(keyType);
    if (cases !== null) {
        return cases.map((c) => c.type.type === "Null" ? c.name : `${c.name}: ${keySignature(c.type)}`).join(" | ");
    }
    return keyType.type;
}

/**
 * Turns typed search text into a wire query, or a hint when it cannot
 * parse. String keys: bare text is a prefix. Struct keys: `(` opens a
 * whole-key `.east` literal; otherwise comma-separated leading field values
 * — exact for all but the last segment (unquoted String segments need no
 * quotes), the last a prefix on a String field or an exact value otherwise,
 * and a trailing comma narrows to the leading exact fields. Any key:
 * `from..to` is a range over the key's flattened fields, open at one end or
 * neither.
 *
 * Quoting is the escape. A quoted value is a `.east` literal, taken exactly
 * as written — a `..` or `,` inside it is text — so a String key whose input
 * is one quoted literal is an exact key: `"../config"` finds `../config`
 * rather than everything below `/config`.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param text - The raw search input
 * @returns The query to send, or the hint to display
 */
/** Checks whether `raw` (starting with `"`) is a truly unclosed quoted prefix (no unescaped closing `"` inside). */
function parseUnclosedQuotedPrefix(raw: string): string | null {
    // Attempt parsing raw + `"` with East's String parser: if it parses cleanly AND raw has no unescaped closing `"`,
    // then it is a well-formed unclosed string literal (handling \n, \t, \", \\ accurately without accepting trailing junk).
    let escaped = false;
    for (let i = 1; i < raw.length; i++) {
        const ch = raw[i]!;
        if (escaped) { escaped = false; continue; }
        if (ch === "\\") { escaped = true; continue; }
        if (ch === '"') return null; // closed quote with trailing junk
    }
    if (escaped) return null; // trailing lone backslash mid-escape
    const parsed = parseFor(StringType)(`${raw}"`);
    return parsed.success ? parsed.value : null;
}

/**
 * Parses the payload portion of a case-scoped Variant search (`case:rest`,
 * `.case rest`, `.case(rest)`, or `.case("prefix"`).
 */
function parseVariantCaseRest(
    keyType: EastTypeValue,
    caseName: string,
    caseType: EastTypeValue,
    rest: string,
    unclosed: boolean,
): ParsedKeyInput {
    const caseLit = printString(caseName);
    if (rest === "") {
        if (caseType.type === "Null") {
            return { kind: "query", query: { key: printFor(keyType)(variant(caseName, null) as never) } };
        }
        return { kind: "query", query: { fields: [caseLit] } };
    }
    if (caseType.type === "Null") {
        return { kind: "hint", hint: `${caseName} takes no value — key is ${keySignature(keyType)}` };
    }
    if (caseType.type === "String") {
        if (rest.startsWith('"')) {
            const parsed = parseFor(StringType)(rest);
            if (parsed.success) {
                if (unclosed) {
                    return { kind: "query", query: { fields: [caseLit], prefix: parsed.value } };
                }
                return { kind: "query", query: { key: printFor(keyType)(variant(caseName, parsed.value) as never) } };
            }
            const unclosedPrefix = parseUnclosedQuotedPrefix(rest);
            if (unclosedPrefix !== null) {
                return { kind: "query", query: { fields: [caseLit], prefix: unclosedPrefix } };
            }
            return { kind: "hint", hint: `${caseName} is String — key is ${keySignature(keyType)}` };
        }
        return { kind: "query", query: { fields: [caseLit], prefix: rest } };
    }
    if (caseType.type === "Struct") {
        const inner = parseStructInput(caseType, rest);
        if (inner.kind === "hint") {
            return { kind: "hint", hint: `${caseName}: ${inner.hint}` };
        }
        const q = inner.query;
        if ("key" in q) {
            const parsed = parseFor(caseType)(q.key);
            if (!parsed.success) return { kind: "hint", hint: `${caseName} is ${keySignature(caseType)}` };
            return { kind: "query", query: { key: printFor(keyType)(variant(caseName, parsed.value) as never) } };
        }
        if ("fields" in q) {
            return {
                kind: "query",
                query: q.prefix !== undefined
                    ? { fields: [caseLit, ...q.fields], prefix: q.prefix }
                    : { fields: [caseLit, ...q.fields] },
            };
        }
        if ("prefix" in q) {
            return { kind: "query", query: { fields: [caseLit], prefix: q.prefix } };
        }
        return { kind: "hint", hint: `Key is ${keySignature(keyType)}` };
    }
    if (isOptionStringType(caseType)) {
        if (rest.startsWith(".")) {
            const parsed = parseFor(caseType)(rest);
            if (parsed.success) {
                return { kind: "query", query: { key: printFor(keyType)(variant(caseName, parsed.value) as never) } };
            }
            return { kind: "hint", hint: `${caseName} is ${keySignature(caseType)} — key is ${keySignature(keyType)}` };
        }
        if (rest.startsWith('"')) {
            const parsed = parseFor(StringType)(rest);
            if (parsed.success) {
                if (unclosed) {
                    return { kind: "query", query: { fields: [caseLit], prefix: parsed.value } };
                }
                return { kind: "query", query: { key: printFor(keyType)(variant(caseName, some(parsed.value)) as never) } };
            }
            const unclosedPrefix = parseUnclosedQuotedPrefix(rest);
            if (unclosedPrefix !== null) {
                return { kind: "query", query: { fields: [caseLit], prefix: unclosedPrefix } };
            }
            return { kind: "hint", hint: `${caseName} is ${keySignature(caseType)} — key is ${keySignature(keyType)}` };
        }
        return { kind: "query", query: { fields: [caseLit], prefix: rest } };
    }
    const parsed = parseFor(caseType)(rest);
    if (!parsed.success) {
        return { kind: "hint", hint: `${caseName} is ${keySignature(caseType)} — key is ${keySignature(keyType)}` };
    }
    return { kind: "query", query: { key: printFor(keyType)(variant(caseName, parsed.value) as never) } };
}

/** Parses non-range search text for a Variant key. */
function parseVariantInput(keyType: EastTypeValue, text: string): ParsedKeyInput {
    const cases = variantKeyCases(keyType)!;
    const byName = new Map(cases.map((c) => [c.name, c.type]));
    const trimmed = text.trim();

    // 1. Exact `.east` literal (`.erp "ORD-1"`, `.unit`, `.own 42`).
    if (trimmed.startsWith(".")) {
        const parsed = parseFor(keyType)(trimmed);
        if (parsed.success) {
            return { kind: "query", query: { key: printFor(keyType)(parsed.value as never) } };
        }
        const dotMatch = /^\.([A-Za-z_][A-Za-z0-9_]*)(.*)$/s.exec(trimmed);
        if (dotMatch !== null) {
            const caseName = dotMatch[1]!;
            const caseType = byName.get(caseName);
            if (caseType !== undefined) {
                const tail = dotMatch[2]!.trim();
                if (tail === "") {
                    return parseVariantCaseRest(keyType, caseName, caseType, "", false);
                }
                if (tail.startsWith("(")) {
                    const closed = tail.endsWith(")");
                    const inner = (closed ? tail.slice(1, -1) : tail.slice(1)).trim();
                    return parseVariantCaseRest(keyType, caseName, caseType, inner, !closed);
                }
                return parseVariantCaseRest(keyType, caseName, caseType, tail, false);
            }
            return { kind: "hint", hint: `Unknown case "${caseName}" — key is ${keySignature(keyType)}` };
        }
    }

    // 2. Case-scoped shorthand `case:value` / `case:prefix` / `case:`.
    const colonMatch = /^([A-Za-z_][A-Za-z0-9_]*):(.*)$/s.exec(trimmed);
    if (colonMatch !== null) {
        const caseName = colonMatch[1]!;
        const caseType = byName.get(caseName);
        if (caseType !== undefined) {
            return parseVariantCaseRest(keyType, caseName, caseType, colonMatch[2]!.trim(), false);
        }
    }

    // 3. Bare text: fan out across `String`-keyed cases (or `Option<String>`).
    const isOptStr = isOptionStringType(keyType);
    const strCases = variantStringCases(keyType);
    if (isOptStr || strCases.length > 0) {
        let prefix = text;
        if (trimmed.startsWith('"')) {
            const parsed = parseFor(StringType)(trimmed);
            if (parsed.success) {
                prefix = parsed.value;
            } else {
                const unclosedPrefix = parseUnclosedQuotedPrefix(trimmed);
                if (unclosedPrefix === null) {
                    return { kind: "hint", hint: `Key is ${keySignature(keyType)}` };
                }
                prefix = unclosedPrefix;
            }
        }
        if (!isOptStr && strCases.length === 1) {
            return { kind: "query", query: { fields: [printString(strCases[0]!.name)], prefix } };
        }
        return { kind: "query", query: { prefix } };
    }
    return { kind: "hint", hint: `Key is ${keySignature(keyType)}` };
}

/** Parses non-range search text for a Struct key. */
function parseStructInput(keyType: EastTypeValue, text: string): ParsedKeyInput {
    const fields = structKeyFields(keyType)!;
    if (text.trimStart().startsWith("(")) {
        const parsed = parseFor(keyType)(text);
        if (!parsed.success) return { kind: "hint", hint: `Key is ${keySignature(keyType)}` };
        return { kind: "query", query: { key: printFor(keyType)(parsed.value as never) } };
    }
    const segments = splitTopLevel(text);
    if (segments.length > fields.length) {
        return { kind: "hint", hint: `Key is ${keySignature(keyType)}` };
    }
    const exact: string[] = [];
    for (let i = 0; i < segments.length; i++) {
        const field = fields[i]!;
        const raw = segments[i]!.trim();
        const isLast = i === segments.length - 1;
        if (isLast && raw === "" && i > 0) {
            // A trailing comma narrows to the leading exact fields.
            return { kind: "query", query: { fields: exact } };
        }
        if (field.type.type === "String" && !raw.startsWith('"')) {
            if (isLast) {
                // Unquoted final String segment types ahead as a prefix.
                return exact.length === 0
                    ? { kind: "query", query: { prefix: raw } }
                    : { kind: "query", query: { fields: exact, prefix: raw } };
            }
            exact.push(printFor(StringType)(raw));
            continue;
        }
        const parsed = parseFor(field.type)(raw);
        if (!parsed.success) {
            return { kind: "hint", hint: `${field.name} is ${field.type.type} — key is ${keySignature(keyType)}` };
        }
        exact.push(printFor(field.type)(parsed.value as never));
    }
    return { kind: "query", query: { fields: exact } };
}

export function parseKeyInput(keyType: EastTypeValue, text: string): ParsedKeyInput {
    const bounds = splitRange(text);
    if (bounds !== null) return parseRangeInput(keyType, bounds);
    const fields = structKeyFields(keyType);
    if (fields === null) {
        if (keyType.type === "String") {
            const literal = text.trim().startsWith('"') ? parseFor(StringType)(text) : null;
            return literal?.success === true
                ? { kind: "query", query: { key: printFor(StringType)(literal.value) } }
                : { kind: "query", query: { prefix: text } };
        }
        if (variantKeyCases(keyType) !== null) {
            return parseVariantInput(keyType, text);
        }
        const parsed = parseFor(keyType)(text);
        if (!parsed.success) return { kind: "hint", hint: `Key is ${keyType.type}` };
        return { kind: "query", query: { key: printFor(keyType)(parsed.value as never) } };
    }
    return parseStructInput(keyType, text);
}

/**
 * Splits `from..to` at the top level, or `null` when the text names no range.
 *
 * @remarks
 * `..` is the range operator the search chrome types; either side may be
 * empty, which is an open end, though not both. Scanned with the same
 * string/bracket awareness as {@link splitTopLevel}, so a `..` inside a quoted
 * value or parenthesized payload (`.erp("a..b")`) is just text. When `..` is
 * immediately followed by a Variant literal's leading dot (`.erp("a")...own("b")`
 * or `...own("b")`), the first two dots are the operator and the third dot
 * stays with `to`.
 */
function splitRange(text: string): { from: string; to: string } | null {
    let inString = false;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (inString) {
            if (ch === "\\" && i + 1 < text.length) i++;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === "(" || ch === "[" || ch === "{") depth++;
        else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
        else if (ch === "." && depth === 0 && text[i + 1] === ".") {
            return { from: text.slice(0, i), to: text.slice(i + 2) };
        }
    }
    return null;
}

/** Parses one Variant bound literal — `.east` syntax, `.case(payload)`, `case:payload`, or bare `.case` / `case:` (least value of that case). */
function parseVariantBound(keyType: EastTypeValue, raw: string, fallbackCase?: string): { literal: string; caseName: string } | null {
    const trimmed = raw.trim();
    const cases = variantKeyCases(keyType);
    if (cases === null) return null;
    const byName = new Map(cases.map((c) => [c.name, c.type]));
    const parsed = parseFor(keyType)(trimmed);
    if (parsed.success) {
        const val = parsed.value as variant<string, unknown>;
        return { literal: printFor(keyType)(val as never), caseName: val.type };
    }
    const buildPayload = (caseName: string, caseType: EastTypeValue, body: string): { literal: string; caseName: string } | null => {
        const b = body.trim();
        if (b === "") {
            const least = leastValue(caseType);
            if (least === undefined) return null;
            const lit = literalOf(keyType, variant(caseName, least.value));
            return lit === undefined ? null : { literal: lit, caseName };
        }
        if (caseType.type === "String" && !b.startsWith('"')) {
            return { literal: printFor(keyType)(variant(caseName, b) as never), caseName };
        }
        const inner = parseFor(caseType)(b);
        if (!inner.success) return null;
        return { literal: printFor(keyType)(variant(caseName, inner.value) as never), caseName };
    };
    const dotParen = /^\.([A-Za-z_][A-Za-z0-9_]*)\((.*)\)$/s.exec(trimmed);
    if (dotParen !== null) {
        const caseName = dotParen[1]!;
        const caseType = byName.get(caseName);
        if (caseType === undefined) return null;
        return buildPayload(caseName, caseType, dotParen[2]!);
    }
    const dotSpace = /^\.([A-Za-z_][A-Za-z0-9_]*)(?:\s+(.*))?$/s.exec(trimmed);
    if (dotSpace !== null) {
        const caseName = dotSpace[1]!;
        const caseType = byName.get(caseName);
        if (caseType === undefined) return null;
        return buildPayload(caseName, caseType, dotSpace[2] ?? "");
    }
    const colon = /^([A-Za-z_][A-Za-z0-9_]*):(.*)$/s.exec(trimmed);
    if (colon !== null) {
        const caseName = colon[1]!;
        const caseType = byName.get(caseName);
        if (caseType === undefined) return null;
        return buildPayload(caseName, caseType, colon[2]!);
    }
    if (fallbackCase !== undefined) {
        const caseType = byName.get(fallbackCase);
        if (caseType !== undefined) return buildPayload(fallbackCase, caseType, trimmed);
    }
    return null;
}

/** One side of a range as `.east` literals of the key's leading leaves, or
 *  `null` when a segment does not parse. */
function parseBound(leaves: readonly KeyLeaf[], text: string, fallbackCase?: string): { literals: string[]; caseName?: string } | null {
    const trimmed = text.trim();
    if (trimmed === "") return { literals: [] };
    const segments = splitTopLevel(trimmed);
    if (segments.length > leaves.length) return null;
    const literals: string[] = [];
    let matchedCase: string | undefined;
    for (let i = 0; i < segments.length; i++) {
        const leaf = leaves[i]!;
        const raw = segments[i]!.trim();
        if (leaf.type.type === "String" && !raw.startsWith('"')) {
            literals.push(printFor(StringType)(raw));
            continue;
        }
        if (leaf.type.type === "Variant") {
            const vb = parseVariantBound(leaf.type, raw, i === 0 ? fallbackCase : undefined);
            if (vb === null) return null;
            literals.push(vb.literal);
            if (i === 0) matchedCase = vb.caseName;
            continue;
        }
        const parsed = parseFor(leaf.type)(raw);
        if (!parsed.success) return null;
        literals.push(printFor(leaf.type)(parsed.value as never));
    }
    return matchedCase === undefined ? { literals } : { literals, caseName: matchedCase };
}

/** The hint for a range the key's leading leaves cannot take. It names the
 *  escape too, since text a key holds can contain the operator. */
function rangeHint(leaves: readonly KeyLeaf[]): string {
    return `Range is from..to over ${leaves.map((l) => `${l.path.join(".") || "key"}: ${l.type.type}`).join(", ")}`
        + ` — quote text that holds ".."`;
}

/** A `from..to` search input as a range query, or the hint to display. A
 *  range open at both ends names no run, so it is a hint as well. */
function parseRangeInput(keyType: EastTypeValue, bounds: { from: string; to: string }): ParsedKeyInput {
    const leaves = keyLeaves(keyType);
    const fromParsed = parseBound(leaves, bounds.from);
    if (fromParsed === null) return { kind: "hint", hint: rangeHint(leaves) };
    const toParsed = parseBound(leaves, bounds.to, fromParsed.caseName);
    if (toParsed === null || (fromParsed.literals.length === 0 && toParsed.literals.length === 0)) {
        return { kind: "hint", hint: rangeHint(leaves) };
    }
    const from = fromParsed.literals;
    const to = toParsed.literals;
    return {
        kind: "query",
        query: from.length === 0 ? { to } : to.length === 0 ? { from } : { from, to },
    };
}

/** Predicates that match no key — a defensively-handled malformed query. */
const MATCH_NOTHING = { lower: () => false, upper: () => false } as const;

/**
 * A monotone "is this key at or past the bound?" predicate over a leading
 * part of the key, read from the bound's `.east` literals, or `null` when the
 * bound does not parse.
 *
 * @remarks
 * A key's leaves and the test itself are East's own (`keyLeaves`,
 * `keyAtOrPast`, #1616): the rule the server's key search and an East
 * function's `range` read by too. Struct keys compare field by field in
 * declaration order, so the leaves in order ARE the key's sort order: an index
 * entry's `{ik: {status, due}, k}` has the leaves `status, due, k`, so a bound
 * of two values bounds the index key.
 */
function boundPredicate(leaves: readonly KeyLeaf[], literals: readonly string[]): ((key: unknown) => boolean) | null {
    if (literals.length > leaves.length) return null;
    const values: unknown[] = [];
    for (let i = 0; i < literals.length; i++) {
        const parsed = parseFor(leaves[i]!.type)(literals[i]!);
        if (!parsed.success) return null;
        values.push(parsed.value);
    }
    return keyAtOrPast(leaves, values);
}

/**
 * Builds the monotone lower/upper row predicates of a RANGE query over
 * keys in canonical East order — the client-side mirror of the server's
 * fence-search predicates, for inline (already-decoded) values. The
 * range is `[first row where lower holds, first row where upper holds)`.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param query - The wire query
 * @returns The predicate pair, or `null` for a whole-key literal query
 *   (an exact lookup, not a range)
 */
export function keyRangePredicates(keyType: EastTypeValue, query: DatasetKeyQuery):
    | { lower: (k: unknown) => boolean; upper: (k: unknown) => boolean }
    | null {
    if ("key" in query) return null;
    if ("from" in query || "to" in query) {
        // A half-open bound on the FLATTENED key, which is what a time window
        // or a status band asks for — and what the other forms cannot say,
        // since they all pin a leading prefix to ONE value.
        const leaves = keyLeaves(keyType);
        const lower = boundPredicate(leaves, query.from ?? []);
        const upper = boundPredicate(leaves, query.to ?? []);
        if (lower === null || upper === null) return MATCH_NOTHING;
        return {
            // An open end: every key is at or past "the start", and none is
            // at or past "the end".
            lower: (query.from ?? []).length === 0 ? () => true : lower,
            upper: (query.to ?? []).length === 0 ? () => false : upper,
        };
    }
    if (keyType.type === "Struct") {
        const meta = keyType.value as { name: string; type: EastTypeValue }[];
        const literals = "fields" in query ? query.fields : [];
        if (literals.length > meta.length) return MATCH_NOTHING;
        const values: unknown[] = [];
        for (let j = 0; j < literals.length; j++) {
            const parsed = parseFor(meta[j]!.type)(literals[j]!);
            if (!parsed.success) return MATCH_NOTHING;
            values.push(parsed.value);
        }
        const cmps = meta.map((f) => compareFor(f.type));
        const lead = (k: unknown): number => {
            for (let j = 0; j < values.length; j++) {
                const c = cmps[j]!((k as Record<string, unknown>)[meta[j]!.name], values[j]);
                if (c !== 0) return c;
            }
            return 0;
        };
        const prefix = "prefix" in query ? query.prefix : undefined;
        if (prefix === undefined) {
            return { lower: (k) => lead(k) >= 0, upper: (k) => lead(k) > 0 };
        }
        const prefixIdx = values.length;
        const prefixField = prefixIdx < meta.length ? meta[prefixIdx]! : undefined;
        if (prefixField === undefined) return MATCH_NOTHING;
        const prefixOpt = isOptionStringType(prefixField.type);
        if (prefixField.type.type !== "String" && !prefixOpt) return MATCH_NOTHING;
        const prefixName = prefixField.name;
        const prefixCmp = cmps[prefixIdx]!;
        const targetVal: unknown = prefixOpt ? some(prefix) : prefix;
        return {
            lower: (k) => {
                const c = lead(k);
                return c !== 0 ? c > 0 : prefixCmp((k as Record<string, unknown>)[prefixName], targetVal) >= 0;
            },
            upper: (k) => {
                const c = lead(k);
                if (c !== 0) return c > 0;
                const field = (k as Record<string, unknown>)[prefixName];
                if (prefixCmp(field, targetVal) <= 0) return false;
                if (!prefixOpt) return !(field as string).startsWith(prefix);
                return !(isVariant(field) && equalString(field.type, "some") && (field.value as string).startsWith(prefix));
            },
        };
    }
    if (keyType.type === "Variant") {
        const cases = variantKeyCases(keyType);
        if (cases === null) return MATCH_NOTHING;
        const literals = "fields" in query ? query.fields : [];
        const prefix = "prefix" in query ? query.prefix : undefined;
        if (literals.length === 0) {
            if (prefix === undefined) return MATCH_NOTHING;
            if (isOptionStringType(keyType)) {
                const cmp = compareFor(keyType);
                const target = some(prefix);
                return {
                    lower: (k) => cmp(k, target) >= 0,
                    upper: (k) => {
                        if (cmp(k, target) <= 0) return false;
                        return !(isVariant(k) && equalString(k.type, "some") && (k.value as string).startsWith(prefix));
                    },
                };
            }
            const stringCases = variantStringCases(keyType);
            if (stringCases.length === 1) {
                return keyRangePredicates(keyType, { fields: [printString(stringCases[0]!.name)], prefix });
            }
            return MATCH_NOTHING;
        }
        const parsedCase = parseFor(StringType)(literals[0]!);
        if (!parsedCase.success) return MATCH_NOTHING;
        const caseName = parsedCase.value;
        const caseEntry = cases.find((c) => equalString(c.name, caseName));
        if (caseEntry === undefined) return MATCH_NOTHING;
        const caseOrder = (k: unknown): number => compareString((k as variant<string, unknown>).type, caseName);
        const rest = literals.slice(1);
        if (rest.length === 0 && prefix === undefined) {
            return { lower: (k) => caseOrder(k) >= 0, upper: (k) => caseOrder(k) > 0 };
        }
        if (caseEntry.type.type === "Struct") {
            const inner = keyRangePredicates(
                caseEntry.type,
                prefix !== undefined ? { fields: rest, prefix } : { fields: rest },
            );
            if (inner === null) return MATCH_NOTHING;
            return {
                lower: (k) => {
                    const c = caseOrder(k);
                    return c !== 0 ? c > 0 : inner.lower((k as variant<string, unknown>).value);
                },
                upper: (k) => {
                    const c = caseOrder(k);
                    return c !== 0 ? c > 0 : inner.upper((k as variant<string, unknown>).value);
                },
            };
        }
        if (rest.length > 0 || prefix === undefined) return MATCH_NOTHING;
        const inner = keyRangePredicates(caseEntry.type, { prefix });
        if (inner === null) return MATCH_NOTHING;
        return {
            lower: (k) => {
                const c = caseOrder(k);
                return c !== 0 ? c > 0 : inner.lower((k as variant<string, unknown>).value);
            },
            upper: (k) => {
                const c = caseOrder(k);
                return c !== 0 ? c > 0 : inner.upper((k as variant<string, unknown>).value);
            },
        };
    }
    // Leading fields are a Struct or Variant key's, as the server refuses them of any other.
    if ("fields" in query && query.fields.length > 0) return MATCH_NOTHING;
    if (!("prefix" in query) || query.prefix === undefined || keyType.type !== "String") return MATCH_NOTHING;
    const prefix = query.prefix;
    const cmp = compareFor(keyType);
    return {
        lower: (k) => cmp(k, prefix) >= 0,
        upper: (k) => cmp(k, prefix) > 0 && !(k as string).startsWith(prefix),
    };
}

/**
 * Expands a search query into one or more single-interval wire queries.
 *
 * @remarks
 * Every query is already one contiguous interval except a bare-text `{ prefix }`
 * over a non-Option `Variant` key, which fans out across each `String`-keyed
 * case in canonical case-name order (`{ fields: [print(case)], prefix }`).
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param query - The parsed query
 * @returns One or more contiguous queries in canonical key order (empty when no case accepts the prefix)
 */
export function expandKeyQueries(keyType: EastTypeValue, query: DatasetKeyQuery): DatasetKeyQuery[] {
    if (keyType.type === "Variant" && !("fields" in query) && "prefix" in query && query.prefix !== undefined && !isOptionStringType(keyType)) {
        return variantStringCases(keyType).map((c) => ({ fields: [printString(c.name)], prefix: query.prefix! }));
    }
    return [query];
}

/**
 * Locates all match ranges of a query over already-decoded keys in canonical
 * order — returning multiple disjoint ranges when a bare-text query fans out
 * across multiple `String`-keyed Variant cases.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param keys - The decoded keys in canonical (iteration) order
 * @param query - The wire query
 * @returns Every non-empty match range in canonical key order
 */
export function findKeysInline(keyType: EastTypeValue, keys: readonly unknown[], query: DatasetKeyQuery): DatasetKeyMatchRange[] {
    const out: DatasetKeyMatchRange[] = [];
    for (const part of expandKeyQueries(keyType, query)) {
        const at = findKeyInline(keyType, keys, part);
        if (at.found && at.count > 0) out.push(at);
    }
    return out;
}

/**
 * Locates a query over already-decoded keys in canonical order — the inline
 * counterpart of the server's `datasetFindKey`.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param keys - The decoded keys in canonical (iteration) order
 * @param query - The wire query
 * @returns The match range (an exact-key miss reports its insertion row)
 */
export function findKeyInline(keyType: EastTypeValue, keys: readonly unknown[], query: DatasetKeyQuery): DatasetKeyMatchRange {
    const range = keyRangePredicates(keyType, query);
    if (range === null) {
        const parsed = parseFor(keyType)((query as { key: string }).key);
        if (!parsed.success) return { found: false, row: 0, count: 0 };
        const cmp = compareFor(keyType);
        for (let i = 0; i < keys.length; i++) {
            const order = cmp(keys[i], parsed.value);
            if (order === 0) return { found: true, row: i, count: 1 };
            if (order > 0) return { found: false, row: i, count: 0 };
        }
        return { found: false, row: keys.length, count: 0 };
    }
    let row = keys.findIndex(range.lower);
    if (row === -1) row = keys.length;
    let count = 0;
    while (row + count < keys.length && !range.upper(keys[row + count])) count++;
    return { found: count > 0, row, count };
}

/** A decoded key query, as a keyed paged source's `seek` is asked it. */
export type SeekQueryValue = ValueTypeOf<SeekQueryType>;

/**
 * A key query as the East value a keyed paged source's `seek` is asked
 * (`SeekQueryType`): the inverse of e3-ui-components' `toFindQuery`, so one
 * vocabulary crosses the whole path, typed by the East type the source's
 * `seek` declares (#743 item 7).
 *
 * @remarks
 * A struct key's leading fields keep the prefix on the next field with them:
 * they are asked before a bare prefix.
 *
 * @param query - The query, as {@link parseKeyInput} makes it
 * @returns The query, as `seek` is asked it
 */
export function toSeekQuery(query: DatasetKeyQuery): SeekQueryValue {
    if ("key" in query) return variant("key", query.key);
    if ("fields" in query) {
        return variant("fields", {
            values: [...query.fields],
            prefix: query.prefix !== undefined ? some(query.prefix) : none,
        });
    }
    if ("prefix" in query) return variant("prefix", query.prefix);
    return variant("range", { from: [...(query.from ?? [])], to: [...(query.to ?? [])] });
}

/**
 * One run of a search's matches: where it starts in the collection's key order,
 * and how many rows it holds, never none.
 *
 * @typeParam N - How the source counts its rows: `bigint` through a `seek`, `number` by request
 */
export interface KeyRun<N extends number | bigint = bigint> {
    readonly row: N;
    readonly count: N;
}

/**
 * What a search of a keyed source finds: every run of matches, in key order.
 *
 * @typeParam N - How the source counts its rows: `bigint` through a `seek`, `number` by request
 */
export interface KeyRuns<N extends number | bigint = bigint> {
    /** The runs, in key order, none of them empty; none where nothing matches. */
    readonly runs: readonly KeyRun<N>[];
    /** Where the first run starts; where nothing matches, where the first key sought would stand. */
    readonly row: N;
}

/** A keyed paged source, as {@link seekKeyRuns} asks it: its `seek`, and the snapshot it serves where it names one. */
export interface KeySeekSource {
    /** Its key search: a tracked read, `none` while it is pending. */
    readonly seek: (query: SeekQueryValue) => option<ValueTypeOf<SeekRangeType>>;
    /** The snapshot it serves — a pinned or live source's: a tracked read, `none` while it is pending. */
    readonly revision?: (() => option<string>) | undefined;
}

/** The runs of the parts of one search, joined: in key order, the empty ones left out ({@link KeyRuns}). */
function joinRuns<N extends number | bigint>(answers: readonly { readonly found: boolean; readonly row: N; readonly count: N }[]): KeyRuns<N> {
    const runs = answers.filter((at) => at.found && at.count > 0).map(({ row, count }): KeyRun<N> => ({ row, count }))
        .sort((a, b) => (a.row < b.row ? -1 : a.row > b.row ? 1 : 0));
    return { runs, row: (runs[0] ?? answers[0]!).row };
}

/**
 * Searches a keyed paged source: the query asked of its `seek` once for each
 * run it names ({@link expandKeyQueries}), and every run that holds a match
 * handed back in key order. The one way a paged source is searched — text typed
 * over a composite record's keys starts the keys of each of its sources whose
 * keys are Strings, which no one `seek` can be asked (#2063).
 *
 * @remarks
 * A tracked read, to be called inside a tracked evaluation: every part is asked
 * in one turn, and none is answered until all are, at one snapshot — a source
 * that names its revision and moved between two parts is asked again as it
 * settles.
 *
 * @param keyType - The source's key type
 * @param query - The query, as {@link parseKeyInput} makes it
 * @param source - The source
 * @returns What it found; `none` while any part is pending. A key type with no
 *   key the query can start finds nothing, at row 0
 */
export function seekKeyRuns(keyType: EastTypeValue, query: DatasetKeyQuery, source: KeySeekSource): option<KeyRuns> {
    const parts = expandKeyQueries(keyType, query);
    if (parts.length === 0) return some({ runs: [], row: 0n });
    // One part is one read, of one snapshot by itself.
    const revision = parts.length > 1 ? source.revision : undefined;
    const before = revision?.();
    if (before?.type === "none") return none;
    const answers: ValueTypeOf<SeekRangeType>[] = [];
    for (const part of parts) {
        const at = source.seek(toSeekQuery(part));
        if (at.type === "some") answers.push(at.value);
    }
    if (answers.length < parts.length) return none;
    const after = revision?.();
    if (before !== undefined && (after?.type !== "some" || !equalString(before.value, after.value))) return none;
    return some(joinRuns(answers));
}

/**
 * {@link seekKeyRuns} for a host that searches by request: each part a request
 * of its own, all sent at once. What holds them to one snapshot is the host's —
 * the content hash its requests name.
 *
 * @param keyType - The source's key type
 * @param query - The query, as {@link parseKeyInput} makes it
 * @param find - Finds one part, which names one run
 * @returns What it found
 */
export async function findKeyRuns(
    keyType: EastTypeValue,
    query: DatasetKeyQuery,
    find: (part: DatasetKeyQuery) => Promise<DatasetKeyMatchRange>,
): Promise<KeyRuns<number>> {
    const parts = expandKeyQueries(keyType, query);
    return parts.length === 0 ? { runs: [], row: 0 } : joinRuns(await Promise.all(parts.map(find)));
}

/**
 * A key query as one half-open range over the key's flattened leaves
 * (East's `keyLeaves`), in the `.east` literals a `range` seek takes.
 *
 * @property from - The literals of the leading leaves the range starts at: its
 *   first key is the first at or past them. Empty, the order's start.
 * @property to - The literals of the leading leaves it ends before: its last
 *   key is the last before the first at or past them. `undefined`, the order's
 *   end.
 * @property exact - For a whole key that no literal can end a range at, since
 *   East writes no value after its last leaf: the key, which the range's first
 *   key is, or no key is.
 */
export interface KeyQueryRange {
    readonly from: readonly string[];
    readonly to: readonly string[] | undefined;
    readonly exact?: unknown;
}

/**
 * A key query restated as one half-open range of the key's flattened leaves:
 * the keys {@link findKeyInline} finds for it, as a `range` seek finds them.
 *
 * @remarks
 * What lets a search over a key be asked inside a longer key that the key
 * ends — an index's `{ik, k}`, the range over `k` after the literals of one
 * `ik` — since the key, prefix and fields forms address `ik` alone there.
 *
 * The keys that share some leading values end at the first key past them: the
 * last value raised to the one after it in East's order (a String's with a NUL
 * after it, the next whole number, millisecond or Float, `true` after `false`,
 * a Variant's next case at its least value), and a value that is its type's
 * last dropped, the one before it raised. The keys a prefix starts end at the
 * prefix with its last character raised by code point, the surrogates passed
 * over, so every bound is well-formed text. Keys nothing follows run to the
 * order's end. Every literal written is one East reads back as its value.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param query - The query, as {@link parseKeyInput} makes it
 * @returns The range; `null` where no key matches, as {@link findKeyInline}
 *   finds none: a literal that does not read at its type, or a form the key's
 *   type does not take
 * @throws {Error} When the query's leading parts are exact and East writes no
 *   value after the last of them that it reads back — a DateTime at the last
 *   instant it writes, or a part of a type with no next value to write — naming
 *   the part, since a range of them is searched instead
 */
export function keyQueryRange(keyType: EastTypeValue, query: DatasetKeyQuery): KeyQueryRange | null {
    const leaves = keyLeaves(keyType);
    if ("from" in query || "to" in query) {
        const from = query.from ?? [];
        const to = query.to ?? [];
        if (!readsAt(leaves, from) || !readsAt(leaves, to)) return null;
        return { from: [...from], to: to.length === 0 ? undefined : [...to] };
    }
    if ("key" in query) {
        const parsed = parseFor(keyType)(query.key);
        if (!parsed.success) return null;
        const values = leafValuesOf(keyType, parsed.value);
        const from = printLeaves(leaves, values);
        const end = runEnd(leaves, values);
        // A key with no value after it to write: the first key at or past it is it, or no key is.
        return "past" in end ? { from, to: undefined, exact: parsed.value } : { from, to: end.to };
    }
    const literals = "fields" in query ? query.fields : [];
    const prefix = query.prefix;
    if (keyType.type === "Variant") {
        return variantQueryRange(keyType, literals, prefix);
    }
    if (keyType.type !== "Struct") {
        if (literals.length > 0 || prefix === undefined || keyType.type !== "String") return null;
        return { from: [printString(prefix)], to: optionalLiteral(prefixEnd(prefix)) };
    }
    const fields = keyType.value as { name: string; type: EastTypeValue }[];
    if (literals.length > fields.length) return null;
    // Each leading field read at its own type, then laid out as its leaves.
    const values: unknown[] = [];
    for (let j = 0; j < literals.length; j++) {
        const parsed = parseFor(fields[j]!.type)(literals[j]!);
        if (!parsed.success) return null;
        values.push(...leafValuesOf(fields[j]!.type, parsed.value));
    }
    const leading = printLeaves(leaves, values);
    if (prefix === undefined) return { from: leading, to: exactRunEnd(leaves, values) };
    const nextField = fields[literals.length];
    if (nextField === undefined) return null;
    const isOpt = isOptionStringType(nextField.type);
    if (nextField.type.type !== "String" && !isOpt) return null;
    const after = prefixEnd(prefix);
    const printNext = isOpt
        ? (s: string) => printFor(nextField.type)(some(s) as never)
        : printString;
    return {
        from: [...leading, printNext(prefix)],
        // Every String the prefix starts: the keys end with the leading values'.
        to: after !== undefined ? [...leading, printNext(after)] : exactRunEnd(leaves, values),
    };
}

/**
 * Restates a search query as one or more half-open flattened-leaf ranges —
 * fanning out a bare-text query across every `String`-keyed case of a `Variant`
 * key.
 *
 * @param keyType - The collection's Dict key / Set element type
 * @param query - The query, as {@link parseKeyInput} makes it
 * @returns The ranges in canonical key order, or `null` when no key matches
 */
export function keyQueryRanges(keyType: EastTypeValue, query: DatasetKeyQuery): KeyQueryRange[] | null {
    const expanded = expandKeyQueries(keyType, query);
    if (expanded.length === 0) return null;
    const ranges: KeyQueryRange[] = [];
    for (const part of expanded) {
        const range = keyQueryRange(keyType, part);
        if (range !== null) ranges.push(range);
    }
    return ranges.length > 0 ? ranges : null;
}

/** The upper bound ending all keys of `caseName`: the next case at its least value, or open end if last. */
function nextCaseBound(keyType: EastTypeValue, caseName: string): string[] | undefined {
    const cases = casesInOrder(keyType);
    const idx = cases.findIndex((c) => equalString(c.name, caseName));
    const next = cases[idx + 1];
    if (next === undefined) return undefined;
    const least = leastValue(next.type);
    const lit = least === undefined ? undefined : literalOf(keyType, variant(next.name, least.value));
    if (lit === undefined) {
        throw new Error(`A search of Variant keys in case '${caseName}' ends at the next case '${next.name}', and East writes no least value of '${next.name}' (${next.type.type}): search a range of them instead (from..to)`);
    }
    return [lit];
}

/** Computes a single contiguous {@link KeyQueryRange} for `fields` / `prefix` over a `Variant` key. */
function variantQueryRange(keyType: EastTypeValue, literals: readonly string[], prefix: string | undefined): KeyQueryRange | null {
    const cases = variantKeyCases(keyType);
    if (cases === null) return null;
    if (literals.length === 0) {
        if (prefix === undefined) return null;
        if (isOptionStringType(keyType)) {
            const after = prefixEnd(prefix);
            return {
                from: [printFor(keyType)(some(prefix) as never)],
                to: after !== undefined ? [printFor(keyType)(some(after) as never)] : undefined,
            };
        }
        const stringCases = variantStringCases(keyType);
        if (stringCases.length === 1) {
            return variantQueryRange(keyType, [printString(stringCases[0]!.name)], prefix);
        }
        return null;
    }
    const parsedCase = parseFor(StringType)(literals[0]!);
    if (!parsedCase.success) return null;
    const caseName = parsedCase.value;
    const caseEntry = cases.find((c) => equalString(c.name, caseName));
    if (caseEntry === undefined) return null;
    const rest = literals.slice(1);
    const wrap = (val: unknown): string => printFor(keyType)(variant(caseName, val) as never);

    if (rest.length === 0 && prefix === undefined) {
        const least = leastValue(caseEntry.type);
        const fromLit = least === undefined ? undefined : literalOf(keyType, variant(caseName, least.value));
        if (fromLit === undefined) {
            const idx = cases.findIndex((c) => equalString(c.name, caseName));
            if (idx === 0) return { from: [], to: nextCaseBound(keyType, caseName) };
            throw new Error(`A search of Variant keys in case '${caseName}' needs its least value, and East writes none for ${caseEntry.type.type}: search a range of them instead (from..to)`);
        }
        return { from: [fromLit], to: nextCaseBound(keyType, caseName) };
    }
    if (caseEntry.type.type === "Struct") {
        const innerFields = caseEntry.type.value as { name: string; type: EastTypeValue }[];
        if (rest.length > innerFields.length) return null;
        const innerVals: unknown[] = [];
        for (let j = 0; j < rest.length; j++) {
            const parsed = parseFor(innerFields[j]!.type)(rest[j]!);
            if (!parsed.success) return null;
            innerVals.push(parsed.value);
        }
        const buildStruct = (lead: readonly unknown[]): Record<string, unknown> | undefined => {
            const out: Record<string, unknown> = {};
            for (let j = 0; j < innerFields.length; j++) {
                const field = innerFields[j]!;
                if (j < lead.length) {
                    out[field.name] = lead[j];
                } else {
                    const least = leastValue(field.type);
                    if (least === undefined) return undefined;
                    out[field.name] = least.value;
                }
            }
            return out;
        };
        const endAfterLead = (lead: readonly unknown[]): string[] | undefined => {
            for (let i = lead.length - 1; i >= 0; i--) {
                const after = valueAfter(innerFields[i]!.type, lead[i]);
                if (after === "last") continue;
                if (after !== "unwritable") {
                    const nextStruct = buildStruct([...lead.slice(0, i), after.value]);
                    const lit = nextStruct === undefined ? undefined : literalOf(keyType, variant(caseName, nextStruct));
                    if (lit !== undefined) return [lit];
                }
                throw new Error(`A search of Variant case '${caseName}' ends where '${innerFields[i]!.name}' changes, and East writes no next value for it: search a range of them instead (from..to)`);
            }
            return nextCaseBound(keyType, caseName);
        };
        if (prefix === undefined) {
            const fromStruct = buildStruct(innerVals);
            if (fromStruct === undefined) {
                throw new Error(`A search of Variant case '${caseName}' needs a least value for its trailing fields, and East writes none for one of them: search a range of them instead (from..to)`);
            }
            return { from: [wrap(fromStruct)], to: endAfterLead(innerVals) };
        }
        const prefixField = innerFields[innerVals.length];
        if (prefixField === undefined) return null;
        const opt = isOptionStringType(prefixField.type);
        if (prefixField.type.type !== "String" && !opt) return null;
        const fromPrefixVal: unknown = opt ? some(prefix) : prefix;
        const fromStruct = buildStruct([...innerVals, fromPrefixVal]);
        if (fromStruct === undefined) {
            throw new Error(`A search of Variant case '${caseName}' needs a least value for its trailing fields, and East writes none for one of them: search a range of them instead (from..to)`);
        }
        const after = prefixEnd(prefix);
        let to: string[] | undefined;
        if (after !== undefined) {
            const toStruct = buildStruct([...innerVals, opt ? some(after) : after]);
            if (toStruct === undefined) {
                throw new Error(`A search of Variant case '${caseName}' needs a least value for its trailing fields, and East writes none for one of them: search a range of them instead (from..to)`);
            }
            to = [wrap(toStruct)];
        } else {
            to = endAfterLead(innerVals);
        }
        return { from: [wrap(fromStruct)], to };
    }
    if (rest.length > 0 || prefix === undefined) return null;
    if (caseEntry.type.type === "String") {
        const after = prefixEnd(prefix);
        return {
            from: [wrap(prefix)],
            to: after !== undefined ? [wrap(after)] : nextCaseBound(keyType, caseName),
        };
    }
    if (isOptionStringType(caseEntry.type)) {
        const after = prefixEnd(prefix);
        return {
            from: [wrap(some(prefix))],
            to: after !== undefined ? [wrap(some(after))] : nextCaseBound(keyType, caseName),
        };
    }
    return null;
}

const printString = printFor(StringType);
const compareString = compareFor(StringType);
const equalString = equalFor(StringType);
const MAX_INTEGER = (1n << 63n) - 1n;
const MIN_INTEGER = -(1n << 63n);
/** The last millisecond a JavaScript Date holds. */
const LAST_INSTANT = 8.64e15;

/** Whether each literal reads at its leading leaf's type. */
function readsAt(leaves: readonly KeyLeaf[], literals: readonly string[]): boolean {
    return literals.length <= leaves.length && literals.every((literal, i) => parseFor(leaves[i]!.type)(literal).success);
}

/** A value's leaves at a type, in the order East's `keyLeaves` lists them. */
function leafValuesOf(type: EastTypeValue, value: unknown): unknown[] {
    return keyLeaves(type).map((leaf) => keyLeafAt(value, leaf.path));
}

/** Leading leaves' values as `.east` literals. */
function printLeaves(leaves: readonly KeyLeaf[], values: readonly unknown[]): string[] {
    return values.map((value, i) => printFor(leaves[i]!.type)(value as never));
}

/** A String's literal, or `undefined` for none. */
function optionalLiteral(text: string | undefined): string[] | undefined {
    return text === undefined ? undefined : [printString(text)];
}

/** A value's `.east` literal where East reads it back as the value; `undefined` where it does not. */
function literalOf(type: EastTypeValue, value: unknown): string | undefined {
    const text = printFor(type)(value as never);
    const back = parseFor(type)(text);
    return back.success && compareFor(type)(back.value, value) === 0 ? text : undefined;
}

/**
 * Where the keys whose leading leaves hold `values` end: the first literals
 * every key past them is at or past, or `undefined` where no key is past them;
 * or the leaf (`past`) the value after which East cannot write.
 */
function runEnd(leaves: readonly KeyLeaf[], values: readonly unknown[]): { readonly to: string[] | undefined } | { readonly past: number } {
    for (let i = values.length - 1; i >= 0; i--) {
        const leaf = leaves[i]!;
        const after = valueAfter(leaf.type, values[i]);
        // Its type's last value: the keys end where the value before it changes.
        if (after === "last") continue;
        const literal = after === "unwritable" ? undefined : literalOf(leaf.type, after.value);
        if (literal === undefined) return { past: i };
        return { to: [...printLeaves(leaves, values.slice(0, i)), literal] };
    }
    return { to: undefined };
}

/** {@link runEnd} for leading values a search holds exact, which has no first key to fall back on. */
function exactRunEnd(leaves: readonly KeyLeaf[], values: readonly unknown[]): string[] | undefined {
    const end = runEnd(leaves, values);
    if (!("past" in end)) return end.to;
    const leaf = leaves[end.past]!;
    throw new Error(`A search of keys by their leading parts ends where the last of them changes, and East writes no value after `
        + `${printFor(leaf.type)(values[end.past] as never)} of '${leaf.path.join(".") || "the key"}' (${leaf.type.type}) that it reads back: `
        + `search a range of them instead (from..to)`);
}

/**
 * The String after every String a prefix starts, in East's order, which is by
 * code point: the prefix with its last character's code point one higher, the
 * surrogates passed over, and a last character at the last code point dropped,
 * the one before it raised.
 *
 * @returns The String; `undefined` for a prefix every String past it starts —
 *   an empty one, or one of last code points alone
 */
function prefixEnd(prefix: string): string | undefined {
    const points = [...prefix].map((c) => c.codePointAt(0)!);
    while (points.length > 0) {
        let next = points.pop()! + 1;
        if (next >= 0xD800 && next <= 0xDFFF) next = 0xE000;
        if (next <= 0x10FFFF) return String.fromCodePoint(...points, next);
    }
    return undefined;
}

/** The value after another in East's order: it, none after it (`"last"`), or one no literal of the type can write. */
type ValueAfter = { readonly value: unknown } | "last" | "unwritable";

/** A Variant type's cases, in the order East compares them: by name. */
function casesInOrder(type: EastTypeValue): { name: string; type: EastTypeValue }[] {
    return [...(type.value as { name: string; type: EastTypeValue }[])].sort((a, b) => compareString(a.name, b.name));
}

/**
 * The value just after another in East's order ({@link compareFor}).
 *
 * @remarks
 * Exact for every type East orders by its parts: Null, Boolean, Integer,
 * Float (one step in its bits; -0 before 0, NaN after +Infinity), String (a
 * NUL after it), DateTime (one millisecond), Blob (a zero byte after it), an
 * Array (its element type's least value after it), a Struct (its last part
 * that has one raised, the parts after it at their least) and a Variant (its
 * value's next, else its next case at that case's least). A Set, a Dict and
 * the types no key holds have none written here.
 */
function valueAfter(type: EastTypeValue, value: unknown): ValueAfter {
    switch (type.type) {
        case "Null": return "last";
        case "Boolean": return value ? "last" : { value: true };
        case "Integer": return (value as bigint) >= MAX_INTEGER ? "last" : { value: (value as bigint) + 1n };
        case "Float": return floatAfter(value as number);
        case "String": return { value: `${value as string}\u0000` };
        case "DateTime": {
            const at = (value as Date).getTime() + 1;
            return at > LAST_INSTANT ? "last" : { value: new Date(at) };
        }
        case "Blob": {
            const bytes = value as Uint8Array;
            const next = new Uint8Array(bytes.length + 1);
            next.set(bytes);
            return { value: next };
        }
        case "Array": {
            const least = leastValue(type.value as EastTypeValue);
            return least === undefined ? "unwritable" : { value: [...(value as unknown[]), least.value] };
        }
        case "Struct": {
            const fields = type.value as { name: string; type: EastTypeValue }[];
            const struct = value as Record<string, unknown>;
            for (let i = fields.length - 1; i >= 0; i--) {
                const after = valueAfter(fields[i]!.type, struct[fields[i]!.name]);
                if (after === "last") continue;
                if (after === "unwritable") return after;
                const next: Record<string, unknown> = {};
                for (const [j, field] of fields.entries()) {
                    if (j < i) next[field.name] = struct[field.name];
                    else if (j === i) next[field.name] = after.value;
                    else {
                        const least = leastValue(field.type);
                        if (least === undefined) return "unwritable";
                        next[field.name] = least.value;
                    }
                }
                return { value: next };
            }
            return "last";
        }
        case "Variant": {
            const cases = casesInOrder(type);
            const held = value as variant<string, unknown>;
            const at = cases.findIndex((c) => equalString(c.name, held.type));
            const after = valueAfter(cases[at]!.type, held.value);
            if (after === "unwritable") return after;
            if (after !== "last") return { value: variant(held.type, after.value) };
            const next = cases[at + 1];
            if (next === undefined) return "last";
            const least = leastValue(next.type);
            return least === undefined ? "unwritable" : { value: variant(next.name, least.value) };
        }
        default: return "unwritable";
    }
}

/** The Float after another in East's order: one step in its bits, -0 before 0, NaN after +Infinity and last. */
function floatAfter(x: number): ValueAfter {
    if (Number.isNaN(x)) return "last";
    if (x === Infinity) return { value: NaN };
    if (Object.is(x, -0)) return { value: 0 };
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, x);
    const bits = view.getBigUint64(0);
    // A positive number's next is a step up; a negative one's a step toward zero, which ends at -0.
    view.setBigUint64(0, x > 0 || Object.is(x, 0) ? bits + 1n : bits - 1n);
    return { value: view.getFloat64(0) };
}

/**
 * The least value of a type in East's order, where a literal writes one; a
 * DateTime's, the first instant a Date holds, is before what East writes.
 */
function leastValue(type: EastTypeValue): { readonly value: unknown } | undefined {
    switch (type.type) {
        case "Null": return { value: null };
        case "Boolean": return { value: false };
        case "Integer": return { value: MIN_INTEGER };
        case "Float": return { value: -Infinity };
        case "String": return { value: "" };
        case "Blob": return { value: new Uint8Array(0) };
        case "Array": return { value: [] };
        case "Struct": {
            const least: Record<string, unknown> = {};
            for (const field of type.value as { name: string; type: EastTypeValue }[]) {
                const value = leastValue(field.type);
                if (value === undefined) return undefined;
                least[field.name] = value.value;
            }
            return { value: least };
        }
        case "Variant": {
            const first = casesInOrder(type)[0];
            if (first === undefined) return undefined;
            const value = leastValue(first.type);
            return value === undefined ? undefined : { value: variant(first.name, value.value) };
        }
        default: return undefined;
    }
}
