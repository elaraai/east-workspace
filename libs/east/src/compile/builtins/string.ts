/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { characterIndex, EastRegex, RegexFault } from "../regex.js";
import { type BuiltinEvaluators, printTypeValue } from "../runtime.js";
import { EastError } from "../../error.js";
import type { Location, SourceMap } from "../../location.js";
import type { PlatformFunction } from "../../platform.js";
import { BufferWriter } from "../../serialization/binary-utils.js";
import { parseFor, printFor } from "../../serialization/east.js";
import { fromJSONFor, toJSONFor } from "../../serialization/index.js";
import type { EastTypeValue } from "../../type_of_type.js";

/** A builtin that asks a regular expression of a text. The last one made is
 *  kept, so a pattern written in the program is made once, whatever number of
 *  texts it is asked of. What is wrong with one is an error the program can
 *  catch. */
function regexBuiltin<T>(loc_id: bigint, source_map: SourceMap | null, ask: (regex: EastRegex, text: string, replacement: string) => T): (text: string, pattern: string, flags: string, replacement: string) => T {
  let kept: { readonly pattern: string; readonly flags: string; readonly regex: EastRegex } | undefined;
  return (text, pattern, flags, replacement) => {
    try {
      if (kept === undefined || kept.pattern !== pattern || kept.flags !== flags) {
        kept = { pattern, flags, regex: new EastRegex(pattern, flags) };
      }
      return ask(kept.regex, text, replacement);
    } catch (e: unknown) {
      if (!(e instanceof RegexFault)) throw e;
      throw new EastError(e.message, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
  };
}

/** The builtins for Strings: printing, parsing, regular expressions and JSON. @internal */
export const string_builtins = {
  Print: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue) => {
    return printFor(T);
  },
  Parse: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue) => {
    const p = parseFor(T);
    return (x: string) => {
      const result = p(x);
      if (result.success) {
        return result.value;
      } else {
        throw new EastError(`Failed to parse ${printTypeValue(T)} at ${result.position}: ${result.error}`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
      }
    }
  },
  StringConcat: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, y: string) => x + y,
  StringRepeat: (loc_id: bigint, source_map: SourceMap | null) => (x: string, y: bigint) => {
    try {
      return y > 0n ? x.repeat(Number(y)) : "";
    } catch (e: unknown) {
      // More than a String can hold: an error the program can catch
      throw new EastError((e as Error).message, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
  },
  StringLength: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string) => {
    let len = 0;
    for (const _ of x) len++;
    return BigInt(len);
  },
  StringSubstring: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, from: bigint, to: bigint) => {
    // Convert bigint indices to numbers, handle forgiving semantics like JavaScript
    let fromNum = Number(from);
    let toNum = Number(to);
    
    // Handle negative indices and lengths (forgiving semantics)
    if (fromNum < 0) fromNum = 0;
    if (toNum < 0) toNum = 0;
    if (fromNum > toNum) {
      toNum = fromNum;
    }
    
    // Convert codepoint indices to code unit indices
    let codeUnitFrom = 0;
    let codeUnitTo = 0;
    let codepointIndex = 0;
    
    for (const char of x) {
      if (codepointIndex === fromNum) {
        codeUnitFrom = codeUnitTo;
      }
      if (codepointIndex === toNum) {
        break;
      }
      codeUnitTo += char.length;
      codepointIndex++;
    }
    
    // If 'from' is beyond string length, return empty string
    if (fromNum >= codepointIndex) return "";
    
    // If 'to' is beyond string length, use string end
    if (toNum > codepointIndex) {
      codeUnitTo = x.length;
    }
    
    return x.substring(codeUnitFrom, codeUnitTo);
  },
  StringUpperCase: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string) => x.toUpperCase(),
  StringLowerCase: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string) => x.toLowerCase(),
  StringSplit: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, delimiter: string) => {
    if (delimiter === "") {
      if (x === "") {
        // Split always returns at least one element
        return [""];
      } else {
        // Split into individual codepoints
        return [...x];
      }
    }
    return x.split(delimiter);
  },
  StringTrim: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string) => x.trim(),
  StringTrimStart: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string) => x.trimStart(),
  StringTrimEnd: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string) => x.trimEnd(),
  StringStartsWith: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, prefix: string) => x.startsWith(prefix),
  StringEndsWith: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, suffix: string) => x.endsWith(suffix),
  StringContains: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, substring: string) => x.includes(substring),
  StringIndexOf: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, substring: string) => {
    const codeUnitIndex = x.indexOf(substring);
    return codeUnitIndex === -1 ? -1n : characterIndex(x, codeUnitIndex);
  },
  StringReplace: (_loc_id: bigint, _source_map: SourceMap | null) => (x: string, searchValue: string, replaceValue: string) => {
    // Every occurrence, as JavaScript's replaceAll finds them. An empty text is
    // between any two characters, where replaceAll would put it between the two
    // halves of one; and the replacement is given by a function, for in a string
    // replaceAll reads `$$` and `$&`.
    if (searchValue === "") return replaceValue + Array.from(x, (char) => char + replaceValue).join("");
    return x.replaceAll(searchValue, () => replaceValue);
  },
  RegexContains: (loc_id: bigint, source_map: SourceMap | null) => regexBuiltin(loc_id, source_map, (regex, text) => regex.test(text)),
  RegexIndexOf: (loc_id: bigint, source_map: SourceMap | null) => regexBuiltin(loc_id, source_map, (regex, text) => regex.search(text)),
  RegexReplace: (loc_id: bigint, source_map: SourceMap | null) => regexBuiltin(loc_id, source_map, (regex, text, replacement) => regex.replace(text, replacement)),
  StringEncodeUtf8: (_loc_id: bigint, _source_map: SourceMap | null) => {
    // do not add BOM for UTF-8
    const encoder = new TextEncoder();
    return (x: string) => {
      return encoder.encode(x);
    };
  },
  StringEncodeUtf16: (_loc_id: bigint, _source_map: SourceMap | null) => {
    // always use little-endian with BOM (most common in practice)
    return (x: string) => {
      const buffer = new BufferWriter();
      buffer.writeUint8(0xFF);
      buffer.writeUint8(0xFE);
      for (let i = 0; i < x.length; i++) {
        const codeUnit = x.charCodeAt(i);
        buffer.writeUint16LE(codeUnit);
      }
      return buffer.toUint8Array();
    };
  },
  StringParseJSON: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], type: EastTypeValue) => {
    const fromJSON = fromJSONFor(type);
    return (x: string) => {
      let parsed: any;
      try {
        parsed = JSON.parse(x);
      } catch (e: unknown) {
        throw new EastError(`Failed to parse JSON: ${(e as Error).message}`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
      }
      try {
        return fromJSON(parsed);
      } catch (e: unknown) {
        throw new EastError(`Failed to convert JSON to ${printTypeValue(type)}: ${(e as Error).message}`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
      }
    }
  },
  StringPrintJSON: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], type: EastTypeValue) => {
    const toJSON = toJSONFor(type);
    return (x: any) => JSON.stringify(toJSON(x));
  },
} satisfies BuiltinEvaluators;
