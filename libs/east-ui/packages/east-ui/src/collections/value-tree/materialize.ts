/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Host-side ValueTree materialize + edit-apply.
 *
 * `nodeOf` / `rebuild` (this module's `index.ts`) are the East-SIDE factory —
 * they build IR from an `Expr` at authoring time, for `ValueTree.Root` inside a
 * UI task. A host consumer (e.g. the e3 extension preview) instead holds a
 * DECODED value + its type, so it needs the same walk HOST-side: over plain JS
 * values, returning plain JS node values.
 *
 * These are runtime type-reflection utilities in the family of east's
 * {@link isFor} / {@link compareFor} / {@link defaultValue}: they accept EITHER
 * an `EastType` or a runtime `EastTypeValue` (normalizing via
 * {@link toEastTypeValue}), and reuse {@link defaultValue} for the zero payloads
 * of inserts / tag switches — no separate host mirror of that logic.
 *
 * Edits are a CONCRETE path walk (the path is a known value here, so there is
 * none of the IR macro's per-shape conditional fan-out): descend struct fields /
 * array indices / dict keys / option `some` / variant tags, then apply the op at
 * the addressed node.
 */

import {
    isVariant,
    toEastTypeValue,
    fromEastTypeValue,
    defaultValue,
    printFor,
    parseFor,
    compareFor,
    SortedMap,
    variant,
    some,
    none,
    type EastType,
    type EastTypeValue,
    type ValueTypeOf,
} from '@elaraai/east';
import { formatDateTime, tokenizeDateTimeFormat } from '@elaraai/east/internal';
import { humanize } from './flatten.js';
import type { ValueTreeNodeType, ValueTreeLeafType, ValueTreeStepType } from './types.js';

/** Decoded JS value of a materialized node. */
export type ValueTreeNodeValue = ValueTypeOf<typeof ValueTreeNodeType>;
/** Decoded JS value of a primitive leaf. */
export type ValueTreeLeafValue = ValueTypeOf<typeof ValueTreeLeafType>;
/** Decoded JS value of one path step. */
export type ValueTreeStepValue = ValueTypeOf<typeof ValueTreeStepType>;

/** One structural edit reported by the ValueTree renderer's callbacks. */
export type ValueTreeEditOp =
    | { kind: 'edit'; leaf: ValueTreeLeafValue }
    | { kind: 'insert' }
    | { kind: 'remove' }
    | { kind: 'tag'; tag: string };

const MAX_DEPTH = 24;
// The node budget guards runaway materialization, but must comfortably
// exceed anything the inline preview's byte gate admits — an exhausted
// budget degrades rows to opaque leaves, so a low cap silently truncates
// mid-list while the value itself is small.
const MAX_NODES = 500_000;
const MAX_PRINT = 200;
/** Longest Blob printed whole in hex before summarizing its byte count. */
const MAX_BLOB_HEX = 8;
/** Byte prefix kept when summarizing a longer Blob. */
const BLOB_PREVIEW_BYTES = 4;

const KEY_DATE = tokenizeDateTimeFormat('YYYY-MM-DD');
const KEY_DATE_HM = tokenizeDateTimeFormat('YYYY-MM-DD HH:mm');
const KEY_DATE_HMS = tokenizeDateTimeFormat('YYYY-MM-DD HH:mm:ss');
const KEY_DATE_HMS_MS = tokenizeDateTimeFormat('YYYY-MM-DD HH:mm:ss.SSS');

/** Scalar East key types: single primitive identifiers (not composite). */
const SCALAR_KEY_TYPES = new Set(['Null', 'Boolean', 'Integer', 'Float', 'String', 'DateTime']);

/**
 * Whether a key type is composite (Variant, Option, Struct, collection, Blob, Vector, Matrix, Recursive)
 * rather than a single scalar identifier (`String`, `Integer`, `Float`, `Boolean`, `DateTime`, `Null`).
 *
 * @param type - The key's East type (`EastType` or runtime `EastTypeValue`)
 * @returns `true` when the key type is complex / composite
 */
export function isComplexKeyType(type: EastType | EastTypeValue): boolean {
    return !SCALAR_KEY_TYPES.has(asTypeValue(type).type);
}

/** Options for {@link formatKeyLabel}. */
export interface FormatKeyLabelOptions {
    /** Separator between Struct fields (default: `", "`; ValueTree passes `" · "`). */
    readonly structSeparator?: string | undefined;
}

/** A field/case list entry of a Struct/Variant `EastTypeValue`. */
interface NamedType { name: string; type: EastTypeValue; }
/** A decoded variant value (also the option / EastTypeValue shape). */
interface VariantValue { type: string; value: unknown; }

/** Normalize `EastType | EastTypeValue` to an `EastTypeValue` (the `isFor`
 *  pattern) — a type-value is already a variant; a type object is converted. */
function asTypeValue(type: EastType | EastTypeValue): EastTypeValue {
    return isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
}

function clampPrint(s: string): string {
    return s.length > MAX_PRINT ? `${s.slice(0, MAX_PRINT)}…` : s;
}

/** East-canonical print with a non-throwing fallback to the kind marker. */
function printEast(tv: EastTypeValue, value: unknown): string {
    try {
        return clampPrint(printFor(fromEastTypeValue(tv))(value as never));
    } catch {
        return `[${tv.type}]`;
    }
}

/** Concise UTC DateTime for key display: omits zero time-of-day parts. */
function formatKeyDateTime(tv: EastTypeValue, d: Date): string {
    if (!(d instanceof Date) || !Number.isFinite(d.getTime())) return printEast(tv, d);
    const h = d.getUTCHours();
    const m = d.getUTCMinutes();
    const s = d.getUTCSeconds();
    const ms = d.getUTCMilliseconds();
    const tokens = ms !== 0 ? KEY_DATE_HMS_MS : s !== 0 ? KEY_DATE_HMS : (h !== 0 || m !== 0) ? KEY_DATE_HM : KEY_DATE;
    return formatDateTime(d, tokens);
}

/** Lowercase hex of a byte slice (`0x010aff`). */
function bytesHex(bytes: Uint8Array, limit: number): string {
    let out = '0x';
    const end = Math.min(bytes.length, limit);
    for (let i = 0; i < end; i++) out += bytes[i]!.toString(16).padStart(2, '0');
    return out;
}

/** Joins formatted collection items with `", "`, stopping once length exceeds `MAX_PRINT`. */
function joinBounded(items: Iterable<string>): string | undefined {
    const parts: string[] = [];
    let len = 0;
    for (const part of items) {
        if (len > MAX_PRINT) {
            parts.push('…');
            break;
        }
        len += (parts.length > 0 ? 2 : 0) + part.length;
        parts.push(part);
    }
    return parts.length === 0 ? undefined : parts.join(', ');
}

/** Lazily yields formatted parts for an iterable without pre-allocating O(N) arrays. */
function* mapParts<T>(items: Iterable<T>, fmt: (item: T) => string): Iterable<string> {
    for (const item of items) yield fmt(item);
}

/** One part of a human-readable key label; `undefined` means absent inside a composite. */
function formatKeyPart(
    tv: EastTypeValue,
    value: unknown,
    sep: string,
    depth: number,
    recs: Map<bigint, EastTypeValue>,
): string | undefined {
    if (depth > MAX_DEPTH) return '…';
    switch (tv.type) {
        case 'Null':
            return undefined;
        case 'String': {
            const s = value as string;
            return s === '' ? undefined : s;
        }
        case 'Integer':
            return String(value as bigint);
        case 'Float': {
            const n = value as number;
            return Object.is(n, -0) ? '0' : String(n);
        }
        case 'Boolean':
            return (value as boolean) ? 'true' : 'false';
        case 'DateTime':
            return formatKeyDateTime(tv, value as Date);
        case 'Blob': {
            const bytes = value as Uint8Array;
            if (bytes.length <= MAX_BLOB_HEX) return bytesHex(bytes, bytes.length);
            return `${bytesHex(bytes, BLOB_PREVIEW_BYTES)}… (${bytes.length} bytes)`;
        }
        case 'Struct': {
            const fields = tv.value as NamedType[];
            const obj = value as Record<string, unknown>;
            const parts: string[] = [];
            let len = 0;
            for (const f of fields) {
                if (len > MAX_PRINT) {
                    parts.push('…');
                    break;
                }
                const part = formatKeyPart(f.type, obj[f.name], sep, depth + 1, recs);
                if (part !== undefined) {
                    len += (parts.length > 0 ? sep.length : 0) + part.length;
                    parts.push(part);
                }
            }
            return parts.length === 0 ? undefined : parts.join(sep);
        }
        case 'Variant': {
            const vv = value as VariantValue;
            if (isOptionTV(tv)) {
                return vv.type === 'some' ? formatKeyPart(someType(tv), vv.value, sep, depth + 1, recs) : undefined;
            }
            const tag = humanize(vv.type);
            const ct = (tv.value as NamedType[]).find(c => c.name === vv.type)?.type;
            if (ct === undefined || ct.type === 'Null') return tag === '' ? undefined : tag;
            const inner = formatKeyPart(ct, vv.value, sep, depth + 1, recs);
            if (tag === '') return inner;
            return inner === undefined ? tag : `${tag}: ${inner}`;
        }
        case 'Array': {
            const elem = elemType(tv);
            return joinBounded(mapParts(value as unknown[], x => formatKeyPart(elem, x, sep, depth + 1, recs) ?? '—'));
        }
        case 'Set': {
            const elem = elemType(tv);
            return joinBounded(mapParts(value as Set<unknown>, x => formatKeyPart(elem, x, sep, depth + 1, recs) ?? '—'));
        }
        case 'Dict': {
            const kt = dictKeyType(tv);
            const vt = dictValueType(tv);
            return joinBounded(mapParts(value as Map<unknown, unknown>, ([k, v]) => {
                const kl = formatKeyPart(kt, k, sep, depth + 1, recs) ?? '—';
                const vl = formatKeyPart(vt, v, sep, depth + 1, recs) ?? '—';
                return `${kl}: ${vl}`;
            }));
        }
        case 'Vector': {
            const elem = elemType(tv);
            const vec = value as Float64Array | BigInt64Array | Uint8ClampedArray;
            return joinBounded(mapParts(vec as Iterable<number | bigint>, x => {
                if (elem.type === 'Boolean') return x !== 0 ? 'true' : 'false';
                if (elem.type === 'Float') return Object.is(x, -0) ? '0' : String(x);
                return String(x);
            }));
        }
        case 'Matrix': {
            const m = value as { rows?: number; cols?: number };
            if (typeof m.rows === 'number' && typeof m.cols === 'number') return `${m.rows}×${m.cols} matrix`;
            return printEast(tv, value);
        }
        case 'Recursive': {
            const rec = tv.value as { type: 'wrapper'; value: { id: bigint; inner: EastTypeValue } } | { type: 'ref'; value: bigint };
            if (rec.type === 'wrapper') {
                const next = new Map(recs);
                next.set(rec.value.id, rec.value.inner);
                return formatKeyPart(rec.value.inner, value, sep, depth + 1, next);
            }
            const target = recs.get(rec.value);
            return target === undefined ? printEast(tv, value) : formatKeyPart(target, value, sep, depth + 1, recs);
        }
        default:
            return printEast(tv, value);
    }
}

/**
 * Human-readable display label for any East key — PRESENTATION ONLY, never identity
 * (labels can collide; canonical `printFor` text carries round-trippable identity).
 *
 * - `String` stays verbatim (unquoted); `Integer` / `Float` / `Boolean` print cleanly.
 * - `Null` prints `—` standalone and omits itself inside composites.
 * - `DateTime` drops trailing zero time parts (`YYYY-MM-DD`, `YYYY-MM-DD HH:mm`, …).
 * - `Option` unwraps `some` and omits `none` inside composites (`—` standalone).
 * - `Variant` humanizes its tag (`Finishing`, `Hall: H100`, `Hall` for `.hall .none`).
 * - `Struct` joins its non-empty field labels with `structSeparator` (default `", "`).
 * - Collections (`Array`, `Set`, `Dict`), `Vector`, `Matrix`, `Blob` and `Recursive` format concisely without raw `.east` syntax.
 *
 * @param type - The key's East type (an `EastType` or a runtime `EastTypeValue`)
 * @param key - The decoded key value
 * @param options - Formatting options (e.g. `structSeparator`)
 * @returns The display label
 */
export function formatKeyLabel(type: EastType | EastTypeValue, key: unknown, options?: FormatKeyLabelOptions): string {
    const tv = asTypeValue(type);
    if (tv.type === 'String') return clampPrint(key as string);
    const sep = options?.structSeparator ?? ', ';
    return clampPrint(formatKeyPart(tv, key, sep, 0, new Map()) ?? '—');
}

/**
 * Display label for a ValueTree dict entry key — PRESENTATION ONLY, never identity
 * (labels can collide; the entry's `key` carries the canonical text the
 * path steps round-trip). Struct keys join their field labels with `" · "`
 * (matching struct value summaries), and every other key type follows
 * {@link formatKeyLabel}.
 *
 * @param type - The key's East type (an `EastType` or a runtime `EastTypeValue`)
 * @param key - The decoded key value
 * @returns The display label
 */
export function dictKeyLabel(type: EastType | EastTypeValue, key: unknown): string {
    return formatKeyLabel(type, key, { structSeparator: ' · ' });
}

/** Kind-aware summary for the read-only `opaque` node kinds. */
function opaqueSummary(tv: EastTypeValue, value: unknown): string {
    switch (tv.type) {
        case 'Set': return `Set · ${(value as Set<unknown>).size} items`;
        case 'Blob': return `Blob · ${(value as Uint8Array).length} bytes`;
        case 'Vector': return `Vector · ${(value as { length: number }).length} values`;
        case 'Matrix': {
            const m = value as { rows?: number; cols?: number };
            return typeof m.rows === 'number' && typeof m.cols === 'number' ? `Matrix · ${m.rows}×${m.cols}` : 'Matrix';
        }
        case 'Ref': return 'Ref';
        case 'Function':
        case 'AsyncFunction': return 'Function';
        default: return printEast(tv, value);
    }
}

/** True for a Variant type-value whose cases are exactly `some` + `none: Null`. */
function isOptionTV(tv: EastTypeValue): boolean {
    if (tv.type !== 'Variant') return false;
    const cases = tv.value as NamedType[];
    return cases.length === 2 && cases.some(c => c.name === 'some') && cases.some(c => c.name === 'none' && c.type.type === 'Null');
}

const someType = (tv: EastTypeValue): EastTypeValue => (tv.value as NamedType[]).find(c => c.name === 'some')!.type;
const caseType = (tv: EastTypeValue, tag: string): EastTypeValue => (tv.value as NamedType[]).find(c => c.name === tag)!.type;
const fieldType = (tv: EastTypeValue, name: string): EastTypeValue => (tv.value as NamedType[]).find(f => f.name === name)!.type;
const elemType = (tv: EastTypeValue): EastTypeValue => tv.value as EastTypeValue;
const dictValueType = (tv: EastTypeValue): EastTypeValue => (tv.value as { key: EastTypeValue; value: EastTypeValue }).value;
const dictKeyType = (tv: EastTypeValue): EastTypeValue => (tv.value as { key: EastTypeValue; value: EastTypeValue }).key;

const leafNode = (l: ValueTreeLeafValue): ValueTreeNodeValue => variant('leaf', l) as unknown as ValueTreeNodeValue;
const opaqueNode = (s: string): ValueTreeNodeValue => variant('opaque', s) as unknown as ValueTreeNodeValue;

// ── Materialize ─────────────────────────────────────────────────────────────

/** Honest label for a node the materializer will not descend into —
 *  cheap counts for composites (never a whole-value print, the budget is
 *  exhausted precisely when the value is big), scalars printed as usual. */
function truncatedSummary(tv: EastTypeValue, value: unknown): string {
    switch (tv.type) {
        case 'Struct': return `${(tv.value as NamedType[]).length} fields · truncated`;
        case 'Array': return `${(value as unknown[]).length} items · truncated`;
        case 'Dict': return `${(value as Map<unknown, unknown>).size} entries · truncated`;
        case 'Variant': return `${(value as VariantValue).type} · truncated`;
        default: return opaqueSummary(tv, value);
    }
}

function nodeOf(tv: EastTypeValue, value: unknown, depth: number, state: { budget: number }): ValueTreeNodeValue {
    state.budget -= 1;
    if (depth > MAX_DEPTH || state.budget <= 0) {
        return opaqueNode(truncatedSummary(tv, value));
    }
    switch (tv.type) {
        case 'Null': return leafNode(variant('null', null) as unknown as ValueTreeLeafValue);
        case 'Boolean': return leafNode(variant('boolean', value as boolean) as unknown as ValueTreeLeafValue);
        case 'Integer': return leafNode(variant('integer', value as bigint) as unknown as ValueTreeLeafValue);
        case 'Float': return leafNode(variant('float', value as number) as unknown as ValueTreeLeafValue);
        case 'String': return leafNode(variant('string', value as string) as unknown as ValueTreeLeafValue);
        case 'DateTime': return leafNode(variant('datetime', value as Date) as unknown as ValueTreeLeafValue);

        case 'Struct': {
            const fields = tv.value as NamedType[];
            const obj = value as Record<string, unknown>;
            return variant('struct', {
                fields: fields.map(f => ({ name: f.name, node: nodeOf(f.type, obj[f.name], depth, state) })),
            }) as unknown as ValueTreeNodeValue;
        }
        case 'Array': {
            const elem = elemType(tv);
            return variant('array', {
                items: (value as unknown[]).map(x => nodeOf(elem, x, depth, state)),
            }) as unknown as ValueTreeNodeValue;
        }
        case 'Dict': {
            const vt = dictValueType(tv);
            const kt = dictKeyType(tv);
            const editable = kt.type === 'String';
            // `key` is identity (unclamped canonical print, parsed back by
            // the edit-appliers); `label` is presentation.
            const printKey = editable ? null : printFor(fromEastTypeValue(kt));
            const entries = Array.from((value as Map<unknown, unknown>).entries()).map(([k, v]) => ({
                key: printKey === null ? (k as string) : printKey(k as never),
                label: printKey === null ? (k as string) : dictKeyLabel(kt, k),
                node: nodeOf(vt, v, depth, state),
            }));
            return variant('dict', { entries, editable }) as unknown as ValueTreeNodeValue;
        }
        case 'Variant': {
            const vv = value as VariantValue;
            if (isOptionTV(tv)) {
                return variant('option', {
                    value: vv.type === 'some' ? some(nodeOf(someType(tv), vv.value, depth, state)) : none,
                }) as unknown as ValueTreeNodeValue;
            }
            const tags = (tv.value as NamedType[]).map(c => c.name);
            const ct = (tv.value as NamedType[]).find(c => c.name === vv.type);
            const payload = ct ? nodeOf(ct.type, vv.value, depth, state) : opaqueNode(clampPrint(vv.type));
            return variant('variant', { tag: vv.type, tags, value: payload }) as unknown as ValueTreeNodeValue;
        }

        default:
            // Set, Blob, Vector, Matrix, Ref, Function, Recursive, Never — read-only.
            return opaqueNode(opaqueSummary(tv, value));
    }
}

/**
 * Materialize a decoded East value into a {@link ValueTreeNodeValue}.
 *
 * @param type - The value's East type (an `EastType` or a runtime `EastTypeValue`)
 * @param value - The decoded JS value
 * @returns The materialized root node the ValueTree renderer consumes
 */
export function materialize(type: EastType | EastTypeValue, value: unknown): ValueTreeNodeValue {
    return nodeOf(asTypeValue(type), value, 0, { budget: MAX_NODES });
}

// ── Edit application ────────────────────────────────────────────────────────

/** The zero payload for an inserted element / switched case — reuses east's
 *  {@link defaultValue} (option → `none`), the SAME source the East-side
 *  rebuild uses. */
function zeroFor(tv: EastTypeValue): unknown {
    return defaultValue(fromEastTypeValue(tv));
}

/** The primitive payload carried by a leaf edit (`variant(kind, payload)`). */
function leafPayload(l: ValueTreeLeafValue): unknown {
    return (l as unknown as { value: unknown }).value;
}

function apply(tv: EastTypeValue, value: unknown, path: ValueTreeStepValue[], i: number, op: ValueTreeEditOp): unknown {
    // Path exhausted → the op acts on THIS node.
    if (i >= path.length) {
        if (op.kind === 'edit') return leafPayload(op.leaf);
        if (op.kind === 'tag') {
            if (isOptionTV(tv)) return op.tag === 'some' ? some(zeroFor(someType(tv))) : none;
            return variant(op.tag, zeroFor(caseType(tv, op.tag)));
        }
        return value;
    }

    const step = path[i] as unknown as VariantValue;
    const last = i === path.length - 1;

    switch (step.type) {
        case 'field': {
            const name = step.value as string;
            const obj = value as Record<string, unknown>;
            return { ...obj, [name]: apply(fieldType(tv, name), obj[name], path, i + 1, op) };
        }
        case 'index': {
            const idx = Number(step.value as bigint);
            const arr = value as unknown[];
            if (last && op.kind === 'remove') return arr.filter((_, j) => j !== idx);
            return arr.map((x, j) => (j === idx ? apply(elemType(tv), x, path, i + 1, op) : x));
        }
        case 'append': {
            // Terminal array insert.
            return [...(value as unknown[]), zeroFor(elemType(tv))];
        }
        case 'key': {
            const kt = dictKeyType(tv);
            const text = step.value as string;
            // The step carries the key's canonical print (string keys are
            // their own text) — parse it back to the key VALUE and address
            // the entry with east's own key semantics, never the label.
            let k: unknown = text;
            if (kt.type !== 'String') {
                const parsed = parseFor(fromEastTypeValue(kt))(text);
                if (!parsed.success) {
                    throw new Error(`ValueTree: dict key step ${JSON.stringify(text)} is not the canonical print of a ${kt.type} key: ${parsed.error}`);
                }
                k = parsed.value;
            }
            // Copy as a SortedMap keyed by the type's comparator — keyed
            // ops resolve by VALUE (struct/date keys included), and the
            // result stays a canonical East dict container for re-encoding.
            const cmp = compareFor(fromEastTypeValue(kt)) as (a: unknown, b: unknown) => number;
            const map = new SortedMap((value as Map<unknown, unknown>).entries(), cmp);
            if (last && op.kind === 'insert') { map.set(k, zeroFor(dictValueType(tv))); return map; }
            if (last && op.kind === 'remove') { map.delete(k); return map; }
            if (!map.has(k)) {
                throw new Error(`ValueTree: no dict entry for key step ${JSON.stringify(text)}`);
            }
            map.set(k, apply(dictValueType(tv), map.get(k), path, i + 1, op));
            return map;
        }
        case 'some': {
            return some(apply(someType(tv), (value as VariantValue).value, path, i + 1, op));
        }
        case 'tag': {
            const vv = value as VariantValue;
            return variant(vv.type, apply(caseType(tv, vv.type), vv.value, path, i + 1, op));
        }
        default:
            return value;
    }
}

/**
 * Apply one ValueTree edit to a decoded East value, returning a NEW value
 * (immutable along the touched path). The write-side mirror of
 * {@link materialize} — the host reconciles by re-materializing the result.
 *
 * @param type - The value's East type (`EastType` or runtime `EastTypeValue`)
 * @param value - The current decoded value
 * @param path - The node path the renderer reported
 * @param op - The structural edit (leaf edit / insert / remove / tag switch)
 * @returns The new decoded value
 */
export function applyEdit(
    type: EastType | EastTypeValue,
    value: unknown,
    path: ValueTreeStepValue[],
    op: ValueTreeEditOp,
): unknown {
    return apply(asTypeValue(type), value, path, 0, op);
}
