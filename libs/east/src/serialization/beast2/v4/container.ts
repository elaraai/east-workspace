/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Beast2 v4 container codec — the globally-sectioned format.
 *
 * File layout: magic(8) + type_table_section + string_table_section +
 * source_map_section + value_table_section + value_stream.
 * Type table: flat array of unique types, referenced by varint index.
 * String table: flat array of unique strings, referenced by varint index.
 * Value stream: type-driven positional encoding, no inline type tags.
 * Functions: IR encoded directly — EastTypeType values are regular variants.
 *
 * See v4/SPEC.md for the wire specification. Version-agnostic entry points
 * (magic dispatch across v4/v5) live in `../index.ts`.
 */

import { toEastTypeValue, type EastTypeValue } from "../../../type_of_type.js";
import type { EastType, ValueTypeOf } from "../../../types.js";
import { markFrozen } from "../../../frozen.js";
import { isVariant, variant } from "../../../containers/variant.js";
import { BufferWriter, BufferReader, storedDateTime } from "../../binary-utils.js";
import { ref } from "../../../containers/ref.js";
import { SortedSet } from "../../../containers/sortedset.js";
import { SortedMap } from "../../../containers/sortedmap.js";
import { compareFor } from "../../../comparison.js";
import { matrix } from "../../../containers/matrix.js";
import { EAST_IR_SYMBOL, EAST_CAPTURES_SYMBOL, EAST_SOURCE_MAP_SYMBOL, type RuntimeContext } from "../../../compile.js";
import { InternalError } from "../../../error.js";
import type { FunctionIR, AsyncFunctionIR } from "../../../ir.js";
import { mapLocIds } from "../../../ir_locations.js";
import { TypeTableBuilder, writeTypeTableSection, readTypeTableSection } from "./type-table.js";
import { writeStringTableSection, readStringTableSection } from "./string-table.js";
import { writeSourceMapSection, readSourceMapSection } from "./sourcemap-table.js";
import type { SourceMap } from "../../../location.js";
import { buildValueTable, buildIndexMap, isMutableType, type ValueTableEntry, TAG_ARRAY, TAG_DICT, TAG_SET, TAG_REF } from "./value-table.js";
import { type Beast2DecodeOptions, type DecodeLimits, type PlatformDecodeContext, buildPlatformContext, checkDecodeType, decodeLimitsOf, describeNoIrValue, finishDecodedFunction, irTypeValue } from "../shared.js";
import { isTypeValueEqual } from "../../../type_value_equal.js";
import { printTypeValue } from "../../../compile/runtime.js";

// v4: EastTypeType values are encoded as regular variants (no special type-table-index encoding).
// This ensures uniform encoding across value stream and value table, and simplifies multi-runtime implementations.

// =============================================================================
// Magic bytes (v4: last byte = 0x04)
// =============================================================================

export const MAGIC_BYTES = new Uint8Array([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x04]);

function verifyMagic(data: Uint8Array): void {
  if (data.length < 8) {
    throw new Error(`Data too short for Beast2 format: ${data.length} bytes`);
  }
  for (let i = 0; i < 8; i++) {
    if (data[i] !== MAGIC_BYTES[i]) {
      if (i < 7) throw new Error(`Invalid Beast2 magic at offset ${i}: expected 0x${MAGIC_BYTES[i]!.toString(16)}, got 0x${data[i]!.toString(16)}`);
      throw new Error(`Unknown Beast2 version: 0x${data[i]!.toString(16)}`);
    }
  }
}

// =============================================================================
// Internal context types
// =============================================================================

type ValueEncoder = (value: any, writer: BufferWriter, ctx: EncodeContext) => void;
type ValueDecoder = (reader: BufferReader, ctx: DecodeContext) => any;

interface EncodeContext {
  indexMap: Map<any, number>;  // identity map: mutable value → table index
  typeTable: TypeTableBuilder;
  stringTable: Map<string, number>;
}

interface DecodeContext extends PlatformDecodeContext {
  mutableValues: any[];  // decoded mutable containers by index
  typeTable: EastTypeValue[];
  stringTable: string[];
  sourceMap: SourceMap | null;
  /** Freeze every decoded value at construction (task-input decodes). Lives
   *  on the context so the shared decoder caches serve frozen and mutable
   *  decodes alike. Cleared around a function's IR, which it compiles. */
  frozen: boolean;
  /** The limits the decode was given, and the entries read under them; absent
   *  in a decode given none. */
  limits?: DecodeLimits | undefined;
  /** The value table's rows a decode reading no back-reference has named;
   *  absent in any other decode, which names rows unchecked. */
  rows?: RowsNamed | undefined;
}

/**
 * The rows of a v4 value table that a decode reading no back-reference
 * ({@link DecodeLimits.backReferences}) has named, in the value stream and in
 * other rows: each may be named once, as the type it is, so no container
 * stands at two places of the value, and none is read as a type it is not.
 */
class RowsNamed {
  /** Each row's type, as its kind and the type table's entries name it. */
  private readonly types: EastTypeValue[] = [];
  /** One type object for each kind and entries, so a pair checked once is known. */
  private readonly typeOf = new Map<string, EastTypeValue>();
  /** Whether each row has been named: made once every row is read, as the
   *  first is named, so it is as long as the rows the blob holds. */
  private named: Uint8Array | undefined;
  /** Pairs of a row's type and a type it was named as, found equal. */
  private readonly matched = new Map<EastTypeValue, Set<EastTypeValue>>();
  /** The decode's limits, which refuse a row named again. */
  private readonly limits: DecodeLimits;

  /** @param limits - the decode's limits, which refuse a row named again */
  constructor(limits: DecodeLimits) {
    this.limits = limits;
  }

  /**
   * Records the next row's type.
   *
   * @param kind - its kind
   * @param typeTable - the blob's type table
   * @param first - the entry its kind names first: its element's, its key's or its inner type's
   * @param second - a Dict's value's entry
   */
  define(kind: "Array" | "Set" | "Dict" | "Ref", typeTable: EastTypeValue[], first: number, second = -1): void {
    const key = `${kind} ${first} ${second}`;
    let type = this.typeOf.get(key);
    if (type === undefined) {
      if (first >= typeTable.length || second >= typeTable.length) {
        throw new Error(`beast2 v4: a ${kind} row names type table entry ${Math.max(first, second)} of ${typeTable.length}`);
      }
      type = (kind === "Dict"
        ? variant(kind, { key: typeTable[first]!, value: typeTable[second]! })
        : variant(kind, typeTable[first]!)) as EastTypeValue;
      this.typeOf.set(key, type);
    }
    this.types.push(type);
  }

  /**
   * Names a row: the container a value or another row holds.
   *
   * @param row - the row
   * @param as - the type it is named as
   * @param values - the decoded rows
   * @returns its container
   * @throws {Beast2LimitError} When it was named before
   * @throws {Error} When there is no such row, or it is not of the type it is named as
   */
  take(row: number, as: EastTypeValue, values: any[]): any {
    const named = this.named ??= new Uint8Array(this.types.length);
    if (row >= named.length) throw new Error(`Invalid mutable value table index ${row} (table has ${named.length} entries)`);
    if (named[row] !== 0) this.limits.backReference(row);
    named[row] = 1;
    const type = this.types[row]!;
    let matched = this.matched.get(type);
    if (matched === undefined || !matched.has(as)) {
      if (!isTypeValueEqual(type, as)) {
        throw new Error(`beast2 v4: the value table's row ${row} is a ${printTypeValue(type)}, named as a ${printTypeValue(as)}`);
      }
      if (matched === undefined) this.matched.set(type, matched = new Set());
      matched.add(as);
    }
    return values[row];
  }
}

// =============================================================================
// Value encoder factory
// =============================================================================

/**
 * The IR's codec for one codec build: built the first time a function type
 * needs it, then shared by every other function type the build reaches. A
 * function value carries its IR, so each function type used to build the whole
 * IRType codec of its own — a type holding many function fields paid for it
 * once per field, and UIComponentType holds 727. It is built in the build's own
 * recursion context, as each function type's was: the value table's entries
 * resolve the IR's recursive types through that context. The context is the
 * key, since a build threads one through every call.
 */
const irEncoderOfBuild = new WeakMap<Map<bigint, ValueEncoder>, ValueEncoder>();
const irDecoderOfBuild = new WeakMap<Map<bigint, ValueDecoder>, ValueDecoder>();

/** The IR's encoder for the build whose recursion context is `typeCtx`. */
function irEncoderFor(typeCtx: Map<bigint, ValueEncoder>): ValueEncoder {
  let enc = irEncoderOfBuild.get(typeCtx);
  if (enc === undefined) {
    enc = buildEncoder(irTypeValue, typeCtx);
    irEncoderOfBuild.set(typeCtx, enc);
  }
  return enc;
}

/** The IR's decoder for the build whose recursion context is `typeCtx`. */
function irDecoderFor(typeCtx: Map<bigint, ValueDecoder>): ValueDecoder {
  let dec = irDecoderOfBuild.get(typeCtx);
  if (dec === undefined) {
    dec = buildDecoder(irTypeValue, typeCtx);
    irDecoderOfBuild.set(typeCtx, dec);
  }
  return dec;
}

/**
 * The codecs of what functions captured, each held for as long as its type is:
 * a captured value's type is read with its function's IR, a new object at
 * every decode, and a codec outlives the values it decoded.
 */
type CaptureCodecs<Codec> = WeakMap<EastTypeValue, Codec>;

/**
 * Build a value encoder closure tree for the given type.
 * The tree is built once and reused for every encode call.
 *
 * @param type - the type to encode
 * @param typeCtx - recursive-type resolution context shared across the tree
 * @returns the encoder closure
 * @internal Exported for the codec's own specs.
 */
export function buildEncoder(type: EastTypeValue, typeCtx: Map<bigint, ValueEncoder> = new Map()): ValueEncoder {
  switch (type.type) {
    case "Never":
      return () => { throw new Error("Cannot encode value of type Never"); };

    case "Null":
      return () => {};

    case "Boolean":
      return (value, writer) => writer.writeUint8(value ? 1 : 0);

    case "Integer":
      return (value, writer) => writer.writeZigzag(value);

    case "Float":
      return (value, writer) => writer.writeFloat64LE(value);

    case "String":
      return (value: string, writer: BufferWriter, ctx: EncodeContext) => {
        let idx = ctx.stringTable.get(value);
        if (idx === undefined) {
          idx = ctx.stringTable.size;
          ctx.stringTable.set(value, idx);
        }
        writer.writeVarint(idx);
      };

    case "DateTime":
      return (value, writer) => writer.writeZigzag(BigInt(value.valueOf()));

    case "Blob":
      return (value, writer) => {
        writer.writeVarint(value.length);
        writer.writeBytes(value);
      };

    case "Ref":
    case "Array":
    case "Set":
    case "Dict": {
      // v4: all mutable containers are in the value table, encoded as varint(index)
      return (value, writer, ctx) => {
        const idx = ctx.indexMap.get(value);
        if (idx === undefined) throw new InternalError(`Mutable ${type.type} not found in value table during encode`);
        writer.writeVarint(idx);
      };
    }

    case "Struct": {
      const fieldEncoders: [string, ValueEncoder][] = [];
      const ret: ValueEncoder = (value, writer, ctx) => {
        for (const [name, enc] of fieldEncoders) enc(value[name], writer, ctx);
      };

      for (const { name, type: fieldType } of type.value) {
        fieldEncoders.push([name, buildEncoder(fieldType, typeCtx)]);
      }

      return ret;
    }

    case "Variant": {
      const caseEncoders: Record<string, ValueEncoder> = {};
      const caseTags: Record<string, number> = {};
      const ret: ValueEncoder = (value, writer, ctx) => {
        writer.writeVarint(caseTags[value.type]!);
        caseEncoders[value.type]!(value.value, writer, ctx);
      };

      for (let i = 0; i < type.value.length; i++) {
        const { name, type: caseType } = type.value[i]!;
        caseTags[name] = i;
        caseEncoders[name] = buildEncoder(caseType, typeCtx);
      }

      return ret;
    }

    case "Recursive": {
      if ((type.value as any).type === "wrapper") {
        let inner: ValueEncoder;
        const ret: ValueEncoder = (value, writer, ctx) => inner(value, writer, ctx);
        typeCtx.set((type.value as any).value.id as bigint, ret);
        inner = buildEncoder((type.value as any).value.inner, typeCtx);
        return ret;
      }
      const target = typeCtx.get((type.value as any).value as bigint);
      if (!target) throw new InternalError("Recursive type context not found during encoder build");
      return target;
    }

    case "Function":
    case "AsyncFunction": {
      // The build's one IR encoder, in its typeCtx so recursive types resolve.
      const fnIrEncoder = irEncoderFor(typeCtx);
      const captureEncoderCache: CaptureCodecs<ValueEncoder> = new WeakMap();

      return (value: any, writer: BufferWriter, ctx: EncodeContext) => {
        const ir = value[EAST_IR_SYMBOL] as FunctionIR | AsyncFunctionIR | undefined;
        if (!ir) throw new Error(`Cannot serialize function: no IR attached (${describeNoIrValue(value)})`);

        fnIrEncoder(ir, writer, ctx);

        const captures = value[EAST_CAPTURES_SYMBOL] as RuntimeContext | undefined;
        const captureList = ir.value.captures;
        writer.writeVarint(captureList.length);

        for (const captureVar of captureList) {
          const name = captureVar.value.name;
          const captureType = captureVar.value.type as EastTypeValue;

          if (!captures) throw new InternalError("Function has captures but no EAST_CAPTURES_SYMBOL");
          const entry = captures[name];
          if (!entry) throw new InternalError(`Capture '${name}' not found`);

          let enc = captureEncoderCache.get(captureType);
          if (!enc) {
            enc = buildEncoder(captureType, typeCtx);
            captureEncoderCache.set(captureType, enc);
          }
          enc(entry.value, writer, ctx);
        }
      };
    }

    case "Vector":
      return (value, writer) => {
        writer.writeVarint(value.length);
        writer.writeBytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      };

    case "Matrix":
      return (value, writer) => {
        writer.writeVarint(value.rows);
        writer.writeVarint(value.cols);
        writer.writeBytes(new Uint8Array(value.data.buffer, value.data.byteOffset, value.data.byteLength));
      };

    default:
      throw new Error(`Unknown type: ${(type as any).type}`);
  }
}

// =============================================================================
// Value decoder factory
// =============================================================================

/**
 * Build a value decoder closure tree for the given type.
 * The tree is built once and reused for every decode call.
 *
 * @param type - the type to decode
 * @param typeCtx - recursive-type resolution context shared across the tree
 * @returns the decoder closure
 * @internal Exported for the codec's own specs.
 */
export function buildDecoder(type: EastTypeValue, typeCtx: Map<bigint, ValueDecoder> = new Map()): ValueDecoder {
  switch (type.type) {
    case "Never":
      return () => { throw new Error("Cannot decode value of type Never"); };

    case "Null":
      return () => null;

    case "Boolean":
      return (reader) => reader.readBoolean();

    case "Integer":
      return (reader) => reader.readZigzag();

    case "Float":
      return (reader) => reader.readFloat64LE();

    case "String":
      return (reader: BufferReader, ctx: DecodeContext) => {
        const idx = reader.readVarint();
        if (idx >= ctx.stringTable.length) throw new Error(`String table index ${idx} out of bounds (table has ${ctx.stringTable.length} entries)`);
        return ctx.stringTable[idx]!;
      };

    case "DateTime":
      return (reader, ctx) => {
        const date = storedDateTime(reader.readZigzag());
        if (ctx.frozen) Object.freeze(date);
        return date;
      };

    case "Blob":
      return (reader, ctx) => {
        const bytes = reader.readBytes(reader.readVarint());
        // Typed arrays with elements cannot be Object.freeze'd — brand instead.
        if (ctx.frozen) markFrozen(bytes);
        return bytes;
      };

    case "Ref":
    case "Array":
    case "Set":
    case "Dict": {
      // v4: mutable containers are read as varint(table_index) — the actual
      // content was decoded from the mutable_value_table_section.
      return (reader, ctx) => {
        const idx = reader.readVarint();
        if (idx >= ctx.mutableValues.length) throw new Error(`Invalid mutable value table index ${idx} (table has ${ctx.mutableValues.length} entries)`);
        if (ctx.rows !== undefined) return ctx.rows.take(idx, type, ctx.mutableValues);
        return ctx.mutableValues[idx];
      };
    }

    case "Struct": {
      const fields = type.value as { name: string; type: EastTypeValue }[];
      const names: string[] = [];
      const decoders: ValueDecoder[] = [];
      const ret: ValueDecoder = (reader, ctx) => {
        const result: Record<string, any> = {};
        for (let i = 0; i < names.length; i++) result[names[i]!] = decoders[i]!(reader, ctx);
        if (ctx.frozen) Object.freeze(result);
        return result;
      };

      for (const { name, type: fieldType } of fields) {
        names.push(name);
        decoders.push(buildDecoder(fieldType, typeCtx));
      }

      return ret;
    }

    case "Variant": {
      const caseDecoders: [string, ValueDecoder][] = [];
      const ret: ValueDecoder = (reader, ctx) => {
        const tagIndex = reader.readVarint();
        if (tagIndex >= caseDecoders.length) throw new Error(`Invalid variant tag ${tagIndex}`);
        const [caseName, caseDec] = caseDecoders[tagIndex]!;
        const v = variant(caseName, caseDec(reader, ctx));
        if (ctx.frozen) Object.freeze(v);
        return v;
      };

      for (const { name, type: caseType } of type.value) {
        caseDecoders.push([name, buildDecoder(caseType, typeCtx)]);
      }

      return ret;
    }

    case "Recursive": {
      if ((type.value as any).type === "wrapper") {
        let inner: ValueDecoder;
        const ret: ValueDecoder = (reader, ctx) => inner(reader, ctx);
        typeCtx.set((type.value as any).value.id as bigint, ret);
        inner = buildDecoder((type.value as any).value.inner, typeCtx);
        return ret;
      }
      const target = typeCtx.get((type.value as any).value as bigint);
      if (!target) throw new InternalError("Recursive type context not found during decoder build");
      return target;
    }

    case "Function":
    case "AsyncFunction": {
      const isAsync = type.type === "AsyncFunction";
      const fnType = type;
      const fnIrDecoder = irDecoderFor(typeCtx);
      const captureDecoderCache: CaptureCodecs<ValueDecoder> = new WeakMap();

      return (reader: BufferReader, ctx: DecodeContext) => {
        // A program is never frozen: to compile it, its nodes are marked in
        // place. Its lists come out of the value table, which froze them and
        // the nodes in them, so a frozen decode takes a copy of it. What the
        // function captured is frozen as all else is.
        const wasFrozen = ctx.frozen;
        ctx.frozen = false;
        try {
          const read = fnIrDecoder(reader, ctx) as FunctionIR | AsyncFunctionIR;
          const ir = wasFrozen ? mapLocIds(read, (id) => id) as FunctionIR | AsyncFunctionIR : read;

          if (ir.type !== (isAsync ? "AsyncFunction" : "Function")) {
            throw new Error(`Expected ${fnType.type} IR, got ${ir.type}`);
          }

          // Decode captures
          const captureCount = reader.readVarint();
          if (captureCount !== ir.value.captures.length) {
            throw new Error(`Capture count mismatch: IR has ${ir.value.captures.length}, data has ${captureCount}`);
          }

          const captureContext: RuntimeContext = {};
          const typeContext: Record<string, EastTypeValue> = {};
          ctx.frozen = wasFrozen;

          for (const captureVar of ir.value.captures) {
            const name = captureVar.value.name;
            const captureType = captureVar.value.type as EastTypeValue;

            // Get or build cached decoder for this capture type
            let dec = captureDecoderCache.get(captureType);
            if (!dec) {
              dec = buildDecoder(captureType, typeCtx);
              captureDecoderCache.set(captureType, dec);
            }
            const captureValue = dec(reader, ctx);

            captureContext[name] = captureVar.value.mutable
              ? variant("boxed", captureValue)
              : variant("value", captureValue);
            if (wasFrozen) Object.freeze(captureContext[name]);
            typeContext[name] = captureType;
          }

          return finishDecodedFunction(ir, isAsync, captureContext, typeContext, ctx, ctx.sourceMap);
        } finally {
          ctx.frozen = wasFrozen;
        }
      };
    }

    case "Vector": {
      const elemType = type.value.type;
      const bpe = elemType === "Float" ? 8 : elemType === "Integer" ? 8 : 1;
      return (reader, ctx) => {
        const len = reader.readVarint();
        const raw = new Uint8Array(reader.readBytesView(len * bpe));
        const vec = elemType === "Float" ? new Float64Array(raw.buffer, 0, len)
          : elemType === "Integer" ? new BigInt64Array(raw.buffer, 0, len)
          : new Uint8ClampedArray(raw.buffer, 0, len);
        // Typed arrays with elements cannot be Object.freeze'd — brand instead.
        if (ctx.frozen) markFrozen(vec);
        return vec;
      };
    }

    case "Matrix": {
      const elemType = type.value.type;
      const bpe = elemType === "Float" ? 8 : elemType === "Integer" ? 8 : 1;
      return (reader, ctx) => {
        const rows = reader.readVarint();
        const cols = reader.readVarint();
        const raw = new Uint8Array(reader.readBytesView(rows * cols * bpe));
        const m = elemType === "Float" ? matrix(new Float64Array(raw.buffer, 0, rows * cols), rows, cols)
          : elemType === "Integer" ? matrix(new BigInt64Array(raw.buffer, 0, rows * cols), rows, cols)
          : matrix(new Uint8ClampedArray(raw.buffer, 0, rows * cols), rows, cols);
        if (ctx.frozen) {
          markFrozen(m.data);
          Object.freeze(m);
        }
        return m;
      };
    }

    default:
      throw new Error(`Unknown type: ${(type as any).type}`);
  }
}

// =============================================================================
// Mutable value table section (v4)
// =============================================================================

function writeValueTableEntry(entry: ValueTableEntry, writer: BufferWriter, ctx: EncodeContext, encTypeCtx: Map<bigint, ValueEncoder>): void {
  const type = entry.type;
  const value = entry.value;

  // Write kind tag
  writer.writeUint8(entry.kind);

  // Element encoder — handles both inline (non-mutable) and table-ref (mutable) cases
  const encodeElem = (elemType: EastTypeValue, val: any, w: BufferWriter, c: EncodeContext) => {
    if (isMutableType(elemType)) {
      const idx = c.indexMap.get(val);
      if (idx === undefined) throw new InternalError("Nested mutable value not in value table");
      w.writeVarint(idx);
    } else {
      buildEncoder(elemType, encTypeCtx)(val, w, c);
    }
  };

  // Element types are named by table index; `add` is idempotent, so a type
  // already in the table (the root closure, or an earlier entry's) is reused
  // and a new one (a capture type, say) is appended canonically.
  switch (type.type) {
    case "Array": {
      writer.writeVarint(ctx.typeTable.add(type.value));
      writer.writeVarint(value.length);
      for (const item of value) encodeElem(type.value, item, writer, ctx);
      break;
    }
    case "Set": {
      writer.writeVarint(ctx.typeTable.add(type.value));
      writer.writeVarint(value.size);
      for (const key of value) encodeElem(type.value, key, writer, ctx);
      break;
    }
    case "Dict": {
      const keyIdx = ctx.typeTable.add(type.value.key);
      const valIdx = ctx.typeTable.add(type.value.value);
      writer.writeVarint(keyIdx);
      writer.writeVarint(valIdx);
      writer.writeVarint(value.size);
      for (const [k, v] of value) {
        encodeElem(type.value.key, k, writer, ctx);
        encodeElem(type.value.value, v, writer, ctx);
      }
      break;
    }
    case "Ref": {
      writer.writeVarint(ctx.typeTable.add(type.value));
      encodeElem(type.value, value.value, writer, ctx);
      break;
    }
  }
}

/** Decoder closure trees derived from one decoded type table. */
interface TableDecoders {
  /** Recursive-wrapper id → decoder, shared so cross-type recursion resolves
   *  (e.g. IR arrays inside Functions reference both IRType and EastTypeType). */
  decTypeCtx: Map<bigint, ValueDecoder>;
  /** Type-table index → decoder; most entries share a type. */
  decoderCache: Map<number, ValueDecoder>;
}

/** Built decoder trees, keyed on the decoded type table itself.
 *
 * These trees were rebuilt on EVERY decode, which for a large recursive
 * schema is the dominant cost of decoding at all: a UIComponentType blob
 * (1127 type-table entries, 5 recursive wrappers) spent ~200 ms per decode
 * with 86% of it in buildDecoder plus the GC churn from the closures it
 * allocates — while east-c, whose decoder is a switch over types and
 * allocates nothing, decoded the same blob in 0.04 ms.
 *
 * Decoders take their DecodeContext as a parameter and close over nothing
 * per-decode, so they are safe to share. The key is the type-table array,
 * which the section skip-cache (#417) returns as one frozen instance per
 * distinct schema — so repeat decodes of a schema hit this cache, and a
 * genuinely new schema simply builds once. */
const tableDecoderCache = new WeakMap<object, TableDecoders>();

function decodersForTypeTable(typeTable: EastTypeValue[]): TableDecoders {
  const cached = tableDecoderCache.get(typeTable as object);
  if (cached) return cached;
  const decTypeCtx = new Map<bigint, ValueDecoder>();
  for (const t of typeTable) {
    if (t.type === "Recursive" && (t.value as any)?.type === "wrapper") {
      buildDecoder(t, decTypeCtx);
    }
  }
  const entry: TableDecoders = { decTypeCtx, decoderCache: new Map<number, ValueDecoder>() };
  tableDecoderCache.set(typeTable as object, entry);
  return entry;
}

/**
 * An Array's or a Set's row type, built only when a limit's refusal names it.
 *
 * Built here, apart from the table's loop, so that the loop's own variables
 * are captured by no closure: a variable a closure captures lives in a context
 * V8 makes for each pass through its block, which an unlimited decode would
 * pay for on every row.
 *
 * @param kind - the row's kind
 * @param typeTable - the blob's type table
 * @param elem - its element's entry
 * @returns the row's type, when called
 */
function lazyRowType(kind: "Array" | "Set", typeTable: EastTypeValue[], elem: number): () => EastTypeValue {
  return () => variant(kind, typeTable[elem]!) as EastTypeValue;
}

/**
 * A Dict's row type, built only when a limit's refusal names it, as
 * {@link lazyRowType} builds an Array's.
 *
 * @param typeTable - the blob's type table
 * @param key - its key's entry
 * @param value - its value's entry
 * @returns the row's type, when called
 */
function lazyDictRowType(typeTable: EastTypeValue[], key: number, value: number): () => EastTypeValue {
  return () => variant("Dict", { key: typeTable[key]!, value: typeTable[value]! }) as EastTypeValue;
}

function readMutableValueTableSection(reader: BufferReader, ctx: DecodeContext): void {
  const sectionByteLength = reader.readVarint();
  const sectionEnd = reader.offset + sectionByteLength;
  const entryCount = reader.readVarint();

  if (entryCount === 0) {
    if (reader.offset !== sectionEnd) throw new Error(`Value table section size mismatch`);
    return;
  }

  // Two-pass decode: pre-allocate all containers, then fill elements.
  // Each entry is prefixed with varint(byte_length), enabling trivial skip in pass 1.

  // Pass 1: read entry headers, pre-allocate empty containers, skip element data by byte length.
  // Under limits, the table's rows and each collection's count are held to them
  // before anything is allocated.
  const limits = ctx.limits;
  if (limits !== undefined) limits.table(entryCount, "containers");
  // A decode reading no back-reference names each row once, as its type.
  const rows = limits !== undefined && !limits.backReferences ? new RowsNamed(limits) : undefined;
  ctx.rows = rows;
  const entryOffsets: number[] = new Array(entryCount);
  const entryLengths: number[] = new Array(entryCount);

  for (let i = 0; i < entryCount; i++) {
    const entryByteLength = reader.readVarint();
    const entryStart = reader.offset;
    const kindTag = reader.readUint8();

    switch (kindTag) {
      case TAG_ARRAY: {
        const elemIdx = reader.readVarint();
        const count = reader.readVarint();
        if (limits !== undefined) limits.admit(count, count, lazyRowType("Array", ctx.typeTable, elemIdx));
        if (rows !== undefined) rows.define("Array", ctx.typeTable, elemIdx);
        ctx.mutableValues.push(new Array(count));
        break;
      }
      case TAG_SET: {
        // Sets and Dicts are ORDERED by East's total order — a decoded one
        // must be a SortedSet/SortedMap, not a plain Set/Map. A plain
        // container preserves wire order instead, which (a) violates the
        // ordering invariant every East-created collection holds (see
        // compile.ts) and (b) made TS re-encode a value to different bytes
        // than east-c, whose btrees always sort. That broke cross-runtime
        // byte parity, and with it content-addressing.
        const setElemIdx = reader.readVarint();
        const count = reader.readVarint(); // SortedSet doesn't pre-allocate
        if (limits !== undefined) limits.admit(count, count, lazyRowType("Set", ctx.typeTable, setElemIdx));
        if (rows !== undefined) rows.define("Set", ctx.typeTable, setElemIdx);
        ctx.mutableValues.push(new SortedSet<any>(undefined, compareFor(ctx.typeTable[setElemIdx]!)));
        break;
      }
      case TAG_DICT: {
        const dictKeyIdx = reader.readVarint();
        const dictValIdx = reader.readVarint();
        const count = reader.readVarint();
        if (limits !== undefined) limits.admit(count, count, lazyDictRowType(ctx.typeTable, dictKeyIdx, dictValIdx));
        if (rows !== undefined) rows.define("Dict", ctx.typeTable, dictKeyIdx, dictValIdx);
        ctx.mutableValues.push(new SortedMap<any, any>(undefined, compareFor(ctx.typeTable[dictKeyIdx]!)));
        break;
      }
      case TAG_REF: {
        const innerIdx = reader.readVarint();
        if (rows !== undefined) rows.define("Ref", ctx.typeTable, innerIdx);
        ctx.mutableValues.push(ref(undefined as any));
        break;
      }
      default:
        throw new Error(`Unknown value table kind tag 0x${kindTag.toString(16)}`);
    }

    entryOffsets[i] = entryStart;
    entryLengths[i] = entryByteLength;
    // Skip to next entry using byte length
    reader.offset = entryStart + entryByteLength;
  }

  if (reader.offset !== sectionEnd) {
    throw new Error(`Value table section size mismatch: expected ${sectionEnd}, got ${reader.offset}`);
  }

  // Decoder trees for the decoded type table, shared across decodes of the
  // same schema (see decodersForTypeTable).
  const { decTypeCtx, decoderCache } = decodersForTypeTable(ctx.typeTable);
  const getCachedDecoder = (typeIdx: number): ValueDecoder => {
    let dec = decoderCache.get(typeIdx);
    if (!dec) {
      dec = buildDecoder(ctx.typeTable[typeIdx]!, decTypeCtx);
      decoderCache.set(typeIdx, dec);
    }
    return dec;
  };
  // Pass 2: fill elements in REVERSE order — children (higher indices) before parents.
  // The walker produces parents-before-children, so reversing ensures a parent's
  // element decoders (e.g., Function compilers) see fully-populated child entries.
  for (let i = entryCount - 1; i >= 0; i--) {
    const r = new BufferReader(reader.buffer, entryOffsets[i]!);
    const kindTag = r.readUint8();

    switch (kindTag) {
      case TAG_ARRAY: {
        const elemTypeIdx = r.readVarint();
        const elemType = ctx.typeTable[elemTypeIdx]!;
        const count = r.readVarint();
        const arr = ctx.mutableValues[i]! as any[];
        const isMut = isMutableType(elemType);
        const dec = isMut ? null : getCachedDecoder(elemTypeIdx);
        // A row a row holds is read unchecked, as it always has been, unless
        // the decode reads no back-reference; the check is a loop of its own,
        // so an unchecked fill runs the loop it always ran.
        if (isMut && rows !== undefined) {
          for (let j = 0; j < count; j++) arr[j] = rows.take(r.readVarint(), elemType, ctx.mutableValues);
          break;
        }
        for (let j = 0; j < count; j++) {
          arr[j] = isMut ? ctx.mutableValues[r.readVarint()] : dec!(r, ctx);
        }
        break;
      }
      case TAG_SET: {
        const elemTypeIdx = r.readVarint();
        const elemType = ctx.typeTable[elemTypeIdx]!;
        const count = r.readVarint();
        const set = ctx.mutableValues[i]! as SortedSet<any>;
        const isMut = isMutableType(elemType);
        const dec = isMut ? null : getCachedDecoder(elemTypeIdx);
        if (isMut && rows !== undefined) {
          for (let j = 0; j < count; j++) set.add(rows.take(r.readVarint(), elemType, ctx.mutableValues));
          break;
        }
        for (let j = 0; j < count; j++) {
          set.add(isMut ? ctx.mutableValues[r.readVarint()] : dec!(r, ctx));
        }
        break;
      }
      case TAG_DICT: {
        const keyTypeIdx = r.readVarint();
        const valTypeIdx = r.readVarint();
        const keyType = ctx.typeTable[keyTypeIdx]!;
        const valType = ctx.typeTable[valTypeIdx]!;
        const count = r.readVarint();
        const map = ctx.mutableValues[i]! as SortedMap<any, any>;
        const keyMut = isMutableType(keyType);
        const valMut = isMutableType(valType);
        const keyDec = keyMut ? null : getCachedDecoder(keyTypeIdx);
        const valDec = valMut ? null : getCachedDecoder(valTypeIdx);
        if ((keyMut || valMut) && rows !== undefined) {
          for (let j = 0; j < count; j++) {
            const k = keyMut ? rows.take(r.readVarint(), keyType, ctx.mutableValues) : keyDec!(r, ctx);
            const v = valMut ? rows.take(r.readVarint(), valType, ctx.mutableValues) : valDec!(r, ctx);
            map.set(k, v);
          }
          break;
        }
        for (let j = 0; j < count; j++) {
          const k = keyMut ? ctx.mutableValues[r.readVarint()] : keyDec!(r, ctx);
          const v = valMut ? ctx.mutableValues[r.readVarint()] : valDec!(r, ctx);
          map.set(k, v);
        }
        break;
      }
      case TAG_REF: {
        const innerTypeIdx = r.readVarint();
        const innerType = ctx.typeTable[innerTypeIdx]!;
        const rv = ctx.mutableValues[i]! as { value: any };
        if (isMutableType(innerType)) {
          rv.value = rows === undefined ? ctx.mutableValues[r.readVarint()] : rows.take(r.readVarint(), innerType, ctx.mutableValues);
        } else {
          rv.value = getCachedDecoder(innerTypeIdx)(r, ctx);
        }
        break;
      }
    }

    // Reverse fill order means entry i is complete here (its children carry
    // higher indices and froze on their own iterations).
    if (ctx.frozen) Object.freeze(ctx.mutableValues[i]);
  }
}

// =============================================================================
// Public API — Encode (v4 container)
// =============================================================================

/** Cached root-closure type table + its serialized section bytes, keyed on
 *  the type object handed to {@link encodeBeast2V4For} (#417). The curried
 *  encoder already amortized the closure build within one closure; this
 *  extends it across closures, and lets an encode whose value walk added no
 *  types reuse the serialized section bytes verbatim. */
interface BaseTypeTableEntry {
  builder: TypeTableBuilder;
  rootIdx: number;
  sectionBytes: Uint8Array;
}

const baseTypeTableCache = new WeakMap<object, BaseTypeTableEntry>();

function baseTypeTableFor(type: EastTypeValue | EastType, typeValue: EastTypeValue): BaseTypeTableEntry {
  const cached = baseTypeTableCache.get(type as object);
  if (cached) return cached;
  const builder = new TypeTableBuilder();
  const rootIdx = builder.add(typeValue);
  const sw = new BufferWriter();
  writeTypeTableSection(rootIdx, builder.entries, sw);
  const entry: BaseTypeTableEntry = { builder, rootIdx, sectionBytes: sw.toUint8Array() };
  baseTypeTableCache.set(type as object, entry);
  return entry;
}

/**
 * Builds a v4-container encoder closure for the given type.
 *
 * @param type - the root East type (as `EastType` or `EastTypeValue`)
 * @param options - optional explicit source map to embed
 * @returns a reusable function encoding values of `type` to v4 beast2 bytes
 */
export function encodeBeast2V4For(type: EastTypeValue, options?: { sourceMap?: SourceMap | null }): (value: any) => Uint8Array
export function encodeBeast2V4For<T extends EastType>(type: T, options?: { sourceMap?: SourceMap | null }): (value: ValueTypeOf<T>) => Uint8Array
export function encodeBeast2V4For(type: EastTypeValue | EastType, options?: { sourceMap?: SourceMap | null }): (value: any) => Uint8Array {
  const typeValue = isVariant(type) ? type as EastTypeValue : toEastTypeValue(type as EastType);
  // Build encoder tree once at setup — save the typeCtx for reuse by value table entries
  const setupTypeCtx = new Map<bigint, ValueEncoder>();
  const valueEncoder = buildEncoder(typeValue, setupTypeCtx);

  // Root-closure type table (stable across encode calls AND closures — #417).
  const base = baseTypeTableFor(type, typeValue);
  const baseRootIdx = base.rootIdx;
  const baseEntryCount = base.builder.entries.length;

  return (value: any) => {
    const builder = base.builder.clone();
    const stringTable = new Map<string, number>();
    // Build the mutable value table by walking the value graph.
    // The walk also discovers the source map from any function in the value graph.
    const vtResult = buildValueTable(value, typeValue, builder);
    const vtEntries = vtResult.entries;
    const indexMap = buildIndexMap(vtEntries);

    // Source map: explicit option > root value > discovered during walk > null
    const sourceMap = options?.sourceMap
      ?? (value?.[EAST_SOURCE_MAP_SYMBOL] as SourceMap | undefined)
      ?? vtResult.sourceMap
      ?? null;
    const ctx: EncodeContext = { indexMap, typeTable: builder, stringTable };

    // Encode value table entries FIRST — this discovers types and strings
    // from inside mutable containers (which are varint refs in the value stream)
    const vtWriter = new BufferWriter();
    vtWriter.writeVarint(vtEntries.length);
    for (const entry of vtEntries) {
      // Buffer each entry, then write varint(byte_length) + entry bytes
      const entryWriter = new BufferWriter();
      writeValueTableEntry(entry, entryWriter, ctx, setupTypeCtx);
      const entryBytes = entryWriter.toUint8Array();
      vtWriter.writeVarint(entryBytes.length);
      vtWriter.writeBytes(entryBytes);
    }

    // Encode the value stream (mutable containers are written as varint indices)
    const valueWriter = new BufferWriter();
    valueEncoder(value, valueWriter, ctx);

    // Source map filenames must be added to stringTable before writing string table section
    const smWriter = new BufferWriter();
    writeSourceMapSection(sourceMap, stringTable, smWriter);

    // Write the final blob: magic + type table + string table + source map + value table + value data
    const writer = new BufferWriter();
    writer.writeBytes(MAGIC_BYTES);
    if (builder.entries.length === baseEntryCount) {
      // The value walk added no types — the section is the cached root
      // closure, byte for byte (#417).
      writer.writeBytes(base.sectionBytes);
    } else {
      writeTypeTableSection(baseRootIdx, builder.entries, writer);
    }
    writeStringTableSection(stringTable, writer);
    writer.writeBytes(smWriter.toUint8Array());
    // Write value table section with byte-length prefix
    const vtBytes = vtWriter.toUint8Array();
    writer.writeVarint(vtBytes.length);
    writer.writeBytes(vtBytes);
    writer.writeBytes(valueWriter.toUint8Array());

    return writer.toUint8Array();
  };
}

// =============================================================================
// Public API — Decode (v4 container, known type)
// =============================================================================

/**
 * Builds a v4-container decoder closure for the given type.
 *
 * @param type - the expected root East type (as `EastType` or `EastTypeValue`)
 * @param options - decode options (platform functions for decoded functions)
 * @returns a reusable function decoding v4 beast2 bytes to values of `type`
 */
export function decodeBeast2V4For(type: EastTypeValue, options?: Beast2DecodeOptions): (data: Uint8Array) => any
export function decodeBeast2V4For<T extends EastType>(type: T, options?: Beast2DecodeOptions): (data: Uint8Array) => ValueTypeOf<T>
export function decodeBeast2V4For(type: EastTypeValue | EastType, options?: Beast2DecodeOptions): (data: Uint8Array) => any {
  if (!isVariant(type)) type = toEastTypeValue(type);
  const typeValue = type as EastTypeValue;

  // Pre-build value decoder once (reused on every decode call)
  const valueDecoder = buildDecoder(typeValue);
  const platformCtx = buildPlatformContext(options);

  return (data: Uint8Array) => {
    verifyMagic(data);

    const limits = decodeLimitsOf(options);
    const reader = new BufferReader(data, MAGIC_BYTES.length);
    const { rootType, typeTable } = readTypeTableSection(reader, limits?.maxTypeSectionBytes);
    checkDecodeType(rootType, typeValue);
    const stringTable = readStringTableSection(reader, limits);
    const sourceMap = readSourceMapSection(reader, stringTable);

    const ctx: DecodeContext = {
      mutableValues: [],
      typeTable,
      stringTable,
      sourceMap,
      frozen: options?.frozen ?? false,
      ...platformCtx,
      limits,
    };
    readMutableValueTableSection(reader, ctx);
    const value = valueDecoder(reader, ctx);

    if (reader.offset !== data.length) {
      throw new Error(`${data.length - reader.offset} trailing bytes at offset ${reader.offset}`);
    }

    return value;
  };
}

// =============================================================================
// Public API — IR + source map (v4 container)
// =============================================================================

/**
 * Decodes a v4 IRType blob and returns both the IR value and the decoded
 * source map. Backs the version-agnostic `decodeEastIR` / `decodeAsyncEastIR`.
 *
 * @param data - a v4 beast2 blob whose root is a Function/AsyncFunction IR
 * @returns the decoded IR value and the blob's source map (or `null`)
 */
export function decodeIRWithSourceMapV4(data: Uint8Array): { ir: any; sourceMap: SourceMap | null } {
  verifyMagic(data);
  const reader = new BufferReader(data, MAGIC_BYTES.length);
  const { rootType, typeTable } = readTypeTableSection(reader);
  checkDecodeType(rootType, irTypeValue);
  const stringTable = readStringTableSection(reader);
  const sourceMap = readSourceMapSection(reader, stringTable);

  const valueDecoder = buildDecoder(irTypeValue);
  const ctx: DecodeContext = {
    mutableValues: [],
    typeTable,
    stringTable,
    sourceMap,
    frozen: false,
    ...buildPlatformContext(),
  };
  readMutableValueTableSection(reader, ctx);
  const ir = valueDecoder(reader, ctx);
  if (reader.offset !== data.length) {
    throw new Error(`${data.length - reader.offset} trailing bytes at offset ${reader.offset}`);
  }
  return { ir, sourceMap };
}

/**
 * Reads the root type a v4 blob's header declares, without decoding the
 * value — the type table section sits right after the magic.
 *
 * @param data - a v4 beast2 blob
 * @param maxTypeSectionBytes - the most bytes the type table section may hold;
 *   when given, parses without populating the process type-section cache
 * @returns the declared root type
 * @throws {Beast2LimitError} When the type table section exceeds
 *   `maxTypeSectionBytes`.
 * @throws {Error} When the data is not a v4 container or its type table is
 *   malformed.
 */
export function readBeast2V4Type(data: Uint8Array, maxTypeSectionBytes?: number): EastTypeValue {
  verifyMagic(data);
  return readTypeTableSection(new BufferReader(data, MAGIC_BYTES.length), maxTypeSectionBytes).rootType;
}

// =============================================================================
// Public API — Decode (v4 container, self-describing)
// =============================================================================

/**
 * Decodes a self-describing v4 blob using its embedded root type.
 *
 * @param data - a v4 beast2 blob
 * @param options - decode options (platform functions for decoded functions)
 * @returns the blob's root type and decoded value
 */
export function decodeBeast2V4(data: Uint8Array, options?: Beast2DecodeOptions): { type: EastTypeValue; value: any } {
  verifyMagic(data);

  const limits = decodeLimitsOf(options);
  const reader = new BufferReader(data, MAGIC_BYTES.length);
  const { rootType, typeTable } = readTypeTableSection(reader, limits?.maxTypeSectionBytes);
  const stringTable = readStringTableSection(reader, limits);
  const sourceMap = readSourceMapSection(reader, stringTable);

  const valueDecoder = buildDecoder(rootType);
  const ctx: DecodeContext = {
    mutableValues: [],
    typeTable,
    stringTable,
    sourceMap,
    frozen: options?.frozen ?? false,
    ...buildPlatformContext(options),
    limits,
  };
  readMutableValueTableSection(reader, ctx);
  const value = valueDecoder(reader, ctx);

  if (reader.offset !== data.length) {
    throw new Error(`${data.length - reader.offset} trailing bytes at offset ${reader.offset}`);
  }

  return { type: rootType, value };
}
