/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Streaming CSV readers for East types (sync and async, pure Web/ES APIs).
 *
 * A cursor-based pull row scanner ({@link CsvRowScanner}) extracts one raw
 * record at a time with O(single row) memory across arbitrary chunk boundaries
 * (including 1-byte chunks splitting BOM, CRLF, RFC 4180 doubled quotes,
 * backslash escapes, and multi-byte UTF-8 sequences). The same row decoder
 * backs {@link CsvReader}, {@link AsyncCsvReader}, {@link decodeCsvRowsFor},
 * and {@link decodeCsvFor}.
 */

import { isVariant, variant } from "../containers/variant.js";
import { markFrozen } from "../frozen.js";
import { toEastTypeValue, type EastTypeValue, type StructTypeValue, type VariantTypeValue } from "../type_of_type.js";
import type { StructType, ValueTypeOf } from "../types.js";
import {
  CsvError,
  csvParseOptionsToValue,
  resolveParseConfig,
  type CsvLocation,
  type CsvParseConfigType,
  type CsvParseOptions,
} from "./csv_types.js";
import { jsonParseDateTime } from "./json.js";
import type { AbortSignalLike } from "./json_reader.js";

/** Maximum Unicode code points shown for an offending cell in a CsvError message. */
const QUOTE_MAX = 200;

/** Internal sentinel signaling the driver must supply more input bytes. */
const NEED_MORE = Symbol("NEED_MORE");
type NeedMore = typeof NEED_MORE;

/** Internal sentinel signaling clean end of input. */
const SCAN_EOF = Symbol("SCAN_EOF");
type ScanEof = typeof SCAN_EOF;

/** Private frozen `none` singleton so the exported mutable `none` is never frozen. */
const FROZEN_NONE = Object.freeze(variant("none", null));

const CSV_DECIMAL_FLOAT_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const KNOWN_PARSE_CONFIG_KEYS = [
  "delimiter",
  "quoteChar",
  "escapeChar",
  "newline",
  "hasHeader",
  "nullStrings",
  "skipEmptyLines",
  "skipShortRows",
  "trimFields",
  "columnMapping",
  "strict",
  "defaults",
] as const;

/**
 * Options for streaming CSV decoders.
 */
export interface CsvStreamOptions {
  /** Whether to deeply freeze decoded row structs and nested values (default `false`). */
  frozen?: boolean;
  /**
   * Maximum raw bytes permitted for a single CSV record (header or data row),
   * excluding leading BOM and row-terminating `\r`/`\n`/`\r\n`. `undefined` = unbounded.
   */
  maxRowBytes?: number;
  /**
   * Maximum consecutive skipped rows (`skipEmptyLines` or `skipShortRows`)
   * permitted before failing with {@link CsvError}. `undefined` = unbounded.
   */
  maxConsecutiveSkippedRows?: number;
  /** Optional cancellation signal checked before each chunk pull. */
  signal?: AbortSignalLike;
}

/** Options accepted by {@link CsvReader} static openers (synchronous). */
export type CsvReaderOptions = Omit<CsvStreamOptions, "signal">;

function checkAborted(signal?: AbortSignalLike): void {
  if (!signal || !signal.aborted) return;
  if (typeof signal.throwIfAborted === "function") {
    signal.throwIfAborted();
  }
  if (signal.reason !== undefined) throw signal.reason;
  const err = new Error("The operation was aborted");
  err.name = "AbortError";
  throw err;
}

function validateLimit(name: string, value: number | undefined): number {
  if (value === undefined) return Infinity;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
  return value;
}

/**
 * Clips an offending cell or header value to {@link QUOTE_MAX} Unicode code
 * points + `…`, escaping embedded NUL bytes as `\\0` for cross-runtime parity
 * with NUL-terminated C error messages.
 */
export function clipCsvValue(text: string): string {
  let count = 0;
  let end = text.length;
  for (let i = 0; i < text.length; i++) {
    if (++count > QUOTE_MAX) { end = i; break; }
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
  }
  const sliced = end === text.length ? text : text.slice(0, end) + "…";
  return sliced.includes("\0") ? sliced.replaceAll("\0", () => "\\0") : sliced;
}

/** Trims ASCII whitespace (`[ \t\r\n\f\v]`) only — never U+FEFF or U+00A0. */
export function trimAsciiWhitespace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end) {
    const c = value.charCodeAt(start);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0b || c === 0x0c) {
      start++;
    } else {
      break;
    }
  }
  while (end > start) {
    const c = value.charCodeAt(end - 1);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0b || c === 0x0c) {
      end--;
    } else {
      break;
    }
  }
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

/**
 * Validates that a CSV control character option (`delimiter`, `quoteChar`, or
 * `escapeChar`) is a single ASCII byte in `0x01..0x7F` other than CR or LF.
 *
 * @internal
 */
export function validateCsvCharOption(
  name: "delimiter" | "quoteChar" | "escapeChar",
  value: string,
): number {
  if (value.length !== 1) {
    throw new CsvError(`${name} must be a single ASCII character other than CR, LF, or NUL`);
  }
  const code = value.charCodeAt(0);
  if (code < 0x01 || code > 0x7f || code === 0x0d || code === 0x0a) {
    throw new CsvError(`${name} must be a single ASCII character other than CR, LF, or NUL`);
  }
  return code;
}

/**
 * Whether `type` is an exact `Option<T>` (`Variant{ none: Null, some: T }`).
 *
 * @internal
 */
export function isCsvOptionTypeValue(type: EastTypeValue): type is VariantTypeValue {
  if (type.type !== "Variant") return false;
  return type.value.length === 2
    && type.value[0]?.name === "none"
    && type.value[0]?.type.type === "Null"
    && type.value[1]?.name === "some";
}

function isSupportedCsvBaseType(type: EastTypeValue): boolean {
  switch (type.type) {
    case "Null":
    case "Boolean":
    case "Integer":
    case "Float":
    case "String":
    case "DateTime":
    case "Blob":
      return true;
    default:
      return false;
  }
}

/**
 * Whether `type` is one of the 7 supported CSV primitives or a single layer of
 * `Option<primitive>` (rejecting `Never`, nested `Option<Option<T>>`, and containers).
 *
 * @internal
 */
export function isSupportedCsvFieldTypeValue(type: EastTypeValue): boolean {
  if (isSupportedCsvBaseType(type)) return true;
  if (isCsvOptionTypeValue(type)) {
    return isSupportedCsvBaseType(type.value[1]!.type);
  }
  return false;
}

/**
 * Resolves either a plain {@link CsvParseOptions} or an East
 * `ValueTypeOf<CsvParseConfigType>` into resolved parse options.
 *
 * @internal
 */
export function resolveAnyCsvParseConfig(
  config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
): ReturnType<typeof resolveParseConfig> {
  if (config === undefined) {
    return resolveParseConfig(csvParseOptionsToValue());
  }
  const rec = config as Record<string, unknown>;
  let hasVariant = false;
  let hasPlain = false;
  for (const key of KNOWN_PARSE_CONFIG_KEYS) {
    if (!(key in rec) || rec[key] === undefined) continue;
    if (isVariant(rec[key])) hasVariant = true;
    else hasPlain = true;
  }
  if (hasVariant && hasPlain) {
    throw new CsvError("CSV parse config cannot mix East Option variants with plain options");
  }
  if (hasVariant) {
    return resolveParseConfig(config as ValueTypeOf<CsvParseConfigType>);
  }
  return resolveParseConfig(csvParseOptionsToValue(config as CsvParseOptions));
}

// =============================================================================
// Typed Field Parsing & Default Value Handling
// =============================================================================

/**
 * Parses one CSV cell against a base primitive type, returning the decoded East
 * value or `{ error: string }` carrying the bare reason (no `"CSV error: "` or
 * location suffix).
 */
function parseCsvBaseValue(
  value: string,
  baseType: EastTypeValue,
  frozen: boolean,
): { ok: true; value: unknown } | { ok: false; error: string } {
  switch (baseType.type) {
    case "Null":
      if (value !== "" && value !== "null") {
        return { ok: false, error: `expected null, got '${clipCsvValue(value)}'` };
      }
      return { ok: true, value: null };

    case "Boolean":
      if (value === "true") return { ok: true, value: true };
      if (value === "false") return { ok: true, value: false };
      return { ok: false, error: `expected 'true' or 'false', got '${clipCsvValue(value)}'` };

    case "Integer": {
      if (!/^-?\d+$/.test(value)) {
        return { ok: false, error: `expected integer, got '${clipCsvValue(value)}'` };
      }
      // Guard against huge-digit BigInt allocations before range checking.
      let start = value.charCodeAt(0) === 0x2d ? 1 : 0;
      while (start < value.length - 1 && value.charCodeAt(start) === 0x30) start++;
      if (value.length - start > 19) {
        return { ok: false, error: `integer out of range, got '${clipCsvValue(value)}'` };
      }
      const n = BigInt(value);
      if (n < -9223372036854775808n || n > 9223372036854775807n) {
        return { ok: false, error: `integer out of range, got '${clipCsvValue(value)}'` };
      }
      return { ok: true, value: n };
    }

    case "Float": {
      if (value === "NaN") return { ok: true, value: NaN };
      if (value === "Infinity") return { ok: true, value: Infinity };
      if (value === "-Infinity") return { ok: true, value: -Infinity };
      if (value === "-0" || value === "-0.0") return { ok: true, value: -0 };
      if (!CSV_DECIMAL_FLOAT_RE.test(value)) {
        return { ok: false, error: `expected float, got '${clipCsvValue(value)}'` };
      }
      const num = Number(value);
      if (Number.isNaN(num)) {
        return { ok: false, error: `expected float, got '${clipCsvValue(value)}'` };
      }
      return { ok: true, value: num };
    }

    case "String":
      return { ok: true, value };

    case "DateTime": {
      const ms = jsonParseDateTime(value, true);
      if (typeof ms !== "number") {
        return { ok: false, error: `expected ISO 8601 date, got '${clipCsvValue(value)}'` };
      }
      const d = new Date(ms);
      if (frozen) Object.freeze(d);
      return { ok: true, value: d };
    }

    case "Blob": {
      if (!value.startsWith("0x")) {
        return { ok: false, error: `expected hex string starting with '0x', got '${clipCsvValue(value)}'` };
      }
      const hex = value.slice(2);
      if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
        return { ok: false, error: `invalid hex string '${clipCsvValue(value)}'` };
      }
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
      }
      if (frozen) markFrozen(bytes);
      return { ok: true, value: bytes };
    }

    default:
      return { ok: false, error: `unsupported field type ${baseType.type}` };
  }
}

type CellParseResult = { ok: true; value: unknown } | { ok: false; error: string };
type CellDecoder = (raw: string) => CellParseResult;

function createCellDecoder(
  type: EastTypeValue,
  fieldName: string,
  nullSet: Set<string>,
  trimFields: boolean,
  frozen: boolean,
): CellDecoder {
  const isOption = isCsvOptionTypeValue(type);
  const baseType = isOption ? type.value[1]!.type : type;

  return (value: string): CellParseResult => {
    if (trimFields) value = trimAsciiWhitespace(value);
    if (nullSet.size > 0 && nullSet.has(value)) {
      if (isOption) return { ok: true, value: frozen ? FROZEN_NONE : variant("none", null) };
      return { ok: false, error: `null value for required field '${fieldName}'` };
    }
    const parsed = parseCsvBaseValue(value, baseType, frozen);
    if (!parsed.ok) return parsed;
    if (isOption) {
      const v = variant("some", parsed.value);
      if (frozen) Object.freeze(v);
      return { ok: true, value: v };
    }
    return parsed;
  };
}

/** Clones mutable default values (`Date`, `Uint8Array`, non-frozen `Option`) so rows never alias defaults. */
function cloneDefaultForRow(value: unknown, isOption: boolean, baseKind: string, frozen: boolean): unknown {
  if (frozen) return value;
  if (isOption) {
    const v = value as { type: string; value: unknown };
    if (v.type === "none") return variant("none", null);
    return variant("some", cloneBase(v.value, baseKind));
  }
  return cloneBase(value, baseKind);
}

function cloneBase(value: unknown, baseKind: string): unknown {
  if (baseKind === "DateTime") return new Date((value as Date).getTime());
  if (baseKind === "Blob") return new Uint8Array(value as Uint8Array);
  return value;
}

// =============================================================================
// Cursor-Based Pull Row Scanner (O(single row) memory, 1-byte-chunk safe)
// =============================================================================

/**
 * Pull-based byte-level CSV record scanner.
 *
 * @remarks
 * Stops immediately upon completing one record (`nextRow()`) so `open()` reads
 * only the header row and `more()` buffers at most one non-skipped data row.
 * Explicitly separates `pendingQuote` (`escapeChar === quoteChar`) from
 * `inEscape` (`escapeChar !== quoteChar`) and tracks `atFieldStart`.
 */
class CsvRowScanner {
  private readonly delimCode: number;
  private readonly quoteCode: number;
  private readonly escapeCode: number;
  private readonly sameEscape: boolean;
  private readonly maxRowBytes: number;

  private buf: Uint8Array = new Uint8Array(0);
  private pos = 0;
  private eof = false;

  /** Leading UTF-8 BOM probe state (`0..2` collecting, `3` done). */
  private bomPhase: 0 | 1 | 2 | 3 = 0;
  private bomSaved: number[] = [];

  /** Per-row framing state. */
  private pendingCr = false;
  private inQuote = false;
  private pendingQuote = false;
  private inEscape = false;
  private atFieldStart = true;
  private rowHasBytes = false;
  private rowBytes = 0;
  private fields: Uint8Array[] = [];
  private fieldBuf = new Uint8Array(64);
  private fieldLen = 0;

  constructor(delimCode: number, quoteCode: number, escapeCode: number, maxRowBytes: number) {
    this.delimCode = delimCode;
    this.quoteCode = quoteCode;
    this.escapeCode = escapeCode;
    this.sameEscape = escapeCode === quoteCode;
    this.maxRowBytes = maxRowBytes;
  }

  clear(): void {
    this.buf = new Uint8Array(0);
    this.pos = 0;
    this.eof = true;
    this.bomPhase = 3;
    this.bomSaved = [];
    this.pendingCr = false;
    this.inQuote = false;
    this.pendingQuote = false;
    this.inEscape = false;
    this.atFieldStart = true;
    this.rowHasBytes = false;
    this.rowBytes = 0;
    this.fields = [];
    this.fieldLen = 0;
  }

  feed(chunk: Uint8Array | null): void {
    if (chunk === null) {
      this.eof = true;
      return;
    }
    if (chunk.length === 0) return;
    if (this.pos >= this.buf.length) {
      this.buf = chunk;
      this.pos = 0;
    } else {
      const rem = this.buf.length - this.pos;
      const next = new Uint8Array(rem + chunk.length);
      next.set(this.buf.subarray(this.pos), 0);
      next.set(chunk, rem);
      this.buf = next;
      this.pos = 0;
    }
  }

  private pushFieldByte(b: number): void {
    if (this.fieldLen >= this.fieldBuf.length) {
      const next = new Uint8Array(this.fieldBuf.length * 2);
      next.set(this.fieldBuf);
      this.fieldBuf = next;
    }
    this.fieldBuf[this.fieldLen++] = b;
  }

  private commitField(): void {
    this.fields.push(this.fieldBuf.slice(0, this.fieldLen));
    this.fieldLen = 0;
    this.atFieldStart = true;
  }

  private finishRow(): Uint8Array[] {
    this.commitField();
    const out = this.fields;
    this.fields = [];
    this.rowHasBytes = false;
    this.rowBytes = 0;
    this.inQuote = false;
    this.pendingQuote = false;
    this.inEscape = false;
    this.atFieldStart = true;
    return out;
  }

  private chargeRowByte(): void {
    this.rowBytes++;
    if (this.rowBytes > this.maxRowBytes) {
      throw new CsvError(`row exceeds maximum size of ${this.maxRowBytes} bytes`);
    }
  }

  /**
   * Processes one byte `b` through the CSV framing state machine.
   * Returns a completed raw row if `b` terminated a row, or `null` otherwise.
   */
  private processByte(b: number): Uint8Array[] | null {
    // Handle LF completing a previous CR line ending (not part of the new row).
    if (this.pendingCr) {
      this.pendingCr = false;
      if (b === 0x0a) return null;
    }

    // RFC 4180 doubled-quote disambiguation (escapeCode === quoteCode).
    if (this.pendingQuote) {
      this.pendingQuote = false;
      if (b === this.quoteCode) {
        this.chargeRowByte();
        this.pushFieldByte(this.quoteCode);
        return null;
      }
      // Previous quote closed the quoted field; process `b` unquoted below.
      this.inQuote = false;
    }

    if (this.inQuote) {
      this.chargeRowByte();
      if (this.inEscape) {
        this.inEscape = false;
        if (b === this.quoteCode) {
          this.pushFieldByte(this.quoteCode);
          return null;
        }
        if (b === this.escapeCode) {
          this.pushFieldByte(this.escapeCode);
          return null;
        }
        // Escape followed by another byte: emit literal escape, then handle `b` inside quotes.
        this.pushFieldByte(this.escapeCode);
        this.pushFieldByte(b);
        return null;
      }
      if (this.sameEscape) {
        if (b === this.quoteCode) {
          this.pendingQuote = true;
          return null;
        }
        this.pushFieldByte(b);
        return null;
      } else {
        if (b === this.escapeCode) {
          this.inEscape = true;
          return null;
        }
        if (b === this.quoteCode) {
          this.inQuote = false;
          return null;
        }
        this.pushFieldByte(b);
        return null;
      }
    }

    // Unquoted state.
    if (b === 0x0d) {
      this.pendingCr = true;
      return this.finishRow();
    }
    if (b === 0x0a) {
      return this.finishRow();
    }
    this.rowHasBytes = true;
    this.chargeRowByte();
    if (b === this.quoteCode && this.atFieldStart) {
      this.inQuote = true;
      this.atFieldStart = false;
      return null;
    }
    if (b === this.delimCode) {
      this.commitField();
      return null;
    }
    this.atFieldStart = false;
    this.pushFieldByte(b);
    return null;
  }

  /**
   * Pulls at most one raw CSV record (`Uint8Array[]`), returning {@link NEED_MORE}
   * if more input bytes are required or {@link SCAN_EOF} when input is exhausted.
   */
  nextRow(): Uint8Array[] | NeedMore | ScanEof {
    // Stage 1: resolve optional leading 3-byte UTF-8 BOM (0xEF 0xBB 0xBF).
    while (this.bomPhase < 3) {
      if (this.pos >= this.buf.length) {
        if (!this.eof) return NEED_MORE;
        // Stream ended before 3 bytes: replay any saved non-BOM bytes.
        this.bomPhase = 3;
        if (this.bomSaved.length > 0) {
          const replay = new Uint8Array(this.bomSaved);
          this.bomSaved = [];
          this.buf = replay;
          this.pos = 0;
        }
        break;
      }
      const b = this.buf[this.pos]!;
      const expected = this.bomPhase === 0 ? 0xef : this.bomPhase === 1 ? 0xbb : 0xbf;
      if (b === expected) {
        this.pos++;
        this.bomSaved.push(b);
        this.bomPhase = (this.bomPhase + 1) as 1 | 2 | 3;
        if (this.bomPhase === 3) {
          this.bomSaved = []; // Full UTF-8 BOM matched and discarded.
        }
      } else {
        this.bomPhase = 3;
        if (this.bomSaved.length > 0) {
          const rem = this.buf.length - this.pos;
          const combined = new Uint8Array(this.bomSaved.length + rem);
          for (let i = 0; i < this.bomSaved.length; i++) combined[i] = this.bomSaved[i]!;
          combined.set(this.buf.subarray(this.pos), this.bomSaved.length);
          this.bomSaved = [];
          this.buf = combined;
          this.pos = 0;
        }
      }
    }

    // Stage 2: scan bytes until one record completes.
    for (;;) {
      while (this.pos < this.buf.length) {
        const b = this.buf[this.pos++]!;
        const row = this.processByte(b);
        if (row !== null) return row;
      }
      if (!this.eof) return NEED_MORE;

      // EOF handling.
      this.pendingCr = false;
      if (this.pendingQuote) {
        this.pendingQuote = false;
        this.inQuote = false;
      }
      if (this.inQuote) {
        this.inQuote = false;
        this.inEscape = false;
        this.rowHasBytes = false;
        this.fields = [];
        this.fieldLen = 0;
        throw new CsvError("unclosed quote at end of file");
      }
      if (this.rowHasBytes) {
        return this.finishRow();
      }
      return SCAN_EOF;
    }
  }
}

// =============================================================================
// Shared CSV Core (header validation, skip rules, UTF-8 decode, struct build)
// =============================================================================

interface FieldPlan {
  name: string;
  isOptional: boolean;
  baseKind: string;
  decoder: CellDecoder;
  hasDefault: boolean;
  defaultValue: unknown;
  headerIndex: number; // -1 when absent from header
}

function isRawEmptyRow(cells: Uint8Array[]): boolean {
  if (cells.length === 0) return true;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i]!.length > 0) return false;
  }
  return true;
}

class CsvStreamCore {
  readonly rowType: EastTypeValue;
  private readonly scanner: CsvRowScanner;
  private readonly frozen: boolean;
  private readonly hasHeader: boolean;
  private readonly skipEmptyLines: boolean;
  private readonly skipShortRows: boolean;
  private readonly strict: boolean;
  private readonly columnMapping: Map<string, string>;
  private readonly maxConsecutiveSkippedRows: number;

  private readonly plans: FieldPlan[];
  private minRequiredFields = 0;
  private headerReady = false;

  /** Strict UTF-8 decoder (preserves U+FEFF inside cells, rejects invalid UTF-8). */
  private readonly utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });

  /** Prefetch state: at most one decoded-string row OR one deferred CsvError. */
  private pendingCells: string[] | null = null;
  private pendingError: CsvError | null = null;
  private exhausted = false;
  /** Logical 1-based data row counter (excluding header and skipped rows). */
  private rowNum = 1;
  /** Consecutive skipped rows since the last non-skipped row (persists across NEED_MORE). */
  private consecutiveSkipped = 0;

  constructor(
    structType: StructType | EastTypeValue,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ) {
    const tv = isVariant(structType) ? (structType as EastTypeValue) : toEastTypeValue(structType as StructType);
    if (tv.type !== "Struct") {
      throw new CsvError("expected Struct type for CSV rows");
    }
    this.rowType = tv;
    const fields = (tv as StructTypeValue).value;

    for (const { name, type: fieldType } of fields) {
      if (!isSupportedCsvFieldTypeValue(fieldType)) {
        throw new CsvError(`field '${name}' has unsupported type`);
      }
    }

    const resolved = resolveAnyCsvParseConfig(config);
    const delimCode = validateCsvCharOption("delimiter", resolved.delimiter);
    const quoteCode = validateCsvCharOption("quoteChar", resolved.quoteChar);
    const escapeCode = validateCsvCharOption("escapeChar", resolved.escapeChar);
    if (delimCode === quoteCode) {
      throw new CsvError("delimiter and quoteChar must differ");
    }

    this.frozen = options?.frozen ?? false;
    const maxRowBytes = validateLimit("maxRowBytes", options?.maxRowBytes);
    this.maxConsecutiveSkippedRows = validateLimit("maxConsecutiveSkippedRows", options?.maxConsecutiveSkippedRows);

    this.hasHeader = resolved.hasHeader;
    this.skipEmptyLines = resolved.skipEmptyLines;
    this.skipShortRows = resolved.skipShortRows;
    this.strict = resolved.strict;
    this.columnMapping = resolved.columnMapping;

    const nullSet = new Set<string>(resolved.nullStrings);

    this.plans = fields.map(({ name, type }, idx) => {
      const isOptional = isCsvOptionTypeValue(type);
      const baseKind = isOptional ? type.value[1]!.type.type : type.type;
      const decoder = createCellDecoder(type, name, nullSet, resolved.trimFields, this.frozen);
      const defaultText = resolved.defaults.get(name);
      let hasDefault = false;
      let defaultValue: unknown = undefined;
      if (defaultText !== undefined) {
        const res = decoder(defaultText);
        if (!res.ok) {
          throw new CsvError(`invalid default for column '${name}': ${res.error}`);
        }
        hasDefault = true;
        defaultValue = res.value;
      }
      return {
        name,
        isOptional,
        baseKind,
        decoder,
        hasDefault,
        defaultValue,
        headerIndex: idx,
      };
    });

    this.scanner = new CsvRowScanner(delimCode, quoteCode, escapeCode, maxRowBytes);

    if (!this.hasHeader) {
      this.finalizeHeaderPlan();
      this.headerReady = true;
    }
  }

  clear(): void {
    this.scanner.clear();
    this.pendingCells = null;
    this.pendingError = null;
    this.exhausted = true;
  }

  feed(chunk: Uint8Array | null): void {
    this.scanner.feed(chunk);
  }

  private decodeCellsUtf8(rawCells: Uint8Array[], rowForError: number | null): string[] {
    const out = new Array<string>(rawCells.length);
    for (let c = 0; c < rawCells.length; c++) {
      try {
        out[c] = this.utf8Decoder.decode(rawCells[c]!);
      } catch {
        if (rowForError === null) {
          throw new CsvError("invalid UTF-8");
        }
        throw new CsvError("invalid UTF-8", { row: rowForError, column: c });
      }
    }
    return out;
  }

  private finalizeHeaderPlan(): void {
    let minReq = 0;
    for (const p of this.plans) {
      if (p.headerIndex >= 0 && !p.isOptional && p.headerIndex >= minReq) {
        minReq = p.headerIndex + 1;
      }
    }
    this.minRequiredFields = minReq;
  }

  /** Steps header reading/validation during open; returns NEED_MORE or undefined. */
  stepOpen(): void | NeedMore {
    if (this.headerReady) return;
    const raw = this.scanner.nextRow();
    if (raw === NEED_MORE) return NEED_MORE;
    if (raw === SCAN_EOF) {
      throw new CsvError("empty input (no header row)");
    }
    if (isRawEmptyRow(raw)) {
      throw new CsvError("empty header row");
    }
    const headerNames = this.decodeCellsUtf8(raw, null).map(h => this.columnMapping.get(h) ?? h);

    // First matching header column wins (matching east-c).
    const headerToIndex = new Map<string, number>();
    for (let i = 0; i < headerNames.length; i++) {
      const h = headerNames[i]!;
      if (!headerToIndex.has(h)) headerToIndex.set(h, i);
    }

    const structFieldSet = new Set<string>();
    for (const p of this.plans) {
      structFieldSet.add(p.name);
      const hi = headerToIndex.get(p.name);
      if (hi === undefined) {
        if (!p.isOptional && !p.hasDefault) {
          throw new CsvError(`missing required column '${p.name}'`);
        }
        p.headerIndex = -1;
      } else {
        p.headerIndex = hi;
      }
    }

    if (this.strict) {
      for (const h of headerNames) {
        if (!structFieldSet.has(h)) {
          throw new CsvError(`unexpected column '${clipCsvValue(h)}' in strict mode`);
        }
      }
    }

    this.finalizeHeaderPlan();
    this.headerReady = true;
  }

  /**
   * Prefetches at most one non-skipped data row (or caches one deferred CsvError
   * for `next()` to surface). Returns `boolean | NEED_MORE`.
   */
  stepMore(): boolean | NeedMore {
    if (this.pendingCells !== null || this.pendingError !== null) return true;
    if (this.exhausted) return false;

    for (;;) {
      let raw: Uint8Array[] | NeedMore | ScanEof;
      try {
        raw = this.scanner.nextRow();
      } catch (err) {
        if (err instanceof CsvError) {
          this.pendingError = err;
          return true;
        }
        throw err;
      }
      if (raw === NEED_MORE) return NEED_MORE;
      if (raw === SCAN_EOF) {
        this.exhausted = true;
        return false;
      }
      if (this.skipEmptyLines && isRawEmptyRow(raw)) {
        this.consecutiveSkipped++;
        if (this.consecutiveSkipped > this.maxConsecutiveSkippedRows) {
          this.pendingError = new CsvError(`exceeded maximum of ${this.maxConsecutiveSkippedRows} consecutive skipped rows`);
          return true;
        }
        continue;
      }
      if (this.skipShortRows && raw.length < this.minRequiredFields) {
        this.consecutiveSkipped++;
        if (this.consecutiveSkipped > this.maxConsecutiveSkippedRows) {
          this.pendingError = new CsvError(`exceeded maximum of ${this.maxConsecutiveSkippedRows} consecutive skipped rows`);
          return true;
        }
        continue;
      }

      try {
        this.pendingCells = this.decodeCellsUtf8(raw, this.rowNum);
      } catch (err) {
        if (err instanceof CsvError) {
          this.pendingError = err;
          return true;
        }
        throw err;
      }
      this.consecutiveSkipped = 0;
      return true;
    }
  }

  /**
   * Consumes and decodes the next row (calling `stepMore()` first if needed).
   * Returns `{ value } | NEED_MORE`, or throws on error/exhaustion.
   */
  stepNext(): { value: unknown } | NeedMore {
    const has = this.stepMore();
    if (has === NEED_MORE) return NEED_MORE;

    if (this.pendingError !== null) {
      const err = this.pendingError;
      this.pendingError = null;
      this.exhausted = true;
      throw err;
    }
    if (!has || this.pendingCells === null) {
      throw new Error("the reader is exhausted");
    }

    const rowFields = this.pendingCells;
    this.pendingCells = null;
    const rowNum = this.rowNum;
    this.rowNum++;

    const row: Record<string, unknown> = {};
    for (const p of this.plans) {
      if (p.headerIndex < 0) {
        row[p.name] = p.hasDefault
          ? cloneDefaultForRow(p.defaultValue, p.isOptional, p.baseKind, this.frozen)
          : (this.frozen ? FROZEN_NONE : variant("none", null));
      } else if (p.headerIndex >= rowFields.length) {
        if (p.isOptional) {
          row[p.name] = this.frozen ? FROZEN_NONE : variant("none", null);
        } else {
          const loc: CsvLocation = { row: rowNum, column: p.headerIndex, columnName: p.name };
          throw new CsvError(`row has ${rowFields.length} fields, expected at least ${p.headerIndex + 1}`, loc);
        }
      } else {
        const res = p.decoder(rowFields[p.headerIndex]!);
        if (res.ok) {
          row[p.name] = res.value;
        } else if (p.hasDefault) {
          row[p.name] = cloneDefaultForRow(p.defaultValue, p.isOptional, p.baseKind, this.frozen);
        } else {
          const loc: CsvLocation = { row: rowNum, column: p.headerIndex, columnName: p.name };
          throw new CsvError(res.error, loc);
        }
      }
    }

    if (this.frozen) Object.freeze(row);
    return { value: row };
  }
}

// =============================================================================
// Public synchronous reader: CsvReader
// =============================================================================

/**
 * Synchronous pull reader over a CSV byte stream, decoding one typed struct row
 * at a time in O(single row) memory.
 *
 * @typeParam T - The decoded row type
 */
export class CsvReader<T = unknown> {
  private readonly core: CsvStreamCore;
  private readonly iterator: Iterator<Uint8Array>;
  private closed = false;

  private constructor(
    structType: StructType | EastTypeValue,
    chunks: Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ) {
    this.core = new CsvStreamCore(structType, config, options);
    this.iterator = chunks[Symbol.iterator]();
  }

  /** The row `StructType` this reader was opened with (as `EastTypeValue`). */
  get rowType(): EastTypeValue {
    return this.core.rowType;
  }

  private pullOnce(): void {
    const next = this.iterator.next();
    this.core.feed(next.done === true ? null : next.value);
  }

  /**
   * Opens a CSV byte stream, validating schema, options, defaults, and header row.
   *
   * @param structType - The East `StructType` (or `EastTypeValue`) of each row
   * @param chunks - Synchronous byte chunks
   * @param config - Optional CSV parse options or East `CsvParseConfigType` value
   * @param options - Optional freezing and row-size limits
   * @returns An open {@link CsvReader}
   * @throws {CsvError} On invalid schema, config, defaults, or header
   */
  static open<S extends StructType>(
    structType: S,
    chunks: Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<ValueTypeOf<S>>;
  static open(
    structType: EastTypeValue,
    chunks: Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<unknown>;
  static open(
    structType: StructType | EastTypeValue,
    chunks: Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<unknown> {
    const reader = new CsvReader(structType, chunks, config, options);
    try {
      while (reader.core.stepOpen() === NEED_MORE) {
        reader.pullOnce();
      }
      return reader;
    } catch (err) {
      reader.#closeQuietly();
      throw err;
    }
  }

  /**
   * Opens an in-memory UTF-8 CSV byte buffer for row-by-row reading.
   *
   * @param structType - The East `StructType` (or `EastTypeValue`) of each row
   * @param bytes - UTF-8 CSV bytes
   * @param config - Optional CSV parse options or East `CsvParseConfigType` value
   * @param options - Optional freezing and row-size limits
   * @returns An open {@link CsvReader}
   */
  static openBytes<S extends StructType>(
    structType: S,
    bytes: Uint8Array,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<ValueTypeOf<S>>;
  static openBytes(
    structType: EastTypeValue,
    bytes: Uint8Array,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<unknown>;
  static openBytes(
    structType: StructType | EastTypeValue,
    bytes: Uint8Array,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<unknown> {
    return CsvReader.open(structType as any, bytes.length > 0 ? [bytes] : [], config, options);
  }

  /**
   * Opens an in-memory CSV string for row-by-row reading.
   *
   * @param structType - The East `StructType` (or `EastTypeValue`) of each row
   * @param text - CSV text
   * @param config - Optional CSV parse options or East `CsvParseConfigType` value
   * @param options - Optional freezing and row-size limits
   * @returns An open {@link CsvReader}
   */
  static openText<S extends StructType>(
    structType: S,
    text: string,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<ValueTypeOf<S>>;
  static openText(
    structType: EastTypeValue,
    text: string,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<unknown>;
  static openText(
    structType: StructType | EastTypeValue,
    text: string,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvReaderOptions,
  ): CsvReader<unknown> {
    const bytes = text.length > 0 ? new TextEncoder().encode(text) : new Uint8Array(0);
    return CsvReader.openBytes(structType as any, bytes, config, options);
  }

  /**
   * Whether another data row (or deferred row fault) remains in the stream.
   *
   * @returns `true` while rows remain; idempotent if called repeatedly
   */
  more(): boolean {
    if (this.closed) return false;
    for (;;) {
      const r = this.core.stepMore();
      if (r !== NEED_MORE) return r;
      this.pullOnce();
    }
  }

  /**
   * Decodes and returns the next row struct.
   *
   * @returns The decoded row value
   * @throws {CsvError} On malformed syntax, UTF-8 error, or field-type mismatch
   * @throws {Error} When the reader is exhausted (`"the reader is exhausted"`) or closed (`"the reader is closed"`)
   */
  next(): T {
    if (this.closed) throw new Error("the reader is closed");
    for (;;) {
      const r = this.core.stepNext();
      if (r !== NEED_MORE) return r.value as T;
      this.pullOnce();
    }
  }

  /** Closes the reader and releases the underlying byte iterator. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.core.clear();
    this.iterator.return?.();
  }

  #closeQuietly(): void {
    try {
      this.close();
    } catch {
      // Preserve the primary error already being unwound.
    }
  }
}

// Module-private hooks so internal helpers stay out of the public `.d.ts`.
let closeAsyncCsvQuietly!: (reader: AsyncCsvReader<unknown>) => Promise<void>;

// =============================================================================
// Public asynchronous reader: AsyncCsvReader
// =============================================================================

/**
 * Asynchronous pull reader over a CSV byte stream (`AsyncIterable<Uint8Array>`
 * or `Iterable<Uint8Array>`), decoding one typed row at a time.
 *
 * @typeParam T - The decoded row type
 */
export class AsyncCsvReader<T = unknown> {
  private readonly core: CsvStreamCore;
  private readonly iterator: AsyncIterator<Uint8Array> | Iterator<Uint8Array>;
  private readonly signal: AbortSignalLike | undefined;
  private closed = false;

  private constructor(
    structType: StructType | EastTypeValue,
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvStreamOptions,
  ) {
    this.core = new CsvStreamCore(structType, config, options);
    this.signal = options?.signal;
    this.iterator = Symbol.asyncIterator in chunks
      ? (chunks as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
      : (chunks as Iterable<Uint8Array>)[Symbol.iterator]();
  }

  /** The row `StructType` this reader was opened with (as `EastTypeValue`). */
  get rowType(): EastTypeValue {
    return this.core.rowType;
  }

  private async pullOnce(): Promise<void> {
    checkAborted(this.signal);
    const next = await this.iterator.next();
    checkAborted(this.signal);
    this.core.feed(next.done === true ? null : next.value);
  }

  /**
   * Opens a CSV byte stream, validating schema, options, defaults, and header row.
   *
   * @param structType - The East `StructType` (or `EastTypeValue`) of each row
   * @param chunks - Async or sync byte chunks
   * @param config - Optional CSV parse options or East `CsvParseConfigType` value
   * @param options - Optional freezing, row-size, skipped-row, and abort-signal options
   * @returns An open {@link AsyncCsvReader}
   * @throws {CsvError} On invalid schema, config, defaults, or header
   */
  static open<S extends StructType>(
    structType: S,
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvStreamOptions,
  ): Promise<AsyncCsvReader<ValueTypeOf<S>>>;
  static open(
    structType: EastTypeValue,
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvStreamOptions,
  ): Promise<AsyncCsvReader<unknown>>;
  static async open(
    structType: StructType | EastTypeValue,
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
    options?: CsvStreamOptions,
  ): Promise<AsyncCsvReader<unknown>> {
    checkAborted(options?.signal);
    const reader = new AsyncCsvReader(structType, chunks, config, options);
    try {
      while (reader.core.stepOpen() === NEED_MORE) {
        await reader.pullOnce();
      }
      return reader;
    } catch (err) {
      await reader.#closeQuietly();
      throw err;
    }
  }

  /**
   * Whether another data row (or deferred row fault) remains in the stream.
   *
   * @returns `true` while rows remain
   */
  async more(): Promise<boolean> {
    if (this.closed) return false;
    checkAborted(this.signal);
    for (;;) {
      const r = this.core.stepMore();
      if (r !== NEED_MORE) return r;
      await this.pullOnce();
    }
  }

  /**
   * Decodes and returns the next row struct.
   *
   * @returns The decoded row value
   * @throws {CsvError} On malformed syntax, UTF-8 error, or field-type mismatch
   * @throws {Error} When the reader is exhausted (`"the reader is exhausted"`) or closed (`"the reader is closed"`)
   */
  async next(): Promise<T> {
    if (this.closed) throw new Error("the reader is closed");
    checkAborted(this.signal);
    for (;;) {
      const r = this.core.stepNext();
      if (r !== NEED_MORE) return r.value as T;
      await this.pullOnce();
    }
  }

  /** Closes the reader and releases the underlying byte iterator. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.core.clear();
    await this.iterator.return?.();
  }

  async #closeQuietly(): Promise<void> {
    try {
      await this.close();
    } catch {
      // Preserve the primary error already being unwound.
    }
  }

  static {
    closeAsyncCsvQuietly = (reader) => reader.#closeQuietly();
  }
}

// =============================================================================
// High-level async stream decoder: decodeCsvRowsFor
// =============================================================================

/**
 * Validates `structType`, `config`, and `options` eagerly and returns the
 * normalized `EastTypeValue` for the row struct.
 *
 * @internal
 */
export function validateCsvStreamConfig(
  structType: StructType | EastTypeValue,
  config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
  options?: CsvStreamOptions,
): EastTypeValue {
  return new CsvStreamCore(structType, config, options).rowType;
}

/**
 * Builds a streaming CSV row decoder: `read(chunks)` yields typed row structs
 * one at a time in O(single row) memory.
 *
 * @param structType - The East `StructType` (or `EastTypeValue`) of each row
 * @param config - Optional plain {@link CsvParseOptions} or East `CsvParseConfigType` value
 * @param options - Optional freezing, row-size, skipped-row, and abort-signal options
 * @returns A function streaming typed rows out of an async or sync byte iterable
 * @throws {CsvError} Synchronously when `structType`, `config`, or `defaults` are invalid
 *
 * @example
 * ```ts
 * const RowType = StructType({ name: StringType, age: IntegerType });
 * const bytes = new TextEncoder().encode("name,age\nAlice,30\nBob,25\n");
 * for await (const row of decodeCsvRowsFor(RowType)([bytes])) {
 *   // { name: "Alice", age: 30n }, then { name: "Bob", age: 25n }
 * }
 * ```
 */
export function decodeCsvRowsFor<T extends StructType>(
  structType: T,
  config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
  options?: CsvStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => AsyncGenerator<ValueTypeOf<T>, void, undefined>;
export function decodeCsvRowsFor(
  structType: EastTypeValue,
  config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
  options?: CsvStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => AsyncGenerator<unknown, void, undefined>;
export function decodeCsvRowsFor(
  structType: StructType | EastTypeValue,
  config?: CsvParseOptions | ValueTypeOf<CsvParseConfigType>,
  options?: CsvStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => AsyncGenerator<unknown, void, undefined> {
  // Validate schema, config, defaults, and option bounds eagerly at factory creation.
  const validatedCore = new CsvStreamCore(structType, config, options);
  const tv = validatedCore.rowType;

  return async function* (chunks) {
    const reader = await AsyncCsvReader.open(tv, chunks, config, options);
    let unwinding = false;
    try {
      while (await reader.more()) {
        yield await reader.next();
      }
    } catch (err) {
      unwinding = true;
      throw err;
    } finally {
      if (unwinding) await closeAsyncCsvQuietly(reader);
      else await reader.close();
    }
  };
}
