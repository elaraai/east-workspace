/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { compareFor } from "../comparison.js";
import { SortedMap } from "../containers/sortedmap.js";
import { SortedSet } from "../containers/sortedset.js";
import { EastTypeValueType, toEastTypeValue, type EastTypeValue } from "../type_of_type.js";
import type { EastType, ValueTypeOf } from "../types.js";
import { markFrozen } from "../frozen.js";
import { isVariant, variant } from "../containers/variant.js";
import { printFor } from "./east.js";
import { ref } from "../containers/ref.js";
import { matrix } from "../containers/matrix.js";

const printTypeValue = printFor(EastTypeValueType) as (type: EastTypeValue) => string;

/**
 * Encodes a JSON Pointer component according to RFC 6901.
 *
 * @param component - The path component to encode
 * @returns The encoded component with ~ and / escaped
 *
 * @remarks
 * Per RFC 6901, '~' is encoded as '~0' and '/' is encoded as '~1'.
 * The order matters: we must escape '~' first to avoid double-escaping.
 */
function _encodeJSONPointerComponent(component: string): string {
  return component.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Per-walk state for recursive types while an encoder is built.
 *
 * @remarks
 * `fns` holds each wrapper's encoder so a back-reference reuses it; `scope`
 * holds each wrapper's inner type so {@link jsonFlatOptionPayload} can judge
 * an Option whose payload is a back-reference.
 */
type JSONEncodeTypeContext = {
  fns: Map<bigint, (value: any, ctx?: JSONEncodeValueContext) => unknown>;
  scope: Map<bigint, EastTypeValue>;
};

/**
 * Value-level context for tracking seen mutable containers during JSON encoding.
 *
 * @remarks
 * Tracks mutable containers (Array, Set, Dict) and their path arrays for generating relative references.
 */
type JSONEncodeValueContext = {
  refs: Map<any, string[]>;  // Mutable container -> path array
  currentPath: string[];     // Current position in JSON structure
};

/** Per-walk state for recursive types while a decoder is built — the decoding twin of {@link JSONEncodeTypeContext}. */
type JSONDecodeTypeContext = {
  fns: Map<bigint, (json: any, ctx?: JSONDecodeValueContext) => any>;
  scope: Map<bigint, EastTypeValue>;
};

/**
 * Value-level context for tracking decoded mutable containers during JSON decoding.
 *
 * @remarks
 * Maps path arrays to decoded mutable containers (Array, Set, Dict) for resolving references.
 * Containers are added to the map BEFORE their contents are populated to handle circular references.
 */
type JSONDecodeValueContext = {
  refs: Map<string, any>;  // Stringified path -> decoded mutable container
  currentPath: string[];   // Current position during traversal
};

class JSONDecodeError extends Error {
  constructor(message: string, public path: string = '') {
    super(message);
    this.name = "JSONDecodeError";
  }
}

/**
 * Find the length of the common prefix between two path arrays.
 */
function _commonPrefixLength(a: string[], b: string[]): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) {
    i++;
  }
  return i;
}

/**
 * Compute a relative JSON Pointer reference from currentPath to targetPath.
 * Returns a string like "2#foo/bar" (up 2 levels, then follow foo/bar)
 * or "1#" (up 1 level, no remaining path).
 */
function encodeRelativeRef(currentPath: string[], targetPath: string[]): string {
  const commonLen = _commonPrefixLength(currentPath, targetPath);
  const upLevels = currentPath.length - commonLen;
  const remaining = targetPath.slice(commonLen);

  if (remaining.length === 0) {
    return `${upLevels}#`;
  }

  // Escape each component according to RFC 6901
  const escapedRemaining = remaining.map(_encodeJSONPointerComponent).join('/');
  return `${upLevels}#${escapedRemaining}`;
}

/**
 * Decode a relative JSON Pointer reference and return the target path array.
 * Input like "2#foo/bar" returns the target path array.
 * Input like "1#" returns the target path array.
 */
function _decodeRelativeRef(refStr: string, currentPath: string[]): string[] {
  const hashIdx = refStr.indexOf('#');
  if (hashIdx === -1) {
    throw new Error(`Invalid relative JSON Pointer reference: ${refStr}`);
  }

  const upLevelStr = refStr.substring(0, hashIdx);
  const remainingStr = refStr.substring(hashIdx + 1);

  let upLevels: number;
  try {
    upLevels = parseInt(upLevelStr);
  } catch {
    throw new Error(`Invalid relative JSON Pointer reference: ${refStr}`);
  }

  if (upLevels < 0 || upLevels > currentPath.length) {
    throw new Error(`Invalid relative JSON Pointer reference: going up ${upLevels} levels from depth ${currentPath.length}`);
  }

  // Build target path
  const targetPath = currentPath.slice(0, currentPath.length - upLevels);

  // Add remaining components if any
  if (remainingStr.length > 0) {
    const components = remainingStr.split('/');
    for (const component of components) {
      // Decode RFC 6901 escaping
      const unescaped = component.replace(/~1/g, '/').replace(/~0/g, '~');
      targetPath.push(unescaped);
    }
  }

  return targetPath;
}

/**
 * Decode a RFC 6901 JSON Pointer component.
 */
function _decodeJSONPointerComponent(component: string): string {
  return component.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Whether `type` is the exact Option shape — `Variant{ none: Null, some: T }`. */
function isOptionTypeValue(type: EastTypeValue): boolean {
  if (type.type !== "Variant") return false;
  const cases = type.value as { name: string; type: EastTypeValue }[];
  return cases.length === 2
    && cases[0]!.name === "none" && cases[0]!.type.type === "Null"
    && cases[1]!.name === "some";
}

/**
 * The payload type of an Option that East JSON encodes flat, or `null`.
 *
 * @internal Not an authoring API — `printJson`, `parseJson`, `Json.next` and
 * the schema pair apply the rule on their own. It is exported only so the
 * east-node-std reader applies the same function as the codec and the schema
 * here (east-c carries the same rule for itself and python), rather than a
 * copy that could drift.
 *
 * @param type - The type at this position of the document
 * @param scope - Every enclosing `Recursive` wrapper's inner type by id, for
 * a payload that is a back-reference into one of them
 * @returns The `some` payload's type when `Option<T>` encodes as `null` or as
 * `T`'s own encoding; `null` when `type` is not an Option, or when its payload
 * keeps the tagged form
 * @throws {Error} When the payload is a back-reference `scope` does not resolve
 *
 * @remarks
 * East JSON encodes `Option<T>` as `null` for `none` and as the encoding of
 * `T` for `some` whenever the encoding of `T` can never itself be `null` —
 * every decode knows `T` at its position, so `null` then has one reading.
 * The only encodings that can be `null` are `Null`'s and a flat Option's, so
 * those two payloads keep the tagged `{"type": …, "value": …}` form: that is
 * what keeps `some(none)` distinct from `none`, and `some(null)` from `none`.
 * A `Recursive` payload is judged by what it wraps — a wrapper by its inner
 * type, a back-reference by the inner type of the wrapper it names — so the
 * `next: Option<self>` of a linked list is flat like the struct it refers to.
 * The rule is a total function of the type, the same on every runtime, with
 * no option, mode or policy.
 */
export function jsonFlatOptionPayload(
  type: EastTypeValue,
  scope?: ReadonlyMap<bigint, EastTypeValue>,
): EastTypeValue | null {
  if (!isOptionTypeValue(type)) return null;
  const payload = (type.value as { name: string; type: EastTypeValue }[])[1]!.type;
  // Look through Recursive to the type actually encoded there. Each scope is
  // entered once, so a wrapper that only refers back to itself — a type with
  // no values — cannot loop.
  let inner = payload;
  const entered = new Set<bigint>();
  while (inner.type === "Recursive") {
    const rec = inner.value as { type: "wrapper" | "ref"; value: any };
    const id = rec.type === "wrapper" ? (rec.value.id as bigint) : (rec.value as bigint);
    if (entered.has(id)) break;
    entered.add(id);
    if (rec.type === "wrapper") {
      inner = rec.value.inner as EastTypeValue;
    } else {
      const resolved = scope?.get(id);
      if (resolved === undefined) {
        throw new Error(`jsonFlatOptionPayload: unresolved recursive reference ${id}`);
      }
      inner = resolved;
    }
  }
  if (inner.type === "Null" || isOptionTypeValue(inner)) return null;
  return payload;
}

/**
 * The first and last instants a DateTime holds on every runtime, in epoch
 * milliseconds: `0001-01-01T00:00:00.000Z` and `9999-12-31T23:59:59.999Z`.
 * Python's `datetime` starts at year 1, so an instant outside them has no
 * value there.
 */
const DATETIME_MIN_MS = -62_135_596_800_000;
const DATETIME_MAX_MS = 253_402_300_799_999;

/** `n` ASCII digits of `text` at `at`, as a number; -1 when any is not one — never a Unicode digit class. */
function asciiDigits(text: string, at: number, n: number): number {
  let value = 0;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(at + i);
    if (!(c >= 0x30 && c <= 0x39)) return -1;
    value = value * 10 + (c - 0x30);
  }
  return value;
}

/** Days from 1970-01-01 to a proleptic Gregorian date — Howard Hinnant's days_from_civil, as east-c computes it. */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.trunc((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.trunc((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.trunc(yoe / 4) - Math.trunc(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Reads RFC 3339 date-time text as epoch milliseconds.
 *
 * @internal Not an authoring API — `parseJson`, `decodeJSONFor` and the
 * strict reader apply it on their own. It is exported only so the east-node-std
 * reader parses a DateTime with the same function as the codec, rather than a
 * copy that could drift; east-c carries the same parser for itself and python.
 *
 * @param text - The contents of the JSON string
 * @returns The instant in epoch milliseconds, or the first fault found, in
 * this order: `"shape"` when the text is not RFC 3339's `date-time`
 * production; `"field"` when a field or the offset is out of its bounds, or a
 * `:60` is not at 23:59 UTC; `"calendar"` when the written month has no such
 * day; `"range"` when the instant falls outside `0001-01-01T00:00:00.000Z` to
 * `9999-12-31T23:59:59.999Z`
 *
 * @remarks
 * This is the `date-time` that JSON Schema's `format: "date-time"` names
 * (RFC 3339 §5.6), which is what `jsonSchemaFor` publishes for a DateTime: a
 * `T` or `t`, any number of fractional digits, and `Z`, `z` or a `±HH:MM`
 * offset, written in ASCII digits and nothing else. The offset is applied, so
 * the instant is UTC. Fractional digits past the third are dropped — the
 * floor, so nothing carries into the next second. A leap second reads as the
 * Unix time its fields add up to, so `23:59:60.500Z` is `00:00:00.500Z` of the
 * next day. Whether the written day exists is judged on the written date: an
 * offset cannot make 30 February real.
 */
export function jsonParseDateTime(
  text: string,
  allowMissingOffset: boolean = false,
): number | "shape" | "field" | "calendar" | "range" {
  // YYYY-MM-DD, then T or t, then HH:MM:SS.
  const year = asciiDigits(text, 0, 4);
  const month = asciiDigits(text, 5, 2);
  const day = asciiDigits(text, 8, 2);
  const hour = asciiDigits(text, 11, 2);
  const minute = asciiDigits(text, 14, 2);
  const second = asciiDigits(text, 17, 2);
  const t = text[10];
  if (year < 0 || text[4] !== "-" || month < 0 || text[7] !== "-" || day < 0
      || (t !== "T" && t !== "t") || hour < 0 || text[13] !== ":" || minute < 0
      || text[16] !== ":" || second < 0) {
    return "shape";
  }

  // An optional fraction of at least one digit, of which three are kept.
  let at = 19;
  let millis = 0;
  if (text[at] === ".") {
    const first = ++at;
    while (asciiDigits(text, at, 1) >= 0) {
      if (at - first < 3) millis = millis * 10 + (text.charCodeAt(at) - 0x30);
      at++;
    }
    const digits = at - first;
    if (digits === 0) return "shape";
    for (let i = digits; i < 3; i++) millis *= 10;
  }

  // Z, z, or ±HH:MM — and nothing after it (or end of string when
  // allowMissingOffset is set for CSV, which encodes UTC without a suffix).
  let sign = 0;
  let offsetHours = 0;
  let offsetMinutes = 0;
  const z = text[at];
  if (z === "Z" || z === "z") {
    at += 1;
  } else if (z === "+" || z === "-") {
    sign = z === "-" ? -1 : 1;
    offsetHours = asciiDigits(text, at + 1, 2);
    offsetMinutes = asciiDigits(text, at + 4, 2);
    if (offsetHours < 0 || text[at + 3] !== ":" || offsetMinutes < 0) return "shape";
    at += 6;
  } else if (allowMissingOffset && at === text.length) {
    // Timezone-less ISO 8601 defaults to UTC (+00:00).
  } else {
    return "shape";
  }
  if (at !== text.length) return "shape";

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59
      || second > 60 || offsetHours > 23 || offsetMinutes > 59) {
    return "field";
  }
  const offset = sign * (offsetHours * 60 + offsetMinutes);
  // RFC 3339 §5.7: a leap second is 23:59:60 in UTC, whatever the offset.
  if (second === 60 && (((hour * 60 + minute - offset) % 1440) + 1440) % 1440 !== 23 * 60 + 59) {
    return "field";
  }
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  if (day > daysInMonth) return "calendar";

  const ms = daysFromCivil(year, month, day) * 86_400_000
    + (hour * 3600 + minute * 60 + second) * 1000 + millis
    - offset * 60_000;
  if (ms < DATETIME_MIN_MS || ms > DATETIME_MAX_MS) return "range";
  return ms;
}

export function encodeJSONFor(type: EastTypeValue): (x: any) => Uint8Array
export function encodeJSONFor<T extends EastType>(type: T): (x: ValueTypeOf<T>) => Uint8Array
export function encodeJSONFor(type: EastTypeValue | EastType): (x: any) => Uint8Array {
    // Convert EastType to EastTypeValue if necessary
    if (!isVariant(type)) {
        type = toEastTypeValue(type);
    }

    const textEncoder = new TextEncoder();
    const toJSON = toJSONFor(type as EastTypeValue);
    return (x: any) => textEncoder.encode(JSON.stringify(toJSON(x)));
}

export function decodeJSONFor(type: EastTypeValue, frozen?: boolean): (x: Uint8Array) => any
export function decodeJSONFor<T extends EastType>(type: T, frozen?: boolean): (x: Uint8Array) => ValueTypeOf<T>
export function decodeJSONFor(type: EastTypeValue | EastType, frozen: boolean = false): (x: Uint8Array) => any {
    // Convert EastType to EastTypeValue if necessary
    if (!isVariant(type)) {
        type = toEastTypeValue(type);
    }

    const textDecoder = new TextDecoder();
    const fromJSON = createJSONDecoder(type as EastTypeValue, frozen);
    return (x: Uint8Array) => {
        const jsonString = textDecoder.decode(x);
        let parsed: unknown;
        let _parseError: Error | null = null;
        let line = 1;
        let column = 1;

        try {
            parsed = JSON.parse(jsonString);
        } catch (e) {
            // Extract line and column from JSON.parse error if available
            if (e instanceof SyntaxError) {
                const match = e.message.match(/position (\d+)/);
                if (match) {
                    const position = parseInt(match[1]!);
                    for (let i = 0; i < position && i < jsonString.length; i++) {
                        if (jsonString[i] === '\n') {
                            line++;
                            column = 1;
                        } else {
                            column++;
                        }
                    }
                }
                throw new Error(`Error occurred because ${e.message} (line ${line}, col ${column}) while parsing value of type "${printTypeValue(type as EastTypeValue)}"`);
            }
            throw e;
        }

        try {
            return fromJSON(parsed);
        } catch (e) {
            if (e instanceof JSONDecodeError) {
                const pathStr = e.path ? ` at ${e.path}` : '';
                throw new Error(`Error occurred because ${e.message}${pathStr} (line 1, col 1) while parsing value of type "${printTypeValue(type as EastTypeValue)}"`);
            }
            throw e;
        }
    };
}

/**
 * Creates a JSON encoder function for a given East type.
 *
 * @param type - The East type to create an encoder for
 * @param recursiveContext - Optional context for handling recursive types (internal use)
 * @returns A function that converts East values to JSON-serializable values
 *
 * @remarks
 * The returned function accepts an optional context parameter for tracking object references.
 * When called without a context (the normal case), it operates independently.
 * When called with a context (inside a RecursiveType), it tracks references for aliasing.
 */
export function toJSONFor(type: EastTypeValue, typeCtx?: JSONEncodeTypeContext): (value: any, ctx?: JSONEncodeValueContext) => unknown
export function toJSONFor<T extends EastType>(
    type: T,
    typeCtx?: JSONEncodeTypeContext
): (value: ValueTypeOf<T>, ctx?: JSONEncodeValueContext) => unknown
export function toJSONFor(
    type: EastType | EastTypeValue,
    typeCtx: JSONEncodeTypeContext = { fns: new Map(), scope: new Map() },
): (value: any, ctx?: JSONEncodeValueContext) => unknown {
    // Convert EastType to EastTypeValue if necessary
    if (!isVariant(type)) {
        type = toEastTypeValue(type);
    }

    if (type.type === "Never") {
        return ((_: never, _ctx?: JSONEncodeValueContext) => { throw new Error("Cannot encode Never type to JSON"); }) as any;
    } else if (type.type === "Null") {
        return (_: null, _ctx?: JSONEncodeValueContext) => null;
    } else if (type.type === "Boolean") {
        return (value: boolean, _ctx?: JSONEncodeValueContext) => value;
    } else if (type.type === "Integer") {
        return (value: bigint, _ctx?: JSONEncodeValueContext) => value.toString();
    } else if (type.type === "Float") {
        return (value: number, _ctx?: JSONEncodeValueContext) => {
            // Handle negative zero specially since JSON.parse("-0.0") returns 0
            if (Object.is(value, -0)) {
                return "-0.0";
            }
            return isFinite(value) ? value : value.toString();
        };
    } else if (type.type === "String") {
        return (value: string, _ctx?: JSONEncodeValueContext) => value;
    } else if (type.type === "DateTime") {
        // Encode as RFC 3339 date-time string (see RFC 3339 Section 5.6)
        // Always use UTC timezone (+00:00) for consistency
        return (date: Date, _ctx?: JSONEncodeValueContext) => {
            // Pad the year like east-c's "%04d": a year below 1000 written bare
            // ("500-01-01T…") is not RFC 3339's four-digit year, which the
            // decoder requires, so it would not survive its own round trip.
            const y = date.getUTCFullYear();
            const year = y < 0 ? `-${(-y).toString().padStart(3, '0')}` : y.toString().padStart(4, '0');
            const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
            const day = date.getUTCDate().toString().padStart(2, '0');
            const hour = date.getUTCHours().toString().padStart(2, '0');
            const minute = date.getUTCMinutes().toString().padStart(2, '0');
            const second = date.getUTCSeconds().toString().padStart(2, '0');
            const ms = date.getUTCMilliseconds().toString().padStart(3, '0');

            return `${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}+00:00`;
        }
    } else if (type.type === "Blob") {
        return (value: Uint8Array, _ctx?: JSONEncodeValueContext) => `0x${[...value].map(b => b.toString(16).padStart(2, "0")).join("")}`;
    } else if (type.type === "Ref") {
        let valueToJson: (value: any, ctx?: JSONEncodeValueContext) => unknown;
        const ret = (value: any, ctx: JSONEncodeValueContext = { refs: new Map(), currentPath: [] }) => {
            // Check if this ref was already seen
            if (ctx.refs.has(value)) {
                // Return a relative reference
                const targetPath = ctx.refs.get(value)!;
                const refStr = encodeRelativeRef(ctx.currentPath, targetPath);
                return { "$ref": refStr };
            }

            // First encounter - register the current path array
            ctx.refs.set(value, [...ctx.currentPath]);
            
            // Serialize the referenced value as array of one element
            ctx.currentPath.push("0");
            const result = [ valueToJson(value.value, ctx) ];
            ctx.currentPath.pop();
            return result;
        };
        valueToJson = toJSONFor(type.value, typeCtx);
        return ret;
    } else if (type.type === "Array") {
        let valueToJson: (value: any, ctx?: JSONEncodeValueContext) => unknown;
        const ret = (value: any[], ctx: JSONEncodeValueContext = { refs: new Map(), currentPath: [] }) => {
            // Check if this array was already seen
            if (ctx.refs.has(value)) {
                // Return a relative reference
                const targetPath = ctx.refs.get(value)!;
                const refStr = encodeRelativeRef(ctx.currentPath, targetPath);
                return { "$ref": refStr };
            }

            // First encounter - register the current path array
            ctx.refs.set(value, [...ctx.currentPath]);

            // Serialize array elements
            const result = [];
            for (let i = 0; i < value.length; i++) {
                ctx.currentPath.push(i.toString());
                result.push(valueToJson(value[i], ctx));
                ctx.currentPath.pop();
            }
            return result;
        };
        valueToJson = toJSONFor(type.value, typeCtx);
        return ret;
    } else if (type.type === "Set") {
        const keyToJson = toJSONFor(type.value, typeCtx);
        return (value: Set<any>, ctx?: JSONEncodeValueContext) => {
            // Check if we're tracking references (inside a RecursiveType)
            if (ctx) {
                // Check if this set was already seen
                if (ctx.refs.has(value)) {
                    // Return a relative reference
                    const targetPath = ctx.refs.get(value)!;
                    const refStr = encodeRelativeRef(ctx.currentPath, targetPath);
                    return { "$ref": refStr };
                }

                // First encounter - register the current path array
                ctx.refs.set(value, [...ctx.currentPath]);
            }

            // Serialize set elements
            const arr = [];
            let i = 0;
            for (const v of value) {
                if (ctx) ctx.currentPath.push(i.toString());
                arr.push(keyToJson(v, ctx));
                if (ctx) ctx.currentPath.pop();
                i++;
            }
            return arr;
        };
    } else if (type.type === "Dict") {
        const keyToJson = toJSONFor(type.value.key, typeCtx);
        let valueToJson: (value: any, ctx?: JSONEncodeValueContext) => unknown;
        const ret = (value: Map<any, any>, ctx: JSONEncodeValueContext = { refs: new Map(), currentPath: [] }) => {
            // Check if this dict was already seen
            if (ctx.refs.has(value)) {
                // Return a relative reference
                const targetPath = ctx.refs.get(value)!;
                const refStr = encodeRelativeRef(ctx.currentPath, targetPath);
                return { "$ref": refStr };
            }

            // First encounter - register the current path array
            ctx.refs.set(value, [...ctx.currentPath]);

            // Serialize dict entries
            const arr = [];
            let i = 0;
            for (const [k, v] of value) {
                const entry: any = {};

                // Encode key
                ctx.currentPath.push(i.toString(), "key");
                entry.key = keyToJson(k, ctx);
                ctx.currentPath.pop(); ctx.currentPath.pop();

                // Encode value
                ctx.currentPath.push(i.toString(), "value");
                entry.value = valueToJson(v, ctx);
                ctx.currentPath.pop(); ctx.currentPath.pop();

                arr.push(entry);
                i++;
            }
            return arr;
        };
        valueToJson = toJSONFor(type.value.value, typeCtx);
        return ret;
    } else if (type.type === "Struct") {
        const fieldToJson: { [key: string]: (value: any, ctx?: JSONEncodeValueContext) => unknown } = {};
        const ret = (value: any, ctx: JSONEncodeValueContext = { refs: new Map(), currentPath: [] }) => {
            const obj: any = {};
            for (const k in fieldToJson) {
                ctx.currentPath.push(k);
                obj[k] = fieldToJson[k]!(value[k], ctx);
                ctx.currentPath.pop();
            }
            return obj;
        };
        for (const { name, type: t } of type.value) {
            fieldToJson[name] = toJSONFor(t, typeCtx);
        }
        return ret;
    } else if (type.type === "Variant") {
        const flat = jsonFlatOptionPayload(type, typeCtx.scope);
        if (flat !== null) {
            // An Option whose payload never encodes as null: none is null and
            // some is the payload itself, at the Option's own position — so
            // the aliasing path gains no segment here, on either side.
            let payloadToJson: (value: any, ctx?: JSONEncodeValueContext) => unknown;
            const ret = (value: variant, ctx?: JSONEncodeValueContext) =>
                value.type === "none" ? null : payloadToJson(value.value, ctx);
            payloadToJson = toJSONFor(flat, typeCtx);
            return ret;
        }
        const caseToJson: { [key: string]: (value: any, ctx?: JSONEncodeValueContext) => unknown } = {};
        const ret = (value: variant, ctx: JSONEncodeValueContext = { refs: new Map(), currentPath: [] }) => {
            const type = value.type;
            ctx.currentPath.push(type);
            const encodedValue = caseToJson[type]!(value.value, ctx);
            ctx.currentPath.pop();
            return { type, value: encodedValue };
        };
        for (const { name, type: t } of type.value) {
            caseToJson[name] = toJSONFor(t, typeCtx);
        }
        return ret;
    } else if (type.type === "Recursive" && (type.value as any).type === "wrapper") {
        let inner: any;
        const ret = (...args: any[]) => inner(...args);
        const wrapper = (type.value as any).value as { id: bigint; inner: EastTypeValue };
        typeCtx.fns.set(wrapper.id, ret);
        typeCtx.scope.set(wrapper.id, wrapper.inner);
        inner = toJSONFor(wrapper.inner, typeCtx);
        return ret;
    } else if (type.type === "Recursive") {
        const ret = typeCtx.fns.get((type.value as any).value as bigint);
        if (ret === undefined) {
            throw new Error(`Internal error: Recursive type context not found`);
        }
        return ret;
    } else if (type.type === "Function") {
        throw new Error(`Cannot encode Function type to JSON`);
    } else if (type.type === "AsyncFunction") {
        throw new Error(`Cannot encode AsyncFunction type to JSON`);
    } else if (type.type === "Vector") {
        const elementToJson = toJSONFor(type.value, typeCtx);
        const isBoolean = type.value.type === "Boolean";
        return (value: Float64Array | BigInt64Array | Uint8ClampedArray, _ctx?: JSONEncodeValueContext) => {
            const result = [];
            for (let i = 0; i < value.length; i++) {
                result.push(elementToJson(isBoolean ? value[i] !== 0 : value[i]));
            }
            return result;
        };
    } else if (type.type === "Matrix") {
        const elementToJson = toJSONFor(type.value, typeCtx);
        const isBoolean = type.value.type === "Boolean";
        return (value: any, _ctx?: JSONEncodeValueContext) => {
            const { data, rows, cols } = value;
            const result = [];
            for (let r = 0; r < rows; r++) {
                const row = [];
                for (let c = 0; c < cols; c++) {
                    row.push(elementToJson(isBoolean ? data[r * cols + c] !== 0 : data[r * cols + c]));
                }
                result.push(row);
            }
            return result;
        };
    } else {
        throw new Error(`Unhandled type ${(type satisfies never as any).type} for toJson`);
    }
}

export function fromJSONFor(type: EastTypeValue, frozen?: boolean): (value: unknown) => any
export function fromJSONFor<T extends EastType>(type: T, frozen?: boolean): (value: unknown) => ValueTypeOf<T>
export function fromJSONFor(type: EastTypeValue, frozen: boolean = false): (value: unknown) => any {
    // Convert EastType to EastTypeValue if necessary
    if (!isVariant(type)) {
        type = toEastTypeValue(type);
    }

    const decoder = createJSONDecoder(type, frozen);
    const typeName = printTypeValue(type);
    return (value: unknown) => {
        try {
            return decoder(value);
        } catch (e) {
            if (e instanceof JSONDecodeError) {
                const pathStr = e.path ? ` at ${e.path}` : '';
                throw new Error(`Error occurred because ${e.message}${pathStr} (line 1, col 1) while parsing value of type "${typeName}"`);
            }
            throw e;
        }
    };
}

/**
 * Creates a JSON decoder function for a given East type.
 *
 * @param type - The East type to create a decoder for
 * @param frozen - Whether to freeze decoded objects
 * @param recursiveContext - Optional context for handling recursive types (internal use)
 * @returns A function that converts JSON values to East values
 *
 * @remarks
 * The returned function accepts an optional context parameter for resolving references.
 * When called without a context (the normal case), it operates independently.
 * When called with a context (inside a RecursiveType), it resolves `$ref` references.
 */
function createJSONDecoder(
    type: EastTypeValue,
    frozen: boolean = false,
    typeCtx: JSONDecodeTypeContext = { fns: new Map(), scope: new Map() },
): (value: unknown, ctx?: JSONDecodeValueContext) => any {
    if (type.type === "Never") {
        return ((_: never, _ctx?: JSONDecodeValueContext) => { throw new Error("Cannot decode Never type from JSON"); }) as any;
    } else if (type.type === "Null") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (value !== null) {
                throw new JSONDecodeError(`expected null, got ${JSON.stringify(value)}`);
            }
            return null;
        }
    } else if (type.type === "Boolean") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (typeof value !== "boolean") {
                throw new JSONDecodeError(`expected boolean, got ${JSON.stringify(value)}`);
            }
            return value;
        }
    } else if (type.type === "Integer") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (typeof value === "string" && value.length > 0) {
                // Only the decimal form the encoder writes. `BigInt()` alone
                // also swallows "0x10", "0b101", "0o17", " 7 ", "+7", "007" and
                // "-0" — none of which east-c accepts, so taking them here made
                // the same document decode differently per runtime.
                if (!/^(?:0|-?[1-9][0-9]*)$/.test(value)) {
                    throw new JSONDecodeError(`expected string representing integer, got ${JSON.stringify(value)}`);
                }
                let bigint: bigint;
                try {
                    bigint = BigInt(value);
                } catch {
                    throw new JSONDecodeError(`expected string representing integer, got ${JSON.stringify(value)}`);
                }
                // Check for 64-bit signed integer range: -2^63 to 2^63-1
                if (bigint < -9223372036854775808n || bigint > 9223372036854775807n) {
                    throw new JSONDecodeError(`integer out of range (must be 64-bit signed), got ${JSON.stringify(value)}`);
                }
                return bigint;
            } else {
                throw new JSONDecodeError(`expected string representing integer, got ${JSON.stringify(value)}`);
            }
        }
    } else if (type.type === "Float") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (typeof value === "number") {
                return value;
            } else if (value === "-0.0") {
                return -0.0;
            } else if (value === "NaN") {
                return NaN;
            } else if (value === "Infinity") {
                return Infinity;
            } else if (value === "-Infinity") {
                return -Infinity;
            } else {
                throw new JSONDecodeError(`expected number or string representing special float value, got ${JSON.stringify(value)}`);
            }
        }
    } else if (type.type === "String") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (typeof value !== "string") {
                throw new JSONDecodeError(`expected string, got ${JSON.stringify(value)}`);
            }
            // JSON can spell half of a character (`"\ud83d"`), which no String holds
            return value.replace(/[\ud800-\udfff]/gu, "\ufffd");
        }
    } else if (type.type === "DateTime") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (typeof value !== "string") {
                throw new JSONDecodeError(`expected string for DateTime, got ${JSON.stringify(value)}`);
            }
            // Any RFC 3339 date-time — what the schema's `format: "date-time"`
            // names — through the one parser the strict reader shares, so the
            // two can never disagree about a timestamp. `new Date(text)` is not
            // used: it rolls 30 February into 2 March and hour 24 into the next
            // day rather than refusing them.
            const ms = jsonParseDateTime(value);
            if (ms === "shape") {
                throw new JSONDecodeError(`expected RFC 3339 date-time string (e.g. "2022-06-29T13:43:00.123Z" or "2022-06-29T13:43:00.123+05:00"), got ${JSON.stringify(value)}`);
            }
            if (ms === "range") {
                throw new JSONDecodeError(`date outside DateTime's range 0001-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z, got ${JSON.stringify(value)}`);
            }
            if (typeof ms !== "number") {
                throw new JSONDecodeError(`invalid date string, got ${JSON.stringify(value)}`);
            }
            const date = new Date(ms);
            if (frozen) {
                Object.freeze(date);
            }
            return date;
        }
    } else if (type.type === "Blob") {
        return (value: unknown, _ctx?: JSONDecodeValueContext) => {
            if (typeof value !== "string" || !value.startsWith("0x")) {
                throw new JSONDecodeError(`expected hex string starting with 0x, got ${JSON.stringify(value)}`);
            }
            const hex = value.slice(2);
            if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
                throw new JSONDecodeError(`invalid hex string, got ${JSON.stringify(value)}`);
            }
            const bytes = new Uint8Array(hex.length / 2);
            for (let i = 0; i < bytes.length; i++) {
                bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
            }
            if (frozen) {
                // Typed arrays with elements cannot be Object.freeze'd — brand instead.
                markFrozen(bytes);
            }
            return bytes;
        }
    } else if (type.type === "Ref") {
        let valueFromJson: (value: unknown, ctx?: JSONDecodeValueContext) => any;
        const ret = (json: unknown, ctx: JSONDecodeValueContext = { refs: new Map(), currentPath: [] }) => {
            // Check for reference first (must appear before refs)
            if (json && typeof json === 'object' && "$ref" in json && Object.keys(json).length === 1) {
                const refStr = (json as any)["$ref"];
                if (typeof refStr === 'string') {
                    try {
                        const targetPath = _decodeRelativeRef(refStr, ctx.currentPath);
                        const pathKey = "/" + targetPath.map(_encodeJSONPointerComponent).join("/");
                        if (!ctx.refs.has(pathKey)) {
                            throw new JSONDecodeError(`undefined reference ${refStr}`);
                        }
                        return ctx.refs.get(pathKey);
                    } catch (e) {
                        if (e instanceof JSONDecodeError) {
                            throw e;
                        }
                        throw new JSONDecodeError(`invalid reference ${refStr}`);
                    }
                }
            }

            if (!Array.isArray(json) || json.length !== 1) {
                throw new JSONDecodeError(`expected array with 1 entry, got ${JSON.stringify(json)}`);
            }

            // Create array and pre-register (for circular references)
            const self: ref<any> = ref(undefined);
            const pathKey = "/" + ctx.currentPath.map(_encodeJSONPointerComponent).join("/");
            ctx.refs.set(pathKey, self);

            // Populate reference
            self.value = valueFromJson(json[0], ctx);
            if (frozen) {
                Object.freeze(self);
            }
            return self;
        };
        valueFromJson = createJSONDecoder(type.value, frozen, typeCtx);
        return ret;
    } else if (type.type === "Array") {
        let valueFromJson: (value: unknown, ctx?: JSONDecodeValueContext) => any;
        const ret = (json: unknown, ctx: JSONDecodeValueContext = { refs: new Map(), currentPath: [] }) => {
            // Check for reference first (must appear before refs)
            if (json && typeof json === 'object' && "$ref" in json && Object.keys(json).length === 1) {
                const refStr = (json as any)["$ref"];
                if (typeof refStr === 'string') {
                    try {
                        const targetPath = _decodeRelativeRef(refStr, ctx.currentPath);
                        const pathKey = "/" + targetPath.map(_encodeJSONPointerComponent).join("/");
                        if (!ctx.refs.has(pathKey)) {
                            throw new JSONDecodeError(`undefined reference ${refStr}`);
                        }
                        return ctx.refs.get(pathKey);
                    } catch (e) {
                        if (e instanceof JSONDecodeError) {
                            throw e;
                        }
                        throw new JSONDecodeError(`invalid reference ${refStr}`);
                    }
                }
            }

            if (!Array.isArray(json)) {
                throw new JSONDecodeError(`expected array, got ${JSON.stringify(json)}`);
            }

            // Create array and pre-register (for circular references)
            const array: any[] = [];
            const pathKey = "/" + ctx.currentPath.map(_encodeJSONPointerComponent).join("/");
            ctx.refs.set(pathKey, array);

            // Populate array
            for (let i = 0; i < json.length; i++) {
                ctx.currentPath.push(i.toString());
                try {
                    array.push(valueFromJson(json[i], ctx));
                } catch (e) {
                    if (e instanceof JSONDecodeError) {
                        const newPath = `[${i}]` + (e.path ? e.path : '');
                        throw new JSONDecodeError(e.message, newPath);
                    }
                    throw e;
                }
                ctx.currentPath.pop();
            }

            if (frozen) {
                Object.freeze(array);
            }
            return array;
        };
        valueFromJson = createJSONDecoder(type.value, frozen, typeCtx);
        return ret;
    } else if (type.type === "Set") {
        const keyFromJson = createJSONDecoder(type.value, frozen, typeCtx);
        const compare = compareFor(type.value);
        return (json: unknown, ctx?: JSONDecodeValueContext) => {
            // Check for reference first
            if (ctx && json && typeof json === 'object' && "$ref" in json && Object.keys(json).length === 1) {
                const refStr = (json as any)["$ref"];
                if (typeof refStr === 'string') {
                    try {
                        const targetPath = _decodeRelativeRef(refStr, ctx.currentPath);
                        const pathKey = "/" + targetPath.map(_encodeJSONPointerComponent).join("/");
                        if (!ctx.refs.has(pathKey)) {
                            throw new JSONDecodeError(`undefined reference ${refStr}`);
                        }
                        return ctx.refs.get(pathKey);
                    } catch (e) {
                        if (e instanceof JSONDecodeError) {
                            throw e;
                        }
                        throw new JSONDecodeError(`invalid reference ${refStr}`);
                    }
                }
            }

            if (!Array.isArray(json)) {
                throw new JSONDecodeError(`expected array for Set, got ${JSON.stringify(json)}`);
            }

            // Create set and pre-register
            const set = new SortedSet<any>([], compare);
            if (ctx) {
                const pathKey = "/" + ctx.currentPath.map(_encodeJSONPointerComponent).join("/");
                ctx.refs.set(pathKey, set);
            }

            // Populate set
            for (let i = 0; i < json.length; i++) {
                if (ctx) ctx.currentPath.push(i.toString());
                try {
                    set.add(keyFromJson(json[i], ctx));
                } catch (e) {
                    if (e instanceof JSONDecodeError) {
                        const newPath = `[${i}]` + (e.path ? e.path : '');
                        throw new JSONDecodeError(e.message, newPath);
                    }
                    throw e;
                }
                if (ctx) ctx.currentPath.pop();
            }

            if (frozen) {
                Object.freeze(set);
            }
            return set;
        }
    } else if (type.type === "Dict") {
        const keyFromJson = createJSONDecoder(type.value.key, frozen, typeCtx);
        let valueFromJson: (value: unknown, ctx?: JSONDecodeValueContext) => any;
        const compare = compareFor(type.value.key);
        const ret = (json: unknown, ctx: JSONDecodeValueContext = { refs: new Map(), currentPath: [] }) => {
            // Check for reference first
            if (json && typeof json === 'object' && "$ref" in json && Object.keys(json).length === 1) {
                const refStr = (json as any)["$ref"];
                if (typeof refStr === 'string') {
                    try {
                        const targetPath = _decodeRelativeRef(refStr, ctx.currentPath);
                        const pathKey = "/" + targetPath.map(_encodeJSONPointerComponent).join("/");
                        if (!ctx.refs.has(pathKey)) {
                            throw new JSONDecodeError(`undefined reference ${refStr}`);
                        }
                        return ctx.refs.get(pathKey);
                    } catch (e) {
                        if (e instanceof JSONDecodeError) {
                            throw e;
                        }
                        throw new JSONDecodeError(`invalid reference ${refStr}`);
                    }
                }
            }

            if (!Array.isArray(json)) {
                throw new JSONDecodeError(`expected array for Dict, got ${JSON.stringify(json)}`);
            }

            // Create dict and pre-register (for circular references)
            const dict = new SortedMap<any, any>([], compare);
            const pathKey = "/" + ctx.currentPath.map(_encodeJSONPointerComponent).join("/");
            ctx.refs.set(pathKey, dict);

            // Populate dict
            for (let i = 0; i < json.length; i++) {
                const item = json[i];
                if (typeof item !== "object" || item === null || !("key" in item) || !("value" in item)) {
                    throw new JSONDecodeError(`expected object with key and value for Dict entry, got ${JSON.stringify(item)}`, `[${i}]`);
                }
                // Check for extra fields in dict entry
                for (const k in item) {
                    if (k !== "key" && k !== "value") {
                        throw new JSONDecodeError(`unexpected field "${k}" in Dict entry, got ${JSON.stringify(item)}`, `[${i}]`);
                    }
                }

                let dictKey: any;
                ctx.currentPath.push(i.toString(), "key");
                try {
                    dictKey = keyFromJson((item as any).key, ctx);
                } catch (e) {
                    if (e instanceof JSONDecodeError) {
                        const newPath = `[${i}].key` + (e.path ? e.path : '');
                        throw new JSONDecodeError(e.message, newPath);
                    }
                    throw e;
                }
                ctx.currentPath.pop();

                ctx.currentPath.push("value");
                try {
                    const dictValue = valueFromJson((item as any).value, ctx);
                    dict.set(dictKey, dictValue);
                } catch (e) {
                    if (e instanceof JSONDecodeError) {
                        const newPath = `[${i}].value` + (e.path ? e.path : '');
                        throw new JSONDecodeError(e.message, newPath);
                    }
                    throw e;
                }
                ctx.currentPath.pop();
                ctx.currentPath.pop();
            }

            if (frozen) {
                Object.freeze(dict);
            }
            return dict;
        };
        valueFromJson = createJSONDecoder(type.value.value, frozen, typeCtx);
        return ret;
    } else if (type.type === "Struct") {
        const fieldFromJson: { [key: string]: (value: any, ctx?: JSONDecodeValueContext) => any } = {};
        const ret = (json: unknown, ctx: JSONDecodeValueContext = { refs: new Map(), currentPath: [] }) => {
            if (typeof json !== "object" || json === null) {
                throw new JSONDecodeError(`expected object for Struct, got ${JSON.stringify(json)}`);
            }
            // Check for extra fields
            for (const k in (json as any)) {
                if (!(k in fieldFromJson)) {
                    throw new JSONDecodeError(`unexpected field "${k}" in Struct, got ${JSON.stringify(json)}`);
                }
            }

            // Create struct
            const obj: any = {};

            // Populate fields
            for (const k in fieldFromJson) {
                if (!(k in (json as any))) {
                    throw new JSONDecodeError(`missing field "${k}" in Struct, got ${JSON.stringify(json)}`);
                }
                ctx.currentPath.push(k);
                try {
                    obj[k] = fieldFromJson[k]!((json as any)[k], ctx);
                } catch (e) {
                    if (e instanceof JSONDecodeError) {
                        const newPath = `.${k}` + (e.path ? e.path : '');
                        throw new JSONDecodeError(e.message, newPath);
                    }
                    throw e;
                }
                ctx.currentPath.pop();
            }

            if (frozen) {
                Object.freeze(obj); // is this overkill?
            }
            return obj;
        };
        for (const { name, type: t } of type.value) {
            fieldFromJson[name] = createJSONDecoder(t, frozen, typeCtx);
        }
        return ret;
    } else if (type.type === "Variant") {
        const flat = jsonFlatOptionPayload(type, typeCtx.scope);
        if (flat !== null) {
            // The twin of the flat encoder: null is none, anything else is the
            // payload, read where the Option stands. A tagged object here is
            // refused by the payload's own decoder, as the type says it must be.
            let payloadFromJson: (value: unknown, ctx?: JSONDecodeValueContext) => any;
            const ret = (json: unknown, ctx?: JSONDecodeValueContext) => {
                const v = json === null ? variant("none", null) : variant("some", payloadFromJson(json, ctx));
                if (frozen) {
                    Object.freeze(v);
                }
                return v;
            };
            payloadFromJson = createJSONDecoder(flat, frozen, typeCtx);
            return ret;
        }
        const caseFromJson: { [key: string]: ((value: any, ctx?: JSONDecodeValueContext) => any) | null } = {} as any;
        const ret = (json: unknown, ctx: JSONDecodeValueContext = { refs: new Map(), currentPath: [] }) => {
            if (typeof json !== "object" || json === null || !("type" in json) || !("value" in json)) {
                throw new JSONDecodeError(`expected object with type and value for Variant, got ${JSON.stringify(json)}`);
            }
            const typeStr = (json as any).type;
            if (!(typeStr in caseFromJson)) {
                throw new JSONDecodeError(`unknown variant type "${typeStr}", got ${JSON.stringify(json)}`);
            }
            const caseFn = caseFromJson[typeStr]!;

            // Create variant with undefined placeholder
            const v = variant(typeStr, undefined);

            // Decode the value
            ctx.currentPath.push(typeStr);
            try {
                const variantValue = caseFn((json as any).value, ctx);
                // Mutate the variant's value field
                (v as any).value = variantValue;
                if (frozen) {
                    Object.freeze(v);
                }
                return v;
            } catch (e) {
                if (e instanceof JSONDecodeError) {
                    const newPath = `.${typeStr}` + (e.path ? e.path : '');
                    throw new JSONDecodeError(e.message, newPath);
                }
                throw e;
            } finally {
                ctx.currentPath.pop();
            }
        };
        for (const { name, type: t } of type.value) {
            caseFromJson[name] = createJSONDecoder(t, frozen, typeCtx);
        }
        return ret;
    } else if (type.type === "Recursive" && (type.value as any).type === "wrapper") {
        let inner: any;
        const ret = (...args: any[]) => inner(...args);
        const wrapper = (type.value as any).value as { id: bigint; inner: EastTypeValue };
        typeCtx.fns.set(wrapper.id, ret);
        typeCtx.scope.set(wrapper.id, wrapper.inner);
        inner = createJSONDecoder(wrapper.inner, frozen, typeCtx);
        return ret;
    } else if (type.type === "Recursive") {
        const ret = typeCtx.fns.get((type.value as any).value as bigint);
        if (ret === undefined) {
            throw new Error(`Internal error: Recursive type context not found`);
        }
        return ret;
    } else if (type.type === "Function") {
        throw new Error(`Cannot decode Function type from JSON`);
    } else if (type.type === "AsyncFunction") {
        throw new Error(`Cannot decode AsyncFunction type from JSON`);
    } else if (type.type === "Vector") {
        const elementFromJson = createJSONDecoder(type.value, frozen, typeCtx);
        return (json: unknown, _ctx?: JSONDecodeValueContext) => {
            if (!Array.isArray(json)) {
                throw new JSONDecodeError(`expected array for Vector, got ${JSON.stringify(json)}`);
            }
            const values = [];
            for (let i = 0; i < json.length; i++) {
                try {
                    values.push(elementFromJson(json[i]));
                } catch (e) {
                    if (e instanceof JSONDecodeError) {
                        const newPath = `[${i}]` + (e.path ? e.path : '');
                        throw new JSONDecodeError(e.message, newPath);
                    }
                    throw e;
                }
            }
            return _createTypedArray(type.value, values, frozen);
        };
    } else if (type.type === "Matrix") {
        const elementFromJson = createJSONDecoder(type.value, frozen, typeCtx);
        return (json: unknown, _ctx?: JSONDecodeValueContext) => {
            if (!Array.isArray(json)) {
                throw new JSONDecodeError(`expected array for Matrix, got ${JSON.stringify(json)}`);
            }
            const rows = json.length;
            if (rows === 0) {
                const empty = matrix(_createTypedArray(type.value, [], frozen), 0, 0);
                if (frozen) Object.freeze(empty);
                return empty;
            }
            const cols = Array.isArray(json[0]) ? json[0].length : 0;
            const flatValues = [];
            for (let r = 0; r < rows; r++) {
                const row = json[r];
                if (!Array.isArray(row)) {
                    throw new JSONDecodeError(`expected array for Matrix row, got ${JSON.stringify(row)}`, `[${r}]`);
                }
                if (row.length !== cols) {
                    throw new JSONDecodeError(`matrix row ${r} has ${row.length} columns, expected ${cols}`, `[${r}]`);
                }
                for (let c = 0; c < cols; c++) {
                    try {
                        flatValues.push(elementFromJson(row[c]));
                    } catch (e) {
                        if (e instanceof JSONDecodeError) {
                            const newPath = `[${r}][${c}]` + (e.path ? e.path : '');
                            throw new JSONDecodeError(e.message, newPath);
                        }
                        throw e;
                    }
                }
            }
            const m = matrix(_createTypedArray(type.value, flatValues, frozen), rows, cols);
            if (frozen) Object.freeze(m);
            return m;
        };
    } else {
        throw new Error(`Unhandled type ${(type satisfies never as any).type} for fromJson`);
    }
}

function _createTypedArray(element_type: EastTypeValue, values: any[], frozen: boolean): Float64Array | BigInt64Array | Uint8ClampedArray {
    let result: Float64Array | BigInt64Array | Uint8ClampedArray;
    if (element_type.type === "Float") {
        result = new Float64Array(values);
    } else if (element_type.type === "Integer") {
        result = new BigInt64Array(values);
    } else if (element_type.type === "Boolean") {
        result = new Uint8ClampedArray(values.map(v => v ? 1 : 0));
    } else {
        throw new Error(`Unsupported vector/matrix element type: ${element_type.type}`);
    }
    if (frozen) {
        // Typed arrays with elements cannot be Object.freeze'd — brand instead.
        markFrozen(result);
    }
    return result;
}