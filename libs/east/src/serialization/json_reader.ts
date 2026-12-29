/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Strict streaming JSON readers for East types (sync and async, pure Web/ES APIs).
 *
 * One resumable incremental core ({@link JsonStreamCore}) drives both the
 * synchronous {@link JsonReader} (used by `east-node-std`'s `Json.*`) and the
 * asynchronous {@link AsyncJsonReader}, {@link decodeJsonElementsFor}, and
 * {@link decodeJsonValueFor} over `AsyncIterable<Uint8Array>`.
 *
 * Every scalar form is checked against {@link EAST_JSON_PATTERNS} and
 * {@link jsonParseDateTime} (matching {@link jsonSchemaFor}), strings are
 * validated as RFC 3629 UTF-8 without repairing invalid bytes or stripping
 * U+FEFF, and errors carry RFC 6901 pointers with text byte-identical to
 * `east-c`'s `EastJsonReader`.
 */

import { compareFor } from "../comparison.js";
import { matrix } from "../containers/matrix.js";
import { ref } from "../containers/ref.js";
import { SortedMap } from "../containers/sortedmap.js";
import { SortedSet } from "../containers/sortedset.js";
import { isVariant, some, variant } from "../containers/variant.js";
import { markFrozen } from "../frozen.js";
import { toEastTypeValue, type EastTypeValue } from "../type_of_type.js";
import type { EastType, ValueTypeOf } from "../types.js";
import type { Beast2ElementOf } from "./beast2/v5/stream.js";
import { jsonFlatOptionPayload, jsonParseDateTime } from "./json.js";
import { findWithinType } from "./json_form.js";
import { EAST_JSON_PATTERNS } from "./json_schema.js";

/**
 * How deeply a document may nest before it is refused.
 *
 * @remarks
 * JSON is an untrusted-input boundary. The same limit `east-c`'s reader
 * applies (`JSON_MAX_DEPTH`), counted identically — every JSON value, a scalar
 * included, is one level; `Recursive` wrappers and flat `Option` wrappers are
 * transparent (+0) — so every runtime refuses the same documents.
 */
const MAX_DEPTH = 2048;

/**
 * How many Unicode code points of an offending value a message quotes before
 * an ellipsis. Matches `east-c`'s `JR_QUOTE_MAX` so error text is identical
 * across runtimes.
 */
const QUOTE_MAX = 200;

const INTEGER_RE = new RegExp(EAST_JSON_PATTERNS.integer);
const BLOB_RE = new RegExp(EAST_JSON_PATTERNS.blob);

const TAB = 0x09, LF = 0x0a, CR = 0x0d, SPACE = 0x20;
const QUOTE = 0x22, COMMA = 0x2c, MINUS = 0x2d, DOT = 0x2e, COLON = 0x3a;
const LBRACKET = 0x5b, BACKSLASH = 0x5c, RBRACKET = 0x5d, LBRACE = 0x7b, RBRACE = 0x7d;
const ZERO = 0x30, NINE = 0x39, PLUS = 0x2b;
const LOWER_E = 0x65, UPPER_E = 0x45;

/** End of input, where a byte would be. */
const EOF = -1;

/** Internal sentinel signaling the driver must supply more input bytes. */
const NEED_MORE = Symbol("NEED_MORE");
type NeedMore = typeof NEED_MORE;

/** Private frozen `none` singleton so the exported mutable `none` is never frozen. */
const FROZEN_NONE = Object.freeze(variant("none", null));

/**
 * Structural cancellation signal interface accepted by streaming decoders.
 *
 * @remarks
 * Standard Web / Node `AbortSignal` instances satisfy this interface
 * structurally without pulling DOM or `@types/node` ambient types into
 * `@elaraai/east`'s public `.d.ts`.
 */
export interface AbortSignalLike {
  /** Whether cancellation has been requested. */
  readonly aborted: boolean;
  /** Optional abort reason. */
  readonly reason?: unknown;
  /** Optional standard helper throwing `reason` when aborted. */
  throwIfAborted?(): void;
}

/**
 * A JSON document that does not satisfy the contract, located by RFC 6901 pointer.
 */
export class JsonReadError extends Error {
  /** RFC 6901 pointer to the offending node (`""` at the document root). */
  readonly pointer: string;

  /**
   * Creates a new JSON read error.
   *
   * @param message - Human-readable description of the violation
   * @param pointer - RFC 6901 pointer to the offending node
   */
  constructor(message: string, pointer: string) {
    super(pointer === "" ? message : `${pointer}: ${message}`);
    this.name = "JsonReadError";
    this.pointer = pointer;
  }
}

/**
 * Options for streaming strict JSON decoders.
 */
export interface JsonStreamOptions {
  /**
   * RFC 6901 JSON Pointer to descend to before reading (default `""` — the root).
   *
   * @remarks
   * When `pointer === ""`, trailing non-whitespace bytes after the root value or
   * collection are refused; when descending into a sub-document (`pointer !== ""`),
   * bytes after the target are not examined (matching `Json.open` / `Json.value`).
   */
  pointer?: string;
  /** Whether to deeply freeze decoded East values (default `false`). */
  frozen?: boolean;
  /**
   * Maximum raw bytes permitted per decoded element (in {@link decodeJsonElementsFor})
   * or whole root value (in {@link decodeJsonValueFor}). `undefined` means unbounded.
   *
   * @remarks
   * Enforced incrementally as bytes are scanned (including separators and
   * whitespace between elements), so adversarial whitespace or giant strings
   * fail immediately without buffering.
   */
  maxElementBytes?: number;
  /**
   * Maximum raw bytes permitted to be skipped before the pointer target or in
   * trailing whitespace during end-of-document verification. Defaults to
   * `maxElementBytes` when set, else unbounded.
   */
  maxSkipBytes?: number;
  /** Optional cancellation signal checked before each chunk pull. */
  signal?: AbortSignalLike;
}

/** Options accepted by {@link JsonReader} static openers (synchronous). */
export type JsonReaderOptions = Omit<JsonStreamOptions, "pointer" | "signal">;

/** Options accepted by {@link AsyncJsonReader} static openers. */
export type AsyncJsonReaderOptions = Omit<JsonStreamOptions, "pointer">;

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

function validateByteBudget(name: string, value: number | undefined): number {
  if (value === undefined) return Infinity;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
  return value;
}

function asTypeValue(type: EastType | EastTypeValue): EastTypeValue {
  return isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
}

/**
 * Verifies recursively that `type` (and every nested type it contains) has a
 * JSON form. Throws `TypeError` synchronously if `Never`, `Function`, or
 * `AsyncFunction` appears anywhere in the type graph.
 */
function assertJsonForm(type: EastTypeValue, fn: string): void {
  const found = findWithinType(type, node => {
    switch (node.type) {
      case "Never":
      case "Function":
      case "AsyncFunction":
        return true;
      case "Vector":
      case "Matrix":
        return node.value.type !== "Float" && node.value.type !== "Integer" && node.value.type !== "Boolean";
      default:
        return false;
    }
  });
  if (found === undefined) return;
  if (found.type === "Vector" || found.type === "Matrix") {
    throw new TypeError(`${fn}: a ${found.type} element must be Float, Integer or Boolean`);
  }
  throw new TypeError(`${fn}: ${found.type} has no JSON form`);
}

/**
 * Streaming UTF-8 validity, per RFC 3629.
 *
 * @remarks
 * Overlong forms, encoded surrogates and code points past U+10FFFF are
 * refused, byte by byte, so a document can be checked without being decoded —
 * which is what the skip path needs — and `east-c` runs the identical table.
 */
class Utf8 {
  private need = 0;
  private lo = 0x80;
  private hi = 0xbf;

  /** Feeds one byte; false when it cannot belong to well-formed UTF-8. */
  feed(b: number): boolean {
    if (this.need === 0) {
      if (b < 0x80) return true;
      if (b >= 0xc2 && b <= 0xdf) { this.need = 1; this.lo = 0x80; this.hi = 0xbf; return true; }
      if (b === 0xe0) { this.need = 2; this.lo = 0xa0; this.hi = 0xbf; return true; }
      if ((b >= 0xe1 && b <= 0xec) || b === 0xee || b === 0xef) { this.need = 2; this.lo = 0x80; this.hi = 0xbf; return true; }
      if (b === 0xed) { this.need = 2; this.lo = 0x80; this.hi = 0x9f; return true; }
      if (b === 0xf0) { this.need = 3; this.lo = 0x90; this.hi = 0xbf; return true; }
      if (b >= 0xf1 && b <= 0xf3) { this.need = 3; this.lo = 0x80; this.hi = 0xbf; return true; }
      if (b === 0xf4) { this.need = 3; this.lo = 0x80; this.hi = 0x8f; return true; }
      return false;
    }
    if (b < this.lo || b > this.hi) return false;
    this.need--;
    this.lo = 0x80;
    this.hi = 0xbf;
    return true;
  }

  /** Whether a multi-byte sequence is still open — true when input ended mid-character. */
  get open(): boolean {
    return this.need > 0;
  }

  reset(): void {
    this.need = 0;
    this.lo = 0x80;
    this.hi = 0xbf;
  }
}

function sequenceLength(lead: number): number {
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 1;
}

function isDigit(b: number): boolean {
  return b >= ZERO && b <= NINE;
}

/**
 * A value quoted for a message, as `JSON.stringify` would, clipped to
 * {@link QUOTE_MAX} Unicode code points with an ellipsis.
 */
function quote(text: string): string {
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
  return JSON.stringify(end === text.length ? text : text.slice(0, end) + "…");
}

function pointerOf(path: string[]): string {
  if (path.length === 0) return "";
  return "/" + path.map(s => s.replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
}

/** RFC 6901: `""` is the whole document; every other pointer starts with `/`. */
function parsePointer(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) {
    throw new JsonReadError(`a JSON Pointer must be empty or start with "/", got ${quote(pointer)}`, "");
  }
  return pointer.slice(1).split("/").map(s => s.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function typedArrayFor(
  element: EastTypeValue,
  values: unknown[],
  frozen: boolean,
  fail: (message: string) => never,
): Float64Array | BigInt64Array | Uint8ClampedArray {
  let arr: Float64Array | BigInt64Array | Uint8ClampedArray;
  if (element.type === "Float") arr = new Float64Array(values as number[]);
  else if (element.type === "Integer") arr = new BigInt64Array(values as bigint[]);
  else if (element.type === "Boolean") arr = new Uint8ClampedArray((values as boolean[]).map(v => (v ? 1 : 0)));
  else return fail("a Vector or Matrix element must be Float, Integer or Boolean");
  if (frozen) markFrozen(arr);
  return arr;
}

// =============================================================================
// Explicit-stack frame types for JsonStreamCore
// =============================================================================

type EntryMode = "container" | "array" | "value";

type Frame =
  | { kind: "Value"; type: EastTypeValue; depthAdded: boolean }
  | { kind: "OptionSome" }
  | { kind: "RecursiveScope"; id: bigint; hadPrev: boolean; prev: EastTypeValue | undefined }
  | { kind: "Array"; elemType: EastTypeValue; out: unknown[]; phase: "open" | "first" | "sep"; index: number; pushedPath: boolean }
  | { kind: "Set"; elemType: EastTypeValue; set: SortedSet<unknown>; phase: "open" | "first" | "sep"; index: number; pushedPath: boolean }
  | { kind: "Vector"; elemType: EastTypeValue; values: unknown[]; phase: "open" | "first" | "sep"; index: number; pushedPath: boolean }
  | { kind: "Matrix"; elemType: EastTypeValue; rows: unknown[][]; phase: "open" | "first" | "sep"; index: number; pushedPath: boolean }
  | { kind: "MatrixRow"; elemType: EastTypeValue; row: unknown[]; phase: "open" | "first" | "sep"; index: number; pushedPath: boolean }
  | { kind: "Dict"; keyType: EastTypeValue; valueType: EastTypeValue; map: SortedMap<unknown, unknown>; phase: "open" | "first" | "sep"; index: number; pushedPath: boolean }
  | { kind: "DictEntry"; keyType: EastTypeValue; valueType: EastTypeValue; phase: "open" | "first" | "name" | "colon" | "sep"; field: "key" | "value" | null; key: unknown; value: unknown; haveKey: boolean; haveValue: boolean; pushedPath: boolean; asTuple: boolean; depthAdded: boolean }
  | { kind: "Ref"; elemType: EastTypeValue; phase: "open" | "first" | "close"; value: unknown }
  | { kind: "Struct"; fields: { name: string; type: EastTypeValue }[]; fieldMap: Map<string, EastTypeValue>; seen: Map<string, unknown>; phase: "open" | "first" | "name" | "colon" | "sep"; currentField: string | null; pushedPath: boolean }
  | { kind: "Variant"; cases: { name: string; type: EastTypeValue }[]; phase: "open" | "first" | "name" | "colon" | "tag" | "sep"; tag: string | null; value: unknown; haveValue: boolean; currentField: "type" | "value" | null; pushedPath: boolean }
  | { kind: "Skip"; phase: "start" | "arrFirst" | "arrSep" | "objFirst" | "objName" | "objColon" | "objSep" }
  | { kind: "Descend"; segments: string[]; segIdx: number; mode: EntryMode; phase: "seg" | "objFirst" | "objName" | "objColon" | "objSep" | "arrFirst" | "arrSep" | "enter"; targetKey: string; curIdx: number }
  | { kind: "Next"; type: EastTypeValue; isDictTuple: boolean; phase: "sep" | "memberName" | "memberColon" | "read" | "closed"; memberName: string; entryValueType: EastTypeValue | null; pushedPath: boolean };

/**
 * Resumable, pull-driven strict East JSON state machine.
 *
 * @remarks
 * Operates over fed byte chunks with O(1 chunk + single value) memory,
 * enforcing byte budgets incrementally and never recursing on the JS stack.
 */
class JsonStreamCore {
  private buf: Uint8Array = new Uint8Array(0);
  private pos = 0;
  /** Where `buf` starts in the document, in bytes. */
  private base = 0;
  private eof = false;

  /** RFC 6901 path stack for error pointers. */
  private path: string[] = [];
  /** Current nesting depth (every JSON value +1; Recursive & flat Option +0). */
  private depth = 0;
  /** Recursive type bindings currently in scope. */
  private recursive = new Map<bigint, EastTypeValue>();

  /** Container iteration state. */
  container: "[" | "{" | null = null;
  private index = 0;
  private started = false;
  /** Whether the reader was opened at `""`, so that the document ends with its container. */
  private whole = false;
  /** Whether that container has closed and the document has not been seen to end. */
  private ending = false;

  /** Configuration. */
  private readonly frozen: boolean;
  private readonly maxElementBytes: number;
  private readonly maxSkipBytes: number;

  /** Active byte budget (Infinity when unbounded). */
  private budgetRemaining = Infinity;
  private budgetLimit = Infinity;

  /** Explicit frame stack for the active operation. */
  private frames: Frame[] = [];
  /** Value returned by a completed child frame, delivered to parent. */
  private hasChildResult = false;
  private childResult: unknown = undefined;

  /** Resumable string scanner state. */
  private strActive = false;
  private strSkip = false;
  private strParts: string[] = [];
  private strUtf8 = new Utf8();
  private strPendingRun = false;
  private strEscape: 0 | 1 | 2 = 0;
  private strHex = "";
  /** Whether an escape named half of a character, which no String holds alone. */
  private strHalves = false;
  private strDecoder = new TextDecoder("utf-8", { ignoreBOM: true });

  /** Resumable number scanner state. */
  private numActive = false;
  private numPhase = 0;
  private numOut = "";

  /** Resumable literal scanner state. */
  private litActive = false;
  private litWord = "";
  private litIdx = 0;

  /** Active high-level operation state. */
  private op: "none" | "descend" | "more" | "next" | "readValue" | "expectEnd" = "none";

  constructor(options?: { frozen?: boolean; maxElementBytes?: number; maxSkipBytes?: number }) {
    this.frozen = options?.frozen ?? false;
    this.maxElementBytes = validateByteBudget("maxElementBytes", options?.maxElementBytes);
    this.maxSkipBytes = options?.maxSkipBytes !== undefined
      ? validateByteBudget("maxSkipBytes", options.maxSkipBytes)
      : this.maxElementBytes;
  }

  /** Drops buffered bytes and active parser state when closing a reader. */
  clear(): void {
    this.buf = new Uint8Array(0);
    this.pos = 0;
    this.eof = true;
    this.container = null;
    this.ending = false;
    this.pendingRootType = null;
    this.rejectEmptyRoot = false;
    this.unwindOnError();
  }

  /** Feeds the next chunk of input bytes, or `null` on EOF. */
  feed(chunk: Uint8Array | null): void {
    if (chunk === null) {
      this.eof = true;
      return;
    }
    if (chunk.length === 0) return;
    const rem = this.buf.length - this.pos;
    this.base += this.pos;
    if (rem === 0) {
      this.buf = chunk;
      this.pos = 0;
    } else {
      const next = new Uint8Array(rem + chunk.length);
      next.set(this.buf.subarray(this.pos), 0);
      next.set(chunk, rem);
      this.buf = next;
      this.pos = 0;
    }
  }

  private avail(): number {
    return this.buf.length - this.pos;
  }

  private need(n: number): boolean {
    return this.avail() < n && !this.eof;
  }

  private setBudget(limit: number): void {
    this.budgetLimit = limit;
    this.budgetRemaining = limit;
  }

  private advance(n: number): void {
    this.pos += n;
    if (this.budgetRemaining !== Infinity) {
      this.budgetRemaining -= n;
      if (this.budgetRemaining < 0) {
        this.fail(`value exceeds maximum size of ${this.budgetLimit} bytes`);
      }
    }
  }

  private peekByte(): number | NeedMore {
    if (this.need(1)) return NEED_MORE;
    return this.avail() > 0 ? this.buf[this.pos]! : EOF;
  }

  private matchesWord(word: string): boolean {
    if (this.avail() < word.length) return false;
    for (let i = 0; i < word.length; i++) {
      if (this.buf[this.pos + i] !== word.charCodeAt(i)) return false;
    }
    return true;
  }

  private resetSubscanners(): void {
    if (this.strPendingRun) {
      this.strDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
    }
    this.strActive = false;
    this.strParts = [];
    this.strUtf8.reset();
    this.strPendingRun = false;
    this.strEscape = 0;
    this.strHex = "";
    this.numActive = false;
    this.numPhase = 0;
    this.numOut = "";
    this.litActive = false;
    this.litWord = "";
    this.litIdx = 0;
  }

  /** Cleans up stack/path/recursive scopes on failure so no dirty state persists. */
  private unwindOnError(): void {
    this.resetSubscanners();
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.kind === "RecursiveScope") {
        if (f.hadPrev) this.recursive.set(f.id, f.prev!);
        else this.recursive.delete(f.id);
      } else if (
        (f.kind === "Array" || f.kind === "Set" || f.kind === "Vector" ||
          f.kind === "Matrix" || f.kind === "MatrixRow" || f.kind === "Dict" ||
          f.kind === "DictEntry" || f.kind === "Struct" || f.kind === "Variant" ||
          f.kind === "Next") && f.pushedPath
      ) {
        this.path.pop();
      }
    }
    this.frames.length = 0;
    this.depth = 0;
    this.hasChildResult = false;
    this.childResult = undefined;
    this.op = "none";
  }

  private fail(message: string): never {
    const pointer = pointerOf(this.path);
    this.unwindOnError();
    throw new JsonReadError(message, pointer);
  }

  /** Skips ASCII JSON whitespace, clamping chunk scan to remaining byte budget. */
  private skipSpace(): void | NeedMore {
    for (;;) {
      const n = this.buf.length;
      if (this.pos >= n) {
        if (this.eof) return;
        return NEED_MORE;
      }
      const limit = this.budgetRemaining !== Infinity
        ? Math.min(n, this.pos + this.budgetRemaining + 1)
        : n;
      let i = this.pos;
      while (i < limit) {
        const b = this.buf[i]!;
        if (b !== SPACE && b !== TAB && b !== LF && b !== CR) break;
        i++;
      }
      if (i > this.pos) {
        this.advance(i - this.pos);
      }
      if (this.pos < n) return;
      if (this.eof) return;
      return NEED_MORE;
    }
  }

  /**
   * Describes what sits at the cursor for error messages, requesting only the
   * lookahead bytes needed for literals or a multi-byte UTF-8 character.
   */
  private describe(): string | NeedMore {
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) return "end of document";
    if (b === QUOTE) return "a string";
    if (b === LBRACKET) return "an array";
    if (b === LBRACE) return "an object";
    if (b === MINUS || isDigit(b)) return "a number";
    if (b === 0x74) {
      if (this.need(4)) return NEED_MORE;
      if (this.matchesWord("true")) return "a boolean";
      return JSON.stringify("t");
    }
    if (b === 0x66) {
      if (this.need(5)) return NEED_MORE;
      if (this.matchesWord("false")) return "a boolean";
      return JSON.stringify("f");
    }
    if (b === 0x6e) {
      if (this.need(4)) return NEED_MORE;
      if (this.matchesWord("null")) return "null";
      return JSON.stringify("n");
    }
    return this.describeCharAtCursor();
  }

  private describeCharAtCursor(): string | NeedMore {
    const lead = this.peekByte();
    if (lead === NEED_MORE) return NEED_MORE;
    if (lead === EOF) return JSON.stringify("");
    if (lead < 0x80) return JSON.stringify(String.fromCharCode(lead));
    const seqLen = sequenceLength(lead);
    if (this.need(seqLen)) return NEED_MORE;
    const available = Math.min(seqLen, this.avail());
    const check = new Utf8();
    for (let i = 0; i < available; i++) {
      if (!check.feed(this.buf[this.pos + i]!)) return JSON.stringify("\uFFFD");
    }
    if (check.open) return JSON.stringify("\uFFFD");
    const td = new TextDecoder("utf-8", { ignoreBOM: true });
    return JSON.stringify(td.decode(this.buf.subarray(this.pos, this.pos + available)));
  }

  /**
   * Fails with `<prefix><describe()>`, returning NEED_MORE if lookahead is needed
   * to describe the unexpected token.
   */
  private failWithDescribe(prefix: string): NeedMore {
    const desc = this.describe();
    if (desc === NEED_MORE) return NEED_MORE;
    this.fail(`${prefix}${desc}`);
  }

  // ── resumable token scanners ────────────────────────────────────────

  /** Starts or resumes scanning a JSON string (opening `"` must be at cursor when starting). */
  private scanString(skip: boolean): string | NeedMore {
    if (!this.strActive) {
      this.advance(1); // consume opening '"'
      this.strActive = true;
      this.strSkip = skip;
      this.strParts = [];
      this.strUtf8.reset();
      this.strPendingRun = false;
      this.strEscape = 0;
      this.strHex = "";
      this.strHalves = false;
    }
    for (;;) {
      if (this.strEscape === 1) {
        if (this.need(1)) return NEED_MORE;
        if (this.avail() === 0) this.fail("unexpected end of document");
        const esc = this.buf[this.pos]!;
        this.advance(1);
        switch (esc) {
          case QUOTE: if (!this.strSkip) this.strParts.push("\""); this.strEscape = 0; break;
          case BACKSLASH: if (!this.strSkip) this.strParts.push("\\"); this.strEscape = 0; break;
          case 0x2f: if (!this.strSkip) this.strParts.push("/"); this.strEscape = 0; break;
          case 0x62: if (!this.strSkip) this.strParts.push("\b"); this.strEscape = 0; break;
          case 0x66: if (!this.strSkip) this.strParts.push("\f"); this.strEscape = 0; break;
          case 0x6e: if (!this.strSkip) this.strParts.push("\n"); this.strEscape = 0; break;
          case 0x72: if (!this.strSkip) this.strParts.push("\r"); this.strEscape = 0; break;
          case 0x74: if (!this.strSkip) this.strParts.push("\t"); this.strEscape = 0; break;
          case 0x75: this.strEscape = 2; this.strHex = ""; break;
          default:
            this.fail(`invalid escape "\\${String.fromCharCode(esc)}"`);
        }
        continue;
      }
      if (this.strEscape === 2) {
        while (this.strHex.length < 4) {
          if (this.need(1)) return NEED_MORE;
          if (this.avail() === 0) this.fail("unexpected end of document");
          const ch = this.buf[this.pos]!;
          this.advance(1);
          this.strHex += String.fromCharCode(ch);
        }
        if (!/^[0-9a-fA-F]{4}$/.test(this.strHex)) {
          this.fail(`invalid \\u escape "\\u${this.strHex}"`);
        }
        if (!this.strSkip) {
          const codeUnit = parseInt(this.strHex, 16);
          this.strParts.push(String.fromCharCode(codeUnit));
          if (codeUnit >= 0xd800 && codeUnit <= 0xdfff) this.strHalves = true;
        }
        this.strEscape = 0;
        this.strHex = "";
        continue;
      }

      if (this.need(1)) return NEED_MORE;
      if (this.avail() === 0) this.fail("unexpected end of document");

      const buf = this.buf;
      const n = buf.length;
      const start = this.pos;
      const limit = this.budgetRemaining !== Infinity
        ? Math.min(n, start + this.budgetRemaining + 1)
        : n;
      let i = start;
      while (i < limit) {
        const b = buf[i]!;
        if (b === QUOTE || b === BACKSLASH || b < 0x20) break;
        if ((b >= 0x80 || this.strUtf8.open) && !this.strUtf8.feed(b)) {
          this.fail("invalid UTF-8 in string");
        }
        i++;
      }
      if (i > start) {
        this.advance(i - start);
        if (!this.strSkip) {
          this.strParts.push(this.strDecoder.decode(buf.subarray(start, i), { stream: true }));
          this.strPendingRun = true;
        }
      }
      if (this.pos >= n) continue;

      const b = buf[this.pos]!;
      if (b < 0x20) {
        this.fail(`unescaped control character U+${b.toString(16).padStart(4, "0")} in string`);
      }
      if (this.strUtf8.open) this.fail("invalid UTF-8 in string");
      if (this.strPendingRun) {
        this.strParts.push(this.strDecoder.decode());
        this.strPendingRun = false;
      }
      this.advance(1);
      if (b === QUOTE) {
        let out = this.strSkip ? "" : (this.strParts.length === 1 ? this.strParts[0]! : this.strParts.join(""));
        if (this.strHalves) out = out.replace(/[\ud800-\udfff]/gu, "\ufffd"); // each left without its other
        this.strActive = false;
        this.strParts = [];
        return out;
      }
      this.strEscape = 1;
    }
  }

  /** Starts or resumes reading a JSON number token, enforcing RFC 8259 grammar. */
  private scanNumber(): string | NeedMore {
    if (!this.numActive) {
      this.numActive = true;
      this.numPhase = 0;
      this.numOut = "";
    }
    for (;;) {
      switch (this.numPhase) {
        case 0: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === MINUS) {
            this.advance(1);
            this.numOut = "-";
          }
          this.numPhase = 1;
          break;
        }
        case 1: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === ZERO) {
            this.advance(1);
            this.numOut += "0";
            this.numPhase = 3;
          } else if (b !== EOF && isDigit(b)) {
            this.numPhase = 2;
          } else if (this.numOut === "-") {
            this.fail('expected a digit after "-"');
          } else {
            return this.failWithDescribe("expected a number, got ");
          }
          break;
        }
        case 2:
        case 5:
        case 9: {
          const r = this.scanDigits();
          if (r === NEED_MORE) return NEED_MORE;
          if (this.numPhase === 2) this.numPhase = 3;
          else if (this.numPhase === 5) this.numPhase = 6;
          else {
            const out = this.numOut;
            this.numActive = false;
            return out;
          }
          break;
        }
        case 3: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === DOT) {
            this.advance(1);
            this.numOut += ".";
            this.numPhase = 4;
          } else {
            this.numPhase = 6;
          }
          break;
        }
        case 4: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === EOF || !isDigit(b)) this.fail("expected a digit after the decimal point");
          this.numPhase = 5;
          break;
        }
        case 6: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === LOWER_E || b === UPPER_E) {
            this.advance(1);
            this.numOut += "e";
            this.numPhase = 7;
          } else {
            const out = this.numOut;
            this.numActive = false;
            return out;
          }
          break;
        }
        case 7: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === PLUS || b === MINUS) {
            this.advance(1);
            this.numOut += String.fromCharCode(b);
          }
          this.numPhase = 8;
          break;
        }
        case 8: {
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b === EOF || !isDigit(b)) this.fail("expected a digit in the exponent");
          this.numPhase = 9;
          break;
        }
      }
    }
  }

  private scanDigits(): void | NeedMore {
    for (;;) {
      const n = this.buf.length;
      if (this.pos >= n) {
        if (this.eof) return;
        return NEED_MORE;
      }
      const start = this.pos;
      const limit = this.budgetRemaining !== Infinity
        ? Math.min(n, start + this.budgetRemaining + 1)
        : n;
      let i = start;
      while (i < limit && isDigit(this.buf[i]!)) i++;
      if (i > start) {
        this.advance(i - start);
        for (let k = start; k < i; k++) this.numOut += String.fromCharCode(this.buf[k]!);
      }
      if (this.pos < n) return;
      if (this.eof) return;
      return NEED_MORE;
    }
  }

  private scanLiteral(word: string): void | NeedMore {
    if (!this.litActive) {
      this.litActive = true;
      this.litWord = word;
      this.litIdx = 0;
    }
    while (this.litIdx < this.litWord.length) {
      if (this.need(1)) return NEED_MORE;
      if (this.avail() === 0) this.fail("unexpected end of document");
      const b = this.buf[this.pos]!;
      this.advance(1);
      if (b !== this.litWord.charCodeAt(this.litIdx)) {
        this.fail(`expected ${this.litWord}`);
      }
      this.litIdx++;
    }
    this.litActive = false;
  }

  // ── high-level operations ───────────────────────────────────────────

  startDescend(pointer: string, mode: EntryMode): void {
    const segments = parsePointer(pointer);
    this.whole = pointer === "";
    this.setBudget(this.maxSkipBytes);
    this.frames = [{
      kind: "Descend",
      segments,
      segIdx: 0,
      mode,
      phase: "seg",
      targetKey: "",
      curIdx: 0,
    }];
    this.op = "descend";
  }

  startMore(): void {
    if (this.ending) this.setBudget(this.maxSkipBytes);
    this.op = "more";
  }

  startNext(type: EastTypeValue, isDictTuple: boolean = false): void {
    if (this.container === null && !this.ending) this.fail("the reader is exhausted");
    if (this.ending) this.setBudget(this.maxSkipBytes);
    let entryValueType: EastTypeValue | null = null;
    if (this.container === "{") {
      entryValueType = this.entryValueType(type);
    }
    this.frames = [{
      kind: "Next",
      type,
      isDictTuple,
      phase: this.ending ? "closed" : this.started ? "sep" : (this.container === "{" ? "memberName" : "read"),
      memberName: "",
      entryValueType,
      pushedPath: false,
    }];
    this.op = "next";
  }

  startReadValue(type: EastTypeValue, rejectEmpty: boolean = false): void {
    this.setBudget(this.maxElementBytes);
    this.frames = [];
    this.op = "readValue";
    this.rejectEmptyRoot = rejectEmpty;
    this.pendingRootType = type;
  }

  private rejectEmptyRoot = false;
  private pendingRootType: EastTypeValue | null = null;

  startExpectEnd(): void {
    this.setBudget(this.maxSkipBytes);
    this.op = "expectEnd";
  }

  /**
   * Closes the container being iterated, whose closing bracket is at the cursor.
   *
   * @remarks
   * The one place a container closes. The container of a reader opened at `""`
   * is the document, which has yet to end: nothing says that the container is
   * done before {@link reachEnd} has seen it end.
   */
  private closeContainer(): void {
    this.container = null;
    this.ending = this.whole;
    this.advance(1);
    if (this.ending) this.setBudget(this.maxSkipBytes);
  }

  /**
   * Goes on over white space to the end of the document, and refuses whatever
   * comes before it.
   *
   * @remarks
   * What is refused stays at the cursor, and {@link ending} as it was, so that
   * whoever asks again is told the same.
   */
  private reachEnd(): void | NeedMore {
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b !== EOF) {
      const at = this.base + this.pos;
      const desc = this.describe();
      if (desc === NEED_MORE) return NEED_MORE;
      this.fail(`expected end of document, got ${desc} at byte ${at}`);
    }
    this.ending = false;
  }

  /**
   * Advances the currently active operation until it either completes or needs
   * another input chunk (returning {@link NEED_MORE}).
   */
  step(): unknown | NeedMore {
    if (this.op === "more") {
      if (this.container !== null) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== (this.container === "[" ? RBRACKET : RBRACE)) {
          this.op = "none";
          return true;
        }
        this.closeContainer();
      }
      if (this.ending && this.reachEnd() === NEED_MORE) return NEED_MORE;
      this.op = "none";
      return false;
    }

    if (this.op === "expectEnd") {
      if (this.reachEnd() === NEED_MORE) return NEED_MORE;
      this.op = "none";
      return undefined;
    }

    if (this.op === "readValue" && this.pendingRootType !== null) {
      if (this.rejectEmptyRoot) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === EOF) this.fail("the document is empty");
      }
      const t = this.pendingRootType;
      this.pendingRootType = null;
      this.rejectEmptyRoot = false;
      this.pushValue(t, true);
    }

    return this.runStack();
  }

  private entryValueType(type: EastTypeValue): EastTypeValue {
    if (type.type !== "Struct") {
      this.fail("iterating an object needs a Struct with exactly the fields key and value");
    }
    const fields = type.value as { name: string; type: EastTypeValue }[];
    const keyField = fields.find(f => f.name === "key");
    const valueField = fields.find(f => f.name === "value");
    if (fields.length !== 2 || keyField === undefined || valueField === undefined) {
      this.fail("iterating an object needs a Struct with exactly the fields key and value");
    }
    if (keyField.type.type !== "String") {
      this.fail("iterating an object needs a String key");
    }
    return valueField.type;
  }

  private pushValue(type: EastTypeValue, countDepth: boolean): void {
    if (countDepth) {
      if (++this.depth > MAX_DEPTH) {
        this.depth--;
        this.fail(`document nests deeper than ${MAX_DEPTH}`);
      }
    }
    this.frames.push({ kind: "Value", type, depthAdded: countDepth });
  }

  private pushSkip(): void {
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      this.fail(`document nests deeper than ${MAX_DEPTH}`);
    }
    this.frames.push({ kind: "Skip", phase: "start" });
  }

  private completeFrame(value: unknown, decrementDepth: boolean): void {
    this.frames.pop();
    if (decrementDepth) this.depth--;
    this.hasChildResult = true;
    this.childResult = value;
  }

  private runStack(): unknown | NeedMore {
    for (;;) {
      if (this.frames.length === 0) {
        const result = this.childResult;
        this.hasChildResult = false;
        this.childResult = undefined;
        const finishedOp = this.op;
        this.op = "none";
        if (finishedOp === "descend") {
          // Element budget window starts immediately after entering container.
          this.setBudget(this.maxElementBytes);
        } else if (finishedOp === "next") {
          // Reset element budget for the next element (covering separator + more() + next()).
          this.setBudget(this.maxElementBytes);
        }
        return result;
      }

      const frame = this.frames[this.frames.length - 1]!;
      const stepRes = this.stepFrame(frame);
      if (stepRes === NEED_MORE) return NEED_MORE;
    }
  }

  private stepFrame(frame: Frame): void | NeedMore {
    switch (frame.kind) {
      case "RecursiveScope": {
        // Child value completed: restore recursive binding and forward value up.
        if (frame.hadPrev) this.recursive.set(frame.id, frame.prev!);
        else this.recursive.delete(frame.id);
        this.frames.pop();
        return;
      }

      case "OptionSome": {
        const inner = this.childResult;
        this.hasChildResult = false;
        const v = this.frozen ? Object.freeze(variant("some", inner)) : some(inner);
        this.completeFrame(v, false);
        return;
      }

      case "Value":
        return this.stepValueFrame(frame);

      case "Array":
      case "Set":
      case "Vector":
      case "Matrix":
      case "MatrixRow":
      case "Dict":
        return this.stepCollectionFrame(frame);

      case "DictEntry":
        return this.stepDictEntryFrame(frame);

      case "Ref":
        return this.stepRefFrame(frame);

      case "Struct":
        return this.stepStructFrame(frame);

      case "Variant":
        return this.stepVariantFrame(frame);

      case "Skip":
        return this.stepSkipFrame(frame);

      case "Descend":
        return this.stepDescendFrame(frame);

      case "Next":
        return this.stepNextFrame(frame);
    }
  }

  private stepValueFrame(frame: Extract<Frame, { kind: "Value" }>): void | NeedMore {
    const type = frame.type;
    const dec = frame.depthAdded;

    // Unwrap Recursive transparently (+0 depth, scoped binding).
    if (type.type === "Recursive") {
      const rec = type.value as { type: "wrapper" | "ref"; value: any };
      if (rec.type === "wrapper") {
        const w = rec.value as { id: bigint; inner: EastTypeValue };
        const hadPrev = this.recursive.has(w.id);
        const prev = this.recursive.get(w.id);
        this.recursive.set(w.id, w.inner);
        this.frames.pop();
        this.frames.push({ kind: "RecursiveScope", id: w.id, hadPrev, prev });
        this.frames.push({ kind: "Value", type: w.inner, depthAdded: dec });
        return;
      }
      const inner = this.recursive.get(rec.value as bigint);
      if (inner === undefined) this.fail("unresolved recursive type");
      frame.type = inner;
      return;
    }

    // Flat Option: null -> none, else read payload at the same depth (+0).
    if (type.type === "Variant") {
      const flat = jsonFlatOptionPayload(type, this.recursive);
      if (flat !== null) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === 0x6e) {
          if (this.need(4)) return NEED_MORE;
          if (this.matchesWord("null")) {
            this.advance(4);
            this.completeFrame(this.frozen ? FROZEN_NONE : variant("none", null), dec);
            return;
          }
        }
        this.frames.pop();
        this.frames.push({ kind: "OptionSome" });
        this.frames.push({ kind: "Value", type: flat, depthAdded: dec });
        return;
      }
      // Tagged Variant
      this.frames.pop();
      this.frames.push({
        kind: "Variant",
        cases: type.value as { name: string; type: EastTypeValue }[],
        phase: "open",
        tag: null,
        value: undefined,
        haveValue: false,
        currentField: null,
        pushedPath: false,
      });
      return;
    }

    // Compound types: replace Value frame in-place (preserving the +1 depth
    // already accounted for; containers decrement depth when they complete).
    switch (type.type) {
      case "Array":
        this.frames.pop();
        this.frames.push({ kind: "Array", elemType: type.value as EastTypeValue, out: [], phase: "open", index: 0, pushedPath: false });
        return;
      case "Set": {
        const elemType = type.value as EastTypeValue;
        this.frames.pop();
        this.frames.push({ kind: "Set", elemType, set: new SortedSet<unknown>([], compareFor(elemType as any)), phase: "open", index: 0, pushedPath: false });
        return;
      }
      case "Vector": {
        const elemType = type.value as EastTypeValue;
        if (elemType.type !== "Float" && elemType.type !== "Integer" && elemType.type !== "Boolean") {
          this.fail("a Vector or Matrix element must be Float, Integer or Boolean");
        }
        this.frames.pop();
        this.frames.push({ kind: "Vector", elemType, values: [], phase: "open", index: 0, pushedPath: false });
        return;
      }
      case "Matrix": {
        const elemType = type.value as EastTypeValue;
        if (elemType.type !== "Float" && elemType.type !== "Integer" && elemType.type !== "Boolean") {
          this.fail("a Vector or Matrix element must be Float, Integer or Boolean");
        }
        this.frames.pop();
        this.frames.push({ kind: "Matrix", elemType, rows: [], phase: "open", index: 0, pushedPath: false });
        return;
      }
      case "Dict": {
        const d = type.value as { key: EastTypeValue; value: EastTypeValue };
        this.frames.pop();
        this.frames.push({
          kind: "Dict",
          keyType: d.key,
          valueType: d.value,
          map: new SortedMap<unknown, unknown>([], compareFor(d.key as any)),
          phase: "open",
          index: 0,
          pushedPath: false,
        });
        return;
      }
      case "Ref":
        this.frames.pop();
        this.frames.push({ kind: "Ref", elemType: type.value as EastTypeValue, phase: "open", value: undefined });
        return;
      case "Struct": {
        const fields = type.value as { name: string; type: EastTypeValue }[];
        const fieldMap = new Map<string, EastTypeValue>();
        for (const f of fields) fieldMap.set(f.name, f.type);
        this.frames.pop();
        this.frames.push({ kind: "Struct", fields, fieldMap, seen: new Map(), phase: "open", currentField: null, pushedPath: false });
        return;
      }
      case "Never":
        this.fail("Never has no values, so no document satisfies it");
      case "Function":
      case "AsyncFunction":
        this.fail("a function has no JSON form");
    }

    // Scalars: if mid-string or mid-number, resume directly without skipping space.
    if (this.strActive) {
      const text = this.scanString(false);
      if (text === NEED_MORE) return NEED_MORE;
      this.finishStringScalar(type, text, dec);
      return;
    }
    if (this.numActive) {
      const text = this.scanNumber();
      if (text === NEED_MORE) return NEED_MORE;
      this.completeFrame(Number(text), dec);
      return;
    }

    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;

    switch (type.type) {
      case "Null": {
        if (b === 0x6e) {
          if (this.need(4)) return NEED_MORE;
          if (this.matchesWord("null")) {
            this.advance(4);
            this.completeFrame(null, dec);
            return;
          }
        }
        return this.failWithDescribe("expected null, got ");
      }
      case "Boolean": {
        if (b === 0x74) {
          if (this.need(4)) return NEED_MORE;
          if (this.matchesWord("true")) {
            this.advance(4);
            this.completeFrame(true, dec);
            return;
          }
        } else if (b === 0x66) {
          if (this.need(5)) return NEED_MORE;
          if (this.matchesWord("false")) {
            this.advance(5);
            this.completeFrame(false, dec);
            return;
          }
        }
        return this.failWithDescribe("expected a boolean, got ");
      }
      case "String": {
        if (b !== QUOTE) return this.failWithDescribe("expected a String, got ");
        const text = this.scanString(false);
        if (text === NEED_MORE) return NEED_MORE;
        this.completeFrame(text, dec);
        return;
      }
      case "Integer": {
        if (b !== QUOTE) return this.failWithDescribe("expected Integer as a quoted decimal string, got ");
        const text = this.scanString(false);
        if (text === NEED_MORE) return NEED_MORE;
        this.finishStringScalar(type, text, dec);
        return;
      }
      case "Float": {
        if (b === QUOTE) {
          const text = this.scanString(false);
          if (text === NEED_MORE) return NEED_MORE;
          this.finishStringScalar(type, text, dec);
          return;
        }
        if (b !== MINUS && !isDigit(b)) return this.failWithDescribe("expected a Float, got ");
        const text = this.scanNumber();
        if (text === NEED_MORE) return NEED_MORE;
        this.completeFrame(Number(text), dec);
        return;
      }
      case "DateTime": {
        if (b !== QUOTE) return this.failWithDescribe("expected DateTime as a string, got ");
        const text = this.scanString(false);
        if (text === NEED_MORE) return NEED_MORE;
        this.finishStringScalar(type, text, dec);
        return;
      }
      case "Blob": {
        if (b !== QUOTE) return this.failWithDescribe("expected Blob as a string, got ");
        const text = this.scanString(false);
        if (text === NEED_MORE) return NEED_MORE;
        this.finishStringScalar(type, text, dec);
        return;
      }
    }
  }

  private finishStringScalar(type: EastTypeValue, text: string, dec: boolean): void {
    switch (type.type) {
      case "String":
        this.completeFrame(text, dec);
        return;
      case "Integer":
        if (!INTEGER_RE.test(text)) {
          this.fail(`${quote(text)} is not a 64-bit integer in East JSON's form`);
        }
        this.completeFrame(BigInt(text), dec);
        return;
      case "Float":
        if (!EAST_JSON_PATTERNS.floatSpecials.includes(text)) {
          this.fail(`${quote(text)} is not one of the non-finite float spellings`);
        }
        this.completeFrame(text === "-0.0" ? -0 : Number(text), dec);
        return;
      case "DateTime": {
        const ms = jsonParseDateTime(text);
        if (typeof ms === "number") {
          const d = new Date(ms);
          if (this.frozen) Object.freeze(d);
          this.completeFrame(d, dec);
          return;
        }
        if (ms === "calendar") this.fail(`${quote(text)} is not a real date`);
        if (ms === "range") {
          this.fail(`${quote(text)} is outside DateTime's range, 0001-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z`);
        }
        this.fail(`${quote(text)} is not an RFC 3339 date-time`);
      }
      case "Blob": {
        if (!BLOB_RE.test(text)) {
          this.fail(`${quote(text)} is not East JSON's 0x-prefixed lowercase hex form`);
        }
        const hex = text.slice(2);
        const bytes = new Uint8Array(hex.length / 2);
        for (let i = 0; i < bytes.length; i++) {
          bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        if (this.frozen) markFrozen(bytes);
        this.completeFrame(bytes, dec);
        return;
      }
    }
  }

  private stepCollectionFrame(
    frame: Extract<Frame, { kind: "Array" | "Set" | "Vector" | "Matrix" | "MatrixRow" | "Dict" }>,
  ): void | NeedMore {
    if (this.hasChildResult) {
      const v = this.childResult;
      this.hasChildResult = false;
      if (frame.kind === "Array") {
        frame.out.push(v);
      } else if (frame.kind === "Set") {
        if (frame.set.has(v)) this.fail("duplicate element in Set");
        frame.set.add(v);
      } else if (frame.kind === "Vector") {
        frame.values.push(v);
      } else if (frame.kind === "Matrix") {
        frame.rows.push(v as unknown[]);
      } else if (frame.kind === "MatrixRow") {
        frame.row.push(v);
      } else if (frame.kind === "Dict") {
        const entry = v as { key: unknown; value: unknown };
        if (frame.map.has(entry.key)) this.fail("duplicate key in Dict");
        frame.map.set(entry.key, entry.value);
      }
      if (frame.pushedPath) {
        this.path.pop();
        frame.pushedPath = false;
      }
      frame.index++;
      frame.phase = "sep";
    }

    if (frame.phase === "open") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== LBRACKET) return this.failWithDescribe("expected an array, got ");
      this.advance(1);
      frame.phase = "first";
    }

    if (frame.phase === "first") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACKET) {
        this.advance(1);
        this.finishCollection(frame);
        return;
      }
      this.pushCollectionItem(frame);
      return;
    }

    // phase === "sep"
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) this.fail("unexpected end of document");
    this.advance(1);
    if (b === RBRACKET) {
      this.finishCollection(frame);
      return;
    }
    if (b !== COMMA) this.fail('expected "," or "]" in array');
    this.pushCollectionItem(frame);
  }

  private pushCollectionItem(
    frame: Extract<Frame, { kind: "Array" | "Set" | "Vector" | "Matrix" | "MatrixRow" | "Dict" }>,
  ): void {
    this.path.push(String(frame.index));
    frame.pushedPath = true;
    if (frame.kind === "Matrix") {
      // Matches east-c's jr_matrix_row: row array framing does not add a depth level
      // beyond the Matrix container itself (only each scalar element via pushValue does).
      this.frames.push({ kind: "MatrixRow", elemType: frame.elemType, row: [], phase: "open", index: 0, pushedPath: false });
    } else if (frame.kind === "Dict") {
      // Matches east-c's jr_read_entry: entry object framing inside a Dict does not add
      // a depth level beyond the Dict container itself (key/value call pushValue).
      this.frames.push({
        kind: "DictEntry",
        keyType: frame.keyType,
        valueType: frame.valueType,
        phase: "open",
        field: null,
        key: undefined,
        value: undefined,
        haveKey: false,
        haveValue: false,
        pushedPath: false,
        asTuple: false,
        depthAdded: false,
      });
    } else {
      this.pushValue(frame.elemType, true);
    }
  }

  private finishCollection(
    frame: Extract<Frame, { kind: "Array" | "Set" | "Vector" | "Matrix" | "MatrixRow" | "Dict" }>,
  ): void {
    switch (frame.kind) {
      case "Array":
        if (this.frozen) Object.freeze(frame.out);
        this.completeFrame(frame.out, true);
        return;
      case "Set":
        if (this.frozen) Object.freeze(frame.set);
        this.completeFrame(frame.set, true);
        return;
      case "Vector":
        this.completeFrame(typedArrayFor(frame.elemType, frame.values, this.frozen, m => this.fail(m)), true);
        return;
      case "MatrixRow":
        this.completeFrame(frame.row, false);
        return;
      case "Matrix": {
        const rows = frame.rows;
        const cols = rows.length === 0 ? 0 : rows[0]!.length;
        const flat: unknown[] = [];
        for (let r = 0; r < rows.length; r++) {
          if (rows[r]!.length !== cols) {
            this.fail(`Matrix row ${r} has ${rows[r]!.length} columns, expected ${cols}`);
          }
          for (const v of rows[r]!) flat.push(v);
        }
        const m = matrix(typedArrayFor(frame.elemType, flat, this.frozen, msg => this.fail(msg)) as any, rows.length, cols);
        if (this.frozen) Object.freeze(m);
        this.completeFrame(m, true);
        return;
      }
      case "Dict":
        if (this.frozen) Object.freeze(frame.map);
        this.completeFrame(frame.map, true);
        return;
    }
  }

  private stepDictEntryFrame(frame: Extract<Frame, { kind: "DictEntry" }>): void | NeedMore {
    if (this.hasChildResult) {
      const v = this.childResult;
      this.hasChildResult = false;
      if (frame.field === "key") { frame.key = v; frame.haveKey = true; }
      else { frame.value = v; frame.haveValue = true; }
      if (frame.pushedPath) {
        this.path.pop();
        frame.pushedPath = false;
      }
      frame.phase = "sep";
    }

    if (frame.phase === "open") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== LBRACE) return this.failWithDescribe("expected an object, got ");
      this.advance(1);
      frame.phase = "first";
    }

    if (frame.phase === "first") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACE) this.fail("a Dict entry needs key and value");
      frame.phase = "name";
    }

    if (frame.phase === "name") {
      if (!this.strActive) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== QUOTE) return this.failWithDescribe("expected a field name, got ");
      }
      const name = this.scanString(false);
      if (name === NEED_MORE) return NEED_MORE;
      frame.field = name === "key" ? "key" : name === "value" ? "value" : null;
      this.pendingName = name;
      frame.phase = "colon";
    }

    if (frame.phase === "colon") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== COLON) return this.failWithDescribe('expected ":" after a field name, got ');
      this.advance(1);
      if (frame.field === "key") {
        if (frame.haveKey) this.fail('duplicate "key" in Dict entry');
        this.path.push("key");
        frame.pushedPath = true;
        this.pushValue(frame.keyType, true);
      } else if (frame.field === "value") {
        if (frame.haveValue) this.fail('duplicate "value" in Dict entry');
        this.path.push("value");
        frame.pushedPath = true;
        this.pushValue(frame.valueType, true);
      } else {
        this.fail(`unexpected field ${quote(this.pendingName)} in Dict entry`);
      }
      return;
    }

    // phase === "sep"
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) this.fail("unexpected end of document");
    this.advance(1);
    if (b === RBRACE) {
      if (!frame.haveKey || !frame.haveValue) this.fail("a Dict entry needs both key and value");
      const out = frame.asTuple ? [frame.key, frame.value] : { key: frame.key, value: frame.value };
      this.completeFrame(out, frame.depthAdded);
      return;
    }
    if (b !== COMMA) this.fail('expected "," or "}" in Dict entry');
    frame.phase = "name";
  }

  private pendingName = "";

  private stepRefFrame(frame: Extract<Frame, { kind: "Ref" }>): void | NeedMore {
    if (this.hasChildResult) {
      frame.value = this.childResult;
      this.hasChildResult = false;
      frame.phase = "close";
    }

    if (frame.phase === "open") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== LBRACKET) return this.failWithDescribe("expected a Ref as a one-element array, got ");
      this.advance(1);
      frame.phase = "first";
    }

    if (frame.phase === "first") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACKET) this.fail("expected a Ref to hold exactly one element");
      this.pushValue(frame.elemType, true);
      return;
    }

    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) this.fail("unexpected end of document");
    this.advance(1);
    if (b !== RBRACKET) this.fail("expected a Ref to hold exactly one element");
    const r = ref(frame.value);
    if (this.frozen) Object.freeze(r);
    this.completeFrame(r, true);
  }

  private stepStructFrame(frame: Extract<Frame, { kind: "Struct" }>): void | NeedMore {
    if (this.hasChildResult) {
      frame.seen.set(frame.currentField!, this.childResult);
      this.hasChildResult = false;
      if (frame.pushedPath) {
        this.path.pop();
        frame.pushedPath = false;
      }
      frame.phase = "sep";
    }

    if (frame.phase === "open") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== LBRACE) return this.failWithDescribe("expected an object, got ");
      this.advance(1);
      frame.phase = "first";
    }

    if (frame.phase === "first") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACE) {
        this.advance(1);
        this.finishStruct(frame);
        return;
      }
      frame.phase = "name";
    }

    if (frame.phase === "name") {
      if (!this.strActive) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== QUOTE) return this.failWithDescribe("expected a field name, got ");
      }
      const name = this.scanString(false);
      if (name === NEED_MORE) return NEED_MORE;
      frame.currentField = name;
      frame.phase = "colon";
    }

    if (frame.phase === "colon") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== COLON) return this.failWithDescribe('expected ":" after a field name, got ');
      this.advance(1);
      const name = frame.currentField!;
      const fieldType = frame.fieldMap.get(name);
      if (fieldType === undefined) this.fail(`unexpected field ${quote(name)}`);
      if (frame.seen.has(name)) this.fail(`duplicate field ${quote(name)}`);
      this.path.push(name);
      frame.pushedPath = true;
      this.pushValue(fieldType, true);
      return;
    }

    // phase === "sep"
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) this.fail("unexpected end of document");
    this.advance(1);
    if (b === RBRACE) {
      this.finishStruct(frame);
      return;
    }
    if (b !== COMMA) this.fail('expected "," or "}" in object');
    frame.phase = "name";
  }

  private finishStruct(frame: Extract<Frame, { kind: "Struct" }>): void {
    const out: Record<string, unknown> = {};
    for (const f of frame.fields) {
      if (!frame.seen.has(f.name)) this.fail(`missing field ${quote(f.name)}`);
      out[f.name] = frame.seen.get(f.name);
    }
    if (this.frozen) Object.freeze(out);
    this.completeFrame(out, true);
  }

  private stepVariantFrame(frame: Extract<Frame, { kind: "Variant" }>): void | NeedMore {
    if (this.hasChildResult) {
      frame.value = this.childResult;
      frame.haveValue = true;
      this.hasChildResult = false;
      if (frame.pushedPath) {
        this.path.pop();
        frame.pushedPath = false;
      }
      frame.phase = "sep";
    }

    if (frame.phase === "open") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== LBRACE) return this.failWithDescribe("expected an object, got ");
      this.advance(1);
      frame.phase = "first";
    }

    if (frame.phase === "first") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACE) this.fail("a Variant needs type and value");
      frame.phase = "name";
    }

    if (frame.phase === "name") {
      if (!this.strActive) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== QUOTE) return this.failWithDescribe("expected a field name, got ");
      }
      const name = this.scanString(false);
      if (name === NEED_MORE) return NEED_MORE;
      frame.currentField = name === "type" ? "type" : name === "value" ? "value" : null;
      this.pendingName = name;
      frame.phase = "colon";
    }

    if (frame.phase === "colon") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== COLON) return this.failWithDescribe('expected ":" after a field name, got ');
      this.advance(1);
      if (frame.currentField === "type") {
        if (frame.tag !== null) this.fail('duplicate "type" in Variant');
        frame.phase = "tag";
      } else if (frame.currentField === "value") {
        if (frame.haveValue) this.fail('duplicate "value" in Variant');
        if (frame.tag === null) this.fail('a Variant must carry "type" before "value"');
        const chosen = frame.cases.find(c => c.name === frame.tag)!;
        this.path.push(frame.tag);
        frame.pushedPath = true;
        this.pushValue(chosen.type, true);
        return;
      } else {
        this.fail(`unexpected field ${quote(this.pendingName)} in Variant`);
      }
    }

    if (frame.phase === "tag") {
      if (!this.strActive) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== QUOTE) return this.failWithDescribe("expected a variant case name, got ");
      }
      const tag = this.scanString(false);
      if (tag === NEED_MORE) return NEED_MORE;
      if (!frame.cases.some(c => c.name === tag)) this.fail(`unknown variant case ${quote(tag)}`);
      if (frame.haveValue) this.fail('a Variant must carry "type" before "value"');
      frame.tag = tag;
      frame.phase = "sep";
    }

    // phase === "sep"
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) this.fail("unexpected end of document");
    this.advance(1);
    if (b === RBRACE) {
      if (frame.tag === null || !frame.haveValue) this.fail("a Variant needs both type and value");
      const v = variant(frame.tag, frame.value);
      if (this.frozen) Object.freeze(v);
      this.completeFrame(v, true);
      return;
    }
    if (b !== COMMA) this.fail('expected "," or "}" in Variant');
    frame.phase = "name";
  }

  private stepSkipFrame(frame: Extract<Frame, { kind: "Skip" }>): void | NeedMore {
    if (this.hasChildResult) {
      this.hasChildResult = false;
      if (frame.phase === "arrFirst") frame.phase = "arrSep";
      else if (frame.phase === "objColon") frame.phase = "objSep";
    }

    if (frame.phase === "start") {
      if (this.strActive) {
        const r = this.scanString(true);
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (this.numActive) {
        const r = this.scanNumber();
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (this.litActive) {
        const r = this.scanLiteral(this.litWord);
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }

      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === EOF) this.fail("unexpected end of document");
      if (b === QUOTE) {
        const r = this.scanString(true);
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (b === MINUS || isDigit(b)) {
        const r = this.scanNumber();
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (b === 0x74) {
        const r = this.scanLiteral("true");
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (b === 0x66) {
        const r = this.scanLiteral("false");
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (b === 0x6e) {
        const r = this.scanLiteral("null");
        if (r === NEED_MORE) return NEED_MORE;
        this.completeFrame(undefined, true);
        return;
      }
      if (b === LBRACKET) {
        this.advance(1);
        frame.phase = "arrFirst";
      } else if (b === LBRACE) {
        this.advance(1);
        frame.phase = "objFirst";
      } else {
        const ch = this.describeCharAtCursor();
        if (ch === NEED_MORE) return NEED_MORE;
        this.fail(`unexpected character ${ch}`);
      }
    }

    if (frame.phase === "arrFirst") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACKET) {
        this.advance(1);
        this.completeFrame(undefined, true);
        return;
      }
      this.pushSkip();
      return;
    }

    if (frame.phase === "arrSep") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === EOF) this.fail("unexpected end of document");
      this.advance(1);
      if (b === RBRACKET) {
        this.completeFrame(undefined, true);
        return;
      }
      if (b !== COMMA) this.fail('expected "," or "]" in array');
      frame.phase = "arrFirst";
      this.pushSkip();
      return;
    }

    if (frame.phase === "objFirst") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b === RBRACE) {
        this.advance(1);
        this.completeFrame(undefined, true);
        return;
      }
      frame.phase = "objName";
    }

    if (frame.phase === "objName") {
      if (!this.strActive) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== QUOTE) return this.failWithDescribe("expected a field name, got ");
      }
      const r = this.scanString(true);
      if (r === NEED_MORE) return NEED_MORE;
      frame.phase = "objColon";
    }

    if (frame.phase === "objColon") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== COLON) return this.failWithDescribe('expected ":" after a field name, got ');
      this.advance(1);
      this.pushSkip();
      return;
    }

    // phase === "objSep"
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (b === EOF) this.fail("unexpected end of document");
    this.advance(1);
    if (b === RBRACE) {
      this.completeFrame(undefined, true);
      return;
    }
    if (b !== COMMA) this.fail('expected "," or "}" in object');
    frame.phase = "objName";
  }

  private stepDescendFrame(frame: Extract<Frame, { kind: "Descend" }>): void | NeedMore {
    if (this.hasChildResult) {
      this.hasChildResult = false;
      if (frame.phase === "objColon") frame.phase = "objSep";
      else if (frame.phase === "arrFirst") frame.phase = "arrSep";
    }

    for (;;) {
      if (frame.phase === "seg") {
        if (frame.segIdx >= frame.segments.length) {
          frame.phase = "enter";
          break;
        }
        const segment = frame.segments[frame.segIdx]!;
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === LBRACE) {
          this.advance(1);
          frame.targetKey = segment;
          frame.phase = "objFirst";
        } else if (b === LBRACKET) {
          this.advance(1);
          if (!/^(?:0|[1-9][0-9]*)$/.test(segment)) {
            this.fail(`expected an array index, got ${quote(segment)}`);
          }
          frame.targetKey = segment;
          frame.curIdx = 0;
          frame.phase = "arrFirst";
        } else {
          const desc = this.describe();
          if (desc === NEED_MORE) return NEED_MORE;
          this.fail(`cannot descend into ${desc} looking for ${quote(segment)}`);
        }
      }

      if (frame.phase === "objFirst") {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === RBRACE) this.fail(`no member ${quote(frame.targetKey)}`);
        frame.phase = "objName";
      }

      if (frame.phase === "objName") {
        if (!this.strActive) {
          const sp = this.skipSpace();
          if (sp === NEED_MORE) return NEED_MORE;
          const b = this.peekByte();
          if (b === NEED_MORE) return NEED_MORE;
          if (b !== QUOTE) return this.failWithDescribe("expected a field name, got ");
        }
        const name = this.scanString(false);
        if (name === NEED_MORE) return NEED_MORE;
        this.pendingName = name;
        frame.phase = "objColon";
      }

      if (frame.phase === "objColon") {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== COLON) return this.failWithDescribe('expected ":" after a field name, got ');
        this.advance(1);
        if (this.pendingName === frame.targetKey) {
          this.path.push(frame.targetKey);
          frame.segIdx++;
          frame.phase = "seg";
          continue;
        }
        this.pushSkip();
        return;
      }

      if (frame.phase === "objSep") {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === EOF) this.fail("unexpected end of document");
        this.advance(1);
        if (b === RBRACE) this.fail(`no member ${quote(frame.targetKey)}`);
        if (b !== COMMA) this.fail('expected "," or "}" in object');
        frame.phase = "objName";
        continue;
      }

      if (frame.phase === "arrFirst") {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === RBRACKET) this.fail(`no element ${frame.segments[frame.segIdx]!}`);
        if (String(frame.curIdx) === frame.targetKey) {
          this.path.push(frame.segments[frame.segIdx]!);
          frame.segIdx++;
          frame.phase = "seg";
          continue;
        }
        this.pushSkip();
        return;
      }

      if (frame.phase === "arrSep") {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b === EOF) this.fail("unexpected end of document");
        this.advance(1);
        if (b === RBRACKET) this.fail(`no element ${frame.segments[frame.segIdx]!}`);
        if (b !== COMMA) this.fail('expected "," or "]" in array');
        frame.curIdx++;
        if (String(frame.curIdx) === frame.targetKey) {
          this.path.push(frame.segments[frame.segIdx]!);
          frame.segIdx++;
          frame.phase = "seg";
          continue;
        }
        frame.phase = "arrFirst";
        this.pushSkip();
        return;
      }

      if (frame.phase === "enter") break;
    }

    if (frame.mode === "value") {
      this.completeFrame(undefined, false);
      return;
    }
    const sp = this.skipSpace();
    if (sp === NEED_MORE) return NEED_MORE;
    const b = this.peekByte();
    if (b === NEED_MORE) return NEED_MORE;
    if (frame.mode === "array") {
      if (b !== LBRACKET) return this.failWithDescribe("expected an array, got ");
      this.advance(1);
      this.container = "[";
      this.completeFrame(undefined, false);
      return;
    }
    if (b !== LBRACKET && b !== LBRACE) {
      return this.failWithDescribe("expected an array or object to iterate, got ");
    }
    this.advance(1);
    this.container = b === LBRACKET ? "[" : "{";
    this.completeFrame(undefined, false);
  }

  private stepNextFrame(frame: Extract<Frame, { kind: "Next" }>): void | NeedMore {
    if (this.hasChildResult) {
      const val = this.childResult;
      this.hasChildResult = false;
      if (frame.pushedPath) {
        this.path.pop();
        frame.pushedPath = false;
      }
      if (this.container === "{") {
        const out = { key: frame.memberName, value: val };
        if (this.frozen) Object.freeze(out);
        this.completeFrame(out, false);
      } else {
        this.completeFrame(val, false);
      }
      return;
    }

    if (frame.phase === "sep") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      const close = this.container === "[" ? RBRACKET : RBRACE;
      if (b === close) {
        this.closeContainer();
        frame.phase = "closed";
      } else {
        if (b !== COMMA) {
          this.fail(`expected "," or ${JSON.stringify(String.fromCharCode(close))}`);
        }
        this.advance(1);
        frame.phase = this.container === "{" ? "memberName" : "read";
      }
    }

    if (frame.phase === "closed") {
      if (this.ending && this.reachEnd() === NEED_MORE) return NEED_MORE;
      this.fail("the reader is exhausted");
    }

    this.started = true;

    if (frame.phase === "memberName") {
      if (!this.strActive) {
        const sp = this.skipSpace();
        if (sp === NEED_MORE) return NEED_MORE;
        const b = this.peekByte();
        if (b === NEED_MORE) return NEED_MORE;
        if (b !== QUOTE) return this.failWithDescribe("expected a member name, got ");
      }
      const name = this.scanString(false);
      if (name === NEED_MORE) return NEED_MORE;
      frame.memberName = name;
      frame.phase = "memberColon";
    }

    if (frame.phase === "memberColon") {
      const sp = this.skipSpace();
      if (sp === NEED_MORE) return NEED_MORE;
      const b = this.peekByte();
      if (b === NEED_MORE) return NEED_MORE;
      if (b !== COLON) return this.failWithDescribe('expected ":" after a member name, got ');
      this.advance(1);
      this.index++;
      this.path.push(frame.memberName);
      frame.pushedPath = true;
      this.pushValue(frame.entryValueType!, true);
      return;
    }

    // Array element read (plain element or Dict [key, value] tuple entry).
    this.path.push(String(this.index));
    this.index++;
    frame.pushedPath = true;
    if (frame.isDictTuple) {
      const d = frame.type.value as { key: EastTypeValue; value: EastTypeValue };
      if (++this.depth > MAX_DEPTH) {
        this.depth--;
        this.fail(`document nests deeper than ${MAX_DEPTH}`);
      }
      this.frames.push({
        kind: "DictEntry",
        keyType: d.key,
        valueType: d.value,
        phase: "open",
        field: null,
        key: undefined,
        value: undefined,
        haveKey: false,
        haveValue: false,
        pushedPath: false,
        asTuple: true,
        depthAdded: true,
      });
    } else {
      this.pushValue(frame.type, true);
    }
  }
}

// =============================================================================
// Public synchronous reader: JsonReader
// =============================================================================

/**
 * Synchronous pull reader over a JSON document represented as byte chunks.
 *
 * @remarks
 * Holds at most one chunk of bytes and the current value — never materialising
 * the document or a batch. Values are decoded strictly against the East type
 * (matching {@link jsonSchemaFor}) with RFC 6901 error pointers identical to
 * `east-c`'s `EastJsonReader`.
 */
export class JsonReader {
  private readonly core: JsonStreamCore;
  private readonly iterator: Iterator<Uint8Array>;
  private closed = false;

  private constructor(chunks: Iterable<Uint8Array>, options?: JsonReaderOptions) {
    this.core = new JsonStreamCore(options);
    this.iterator = chunks[Symbol.iterator]();
  }

  private drive(): unknown {
    for (;;) {
      const res = this.core.step();
      if (res !== NEED_MORE) return res;
      const next = this.iterator.next();
      this.core.feed(next.done === true ? null : next.value);
    }
  }

  /**
   * Opens a JSON byte stream and positions the reader inside the array or
   * object named by `pointer`.
   *
   * @param chunks - Synchronous byte chunks
   * @param pointer - RFC 6901 pointer to the container (default `""`)
   * @param options - Optional freezing and byte-budget limits
   * @returns An open {@link JsonReader}
   * @throws {JsonReadError} When the pointer does not resolve or names a non-container
   */
  static open(chunks: Iterable<Uint8Array>, pointer: string = "", options?: JsonReaderOptions): JsonReader {
    const reader = new JsonReader(chunks, options);
    try {
      reader.core.startDescend(pointer, "container");
      reader.drive();
      return reader;
    } catch (err) {
      reader.#closeQuietly();
      throw err;
    }
  }

  /**
   * Opens a JSON byte stream and stops in front of the value named by `pointer`
   * without entering it, for reading one whole value via {@link readValue}.
   *
   * @param chunks - Synchronous byte chunks
   * @param pointer - RFC 6901 pointer to the value (default `""`)
   * @param options - Optional freezing and byte-budget limits
   * @returns An open {@link JsonReader}
   * @throws {JsonReadError} When the pointer does not resolve
   */
  static openValue(chunks: Iterable<Uint8Array>, pointer: string = "", options?: JsonReaderOptions): JsonReader {
    const reader = new JsonReader(chunks, options);
    try {
      reader.core.startDescend(pointer, "value");
      reader.drive();
      return reader;
    } catch (err) {
      reader.#closeQuietly();
      throw err;
    }
  }

  /**
   * Opens an in-memory UTF-8 JSON byte buffer for container iteration.
   *
   * @param bytes - UTF-8 JSON bytes
   * @param pointer - RFC 6901 pointer to the container (default `""`)
   * @param options - Optional freezing and byte-budget limits
   * @returns An open {@link JsonReader}
   */
  static openBytes(bytes: Uint8Array, pointer: string = "", options?: JsonReaderOptions): JsonReader {
    return JsonReader.open([bytes], pointer, options);
  }

  /**
   * Opens an in-memory UTF-8 JSON byte buffer for reading one whole value.
   *
   * @param bytes - UTF-8 JSON bytes
   * @param pointer - RFC 6901 pointer to the value (default `""`)
   * @param options - Optional freezing and byte-budget limits
   * @returns An open {@link JsonReader}
   */
  static openValueBytes(bytes: Uint8Array, pointer: string = "", options?: JsonReaderOptions): JsonReader {
    return JsonReader.openValue([bytes], pointer, options);
  }

  /**
   * Opens an in-memory JSON string for container iteration.
   *
   * @param text - JSON document text
   * @param pointer - RFC 6901 pointer to the container (default `""`)
   * @param options - Optional freezing and byte-budget limits
   * @returns An open {@link JsonReader}
   */
  static openText(text: string, pointer: string = "", options?: JsonReaderOptions): JsonReader {
    return JsonReader.open([new TextEncoder().encode(text)], pointer, options);
  }

  /**
   * Opens an in-memory JSON string for reading one whole value.
   *
   * @param text - JSON document text
   * @param pointer - RFC 6901 pointer to the value (default `""`)
   * @param options - Optional freezing and byte-budget limits
   * @returns An open {@link JsonReader}
   */
  static openValueText(text: string, pointer: string = "", options?: JsonReaderOptions): JsonReader {
    return JsonReader.openValue([new TextEncoder().encode(text)], pointer, options);
  }

  /**
   * Whether another element remains in the container being iterated.
   *
   * @remarks
   * Opened at `""`, the container is the whole document, so `false` says that
   * the document has ended too. Opened at a pointer, what follows the
   * container is not examined.
   *
   * @returns `true` while elements remain; consumes the closing bracket once done
   * @throws {JsonReadError} When the reader was opened at `""` and something
   * follows the container, naming it and the byte it starts at. Asked again,
   * it throws the same
   */
  more(): boolean {
    if (this.closed) return false;
    this.core.startMore();
    return this.drive() as boolean;
  }

  /**
   * Reads the next element of the container strictly as `type`.
   *
   * @param type - Expected East type of the next element
   * @returns The decoded East value
   * @throws {JsonReadError} When the element violates `type`, the reader is exhausted, or the reader is closed
   */
  next<T extends EastType>(type: T): ValueTypeOf<T>;
  next(type: EastTypeValue): unknown;
  next(type: EastType | EastTypeValue): unknown {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startNext(asTypeValue(type), false);
    return this.drive();
  }

  /**
   * Reads one complete value strictly as `type` (from a reader opened via {@link openValue}).
   *
   * @param type - Expected East type of the value
   * @returns The decoded East value
   * @throws {JsonReadError} When the value violates `type` or the reader is closed
   */
  readValue<T extends EastType>(type: T): ValueTypeOf<T>;
  readValue(type: EastTypeValue): unknown;
  readValue(type: EastType | EastTypeValue): unknown {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startReadValue(asTypeValue(type), false);
    return this.drive();
  }

  /**
   * Skips trailing JSON whitespace and throws {@link JsonReadError} if any
   * non-whitespace token remains in the stream, naming it and the byte it
   * starts at, counted from 0.
   *
   * @throws {JsonReadError} When trailing tokens appear after the root JSON value or the reader is closed
   */
  expectEnd(): void {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startExpectEnd();
    this.drive();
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
let openAsyncJsonMode!: (
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  pointer: string,
  mode: EntryMode,
  options?: AsyncJsonReaderOptions,
) => Promise<AsyncJsonReader>;
let nextAsyncJsonDictEntry!: (reader: AsyncJsonReader, dictType: EastTypeValue) => Promise<[unknown, unknown]>;
let readAsyncJsonRootValue!: (reader: AsyncJsonReader, type: EastTypeValue, rejectEmpty: boolean) => Promise<unknown>;
let closeAsyncJsonQuietly!: (reader: AsyncJsonReader) => Promise<void>;

// =============================================================================
// Public asynchronous reader: AsyncJsonReader
// =============================================================================

/**
 * Asynchronous pull reader over a JSON byte stream (`AsyncIterable<Uint8Array>`
 * or `Iterable<Uint8Array>`).
 *
 * @remarks
 * Shares {@link JsonStreamCore} with {@link JsonReader}: zero `node:fs`
 * dependency, O(single chunk + single value) memory, strict contract checking,
 * incremental byte budgets, and cooperative cancellation via {@link AbortSignalLike}.
 */
export class AsyncJsonReader {
  private readonly core: JsonStreamCore;
  private readonly iterator: AsyncIterator<Uint8Array> | Iterator<Uint8Array>;
  private readonly signal: AbortSignalLike | undefined;
  private closed = false;

  private constructor(
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    options?: AsyncJsonReaderOptions,
  ) {
    this.core = new JsonStreamCore(options);
    this.signal = options?.signal;
    this.iterator = Symbol.asyncIterator in chunks
      ? (chunks as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
      : (chunks as Iterable<Uint8Array>)[Symbol.iterator]();
  }

  private async drive(): Promise<unknown> {
    checkAborted(this.signal);
    for (;;) {
      const res = this.core.step();
      if (res !== NEED_MORE) return res;
      checkAborted(this.signal);
      const next = await this.iterator.next();
      checkAborted(this.signal);
      this.core.feed(next.done === true ? null : next.value);
    }
  }

  static async #openMode(
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    pointer: string,
    mode: EntryMode,
    options?: AsyncJsonReaderOptions,
  ): Promise<AsyncJsonReader> {
    checkAborted(options?.signal);
    const reader = new AsyncJsonReader(chunks, options);
    try {
      reader.core.startDescend(pointer, mode);
      await reader.drive();
      return reader;
    } catch (err) {
      await reader.#closeQuietly();
      throw err;
    }
  }

  /**
   * Opens a JSON byte stream and descends into the array or object named by `pointer`.
   *
   * @param chunks - Async or sync byte chunks
   * @param pointer - RFC 6901 pointer to the container (default `""`)
   * @param options - Optional freezing, byte-budget, and abort-signal options
   * @returns An open {@link AsyncJsonReader}
   * @throws {JsonReadError} When the pointer does not resolve or names a non-container
   */
  static open(
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    pointer: string = "",
    options?: AsyncJsonReaderOptions,
  ): Promise<AsyncJsonReader> {
    return AsyncJsonReader.#openMode(chunks, pointer, "container", options);
  }

  /**
   * Opens a JSON byte stream and positions on the value named by `pointer`
   * without entering it, for reading one whole value via {@link readValue}.
   *
   * @param chunks - Async or sync byte chunks
   * @param pointer - RFC 6901 pointer to the value (default `""`)
   * @param options - Optional freezing, byte-budget, and abort-signal options
   * @returns An open {@link AsyncJsonReader}
   * @throws {JsonReadError} When the pointer does not resolve
   */
  static openValue(
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    pointer: string = "",
    options?: AsyncJsonReaderOptions,
  ): Promise<AsyncJsonReader> {
    return AsyncJsonReader.#openMode(chunks, pointer, "value", options);
  }

  /**
   * Whether another element remains in the container being iterated.
   *
   * @remarks
   * Opened at `""`, the container is the whole document, so `false` says that
   * the document has ended too, and waits for what follows the closing bracket
   * or for the source to end. Opened at a pointer, what follows the container
   * is not examined.
   *
   * @returns `true` while elements remain
   * @throws {JsonReadError} When the reader was opened at `""` and something
   * follows the container, naming it and the byte it starts at. Asked again,
   * it throws the same
   */
  async more(): Promise<boolean> {
    if (this.closed) return false;
    this.core.startMore();
    return (await this.drive()) as boolean;
  }

  /**
   * Reads the next element of the container strictly as `type`.
   *
   * @param type - Expected East type of the next element
   * @returns The decoded East value
   * @throws {JsonReadError} When the element violates `type`, the reader is exhausted, or the reader is closed
   */
  next<T extends EastType>(type: T): Promise<ValueTypeOf<T>>;
  next(type: EastTypeValue): Promise<unknown>;
  async next(type: EastType | EastTypeValue): Promise<unknown> {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startNext(asTypeValue(type), false);
    return await this.drive();
  }

  async #nextDictEntry(dictType: EastTypeValue): Promise<[unknown, unknown]> {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startNext(dictType, true);
    return (await this.drive()) as [unknown, unknown];
  }

  /**
   * Reads one complete value strictly as `type`.
   *
   * @param type - Expected East type of the value
   * @returns The decoded East value
   * @throws {JsonReadError} When the value violates `type` or the reader is closed
   */
  readValue<T extends EastType>(type: T): Promise<ValueTypeOf<T>>;
  readValue(type: EastTypeValue): Promise<unknown>;
  async readValue(type: EastType | EastTypeValue): Promise<unknown> {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startReadValue(asTypeValue(type), false);
    return await this.drive();
  }

  async #readRootValue(type: EastTypeValue, rejectEmpty: boolean): Promise<unknown> {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startReadValue(type, rejectEmpty);
    return await this.drive();
  }

  /**
   * Skips trailing JSON whitespace and throws {@link JsonReadError} if any
   * non-whitespace token remains in the stream, naming it and the byte it
   * starts at, counted from 0.
   *
   * @throws {JsonReadError} When trailing tokens appear after the root JSON value or the reader is closed
   */
  async expectEnd(): Promise<void> {
    if (this.closed) throw new JsonReadError("the reader is closed", "");
    this.core.startExpectEnd();
    await this.drive();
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
    openAsyncJsonMode = (chunks, pointer, mode, options) => AsyncJsonReader.#openMode(chunks, pointer, mode, options);
    nextAsyncJsonDictEntry = (reader, dictType) => reader.#nextDictEntry(dictType);
    readAsyncJsonRootValue = (reader, type, rejectEmpty) => reader.#readRootValue(type, rejectEmpty);
    closeAsyncJsonQuietly = (reader) => reader.#closeQuietly();
  }
}

// =============================================================================
// High-level async stream decoders (siblings of decodeBeast2ElementsFor)
// =============================================================================

/**
 * Builds a strict streaming reader of a collection's elements from East JSON
 * bytes: `read(chunks)` yields one element at a time in O(single element) memory.
 *
 * @param type - The collection type (`ArrayType`, `SetType`, or `DictType`)
 * @param options - Optional pointer, freezing, byte-budget, and abort-signal options
 * @returns A function streaming elements out of an async or sync byte iterable
 * @throws {TypeError} Synchronously when `type` is not `Array`, `Set`, or `Dict`,
 * or contains a type with no JSON form (`Never`, `Function`, `AsyncFunction`)
 *
 * @remarks
 * - `Array<E>` and `Set<E>` expect a JSON array `[e0, e1, ...]` and yield each `E`.
 * - `Dict<K, V>` expects East JSON's canonical array of `{"key": K, "value": V}`
 *   objects and yields `[key, value]` tuples matching {@link Beast2ElementOf}.
 * - Cross-element uniqueness and key ordering for `Set` and `Dict` are left to
 *   the consumer (e.g. `Beast2RunSorter`) so memory stays O(single element);
 *   nested `Set`/`Dict` containers inside an element are still duplicate-checked.
 * - When `pointer` is `""` (the default), trailing non-whitespace bytes after
 *   the closing `]` are refused.
 * - Always closes the underlying iterator in `finally`.
 *
 * @example
 * ```ts
 * const type = DictType(StringType, IntegerType);
 * const bytes = encodeJSONFor(type)(new Map([["a", 1n], ["b", 2n]]));
 * for await (const [k, v] of decodeJsonElementsFor(type)([bytes])) {
 *   // ["a", 1n], then ["b", 2n]
 * }
 * ```
 */
export function decodeJsonElementsFor<T extends EastType>(
  type: T,
  options?: JsonStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => AsyncGenerator<Beast2ElementOf<T>, void, undefined>;
export function decodeJsonElementsFor(
  type: EastTypeValue,
  options?: JsonStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => AsyncGenerator<unknown, void, undefined>;
export function decodeJsonElementsFor(
  type: EastType | EastTypeValue,
  options?: JsonStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => AsyncGenerator<unknown, void, undefined> {
  const typeValue = asTypeValue(type);
  if (typeValue.type !== "Array" && typeValue.type !== "Set" && typeValue.type !== "Dict") {
    throw new TypeError(`decodeJsonElementsFor: elements are read from Array, Set or Dict values, not ${typeValue.type}`);
  }
  assertJsonForm(typeValue, "decodeJsonElementsFor");
  validateByteBudget("maxElementBytes", options?.maxElementBytes);
  validateByteBudget("maxSkipBytes", options?.maxSkipBytes);
  const pointer = options?.pointer ?? "";
  parsePointer(pointer);

  const isDict = typeValue.type === "Dict";
  const elemType = isDict ? typeValue : (typeValue.value as EastTypeValue);

  return async function* (chunks) {
    const reader = await openAsyncJsonMode(chunks, pointer, "array", options);
    let unwinding = false;
    try {
      while (await reader.more()) {
        if (isDict) {
          yield await nextAsyncJsonDictEntry(reader, typeValue);
        } else {
          yield await reader.next(elemType);
        }
      }
    } catch (err) {
      unwinding = true;
      throw err;
    } finally {
      if (unwinding) await closeAsyncJsonQuietly(reader);
      else await reader.close();
    }
  };
}

/**
 * Builds a strict streaming decoder for a single East JSON value from a byte
 * stream, without buffering the raw JSON document as a JS string.
 *
 * @param type - The East type to decode
 * @param options - Optional pointer, freezing, byte-budget, and abort-signal options
 * @returns An async function decoding one complete East value from byte chunks
 * @throws {TypeError} Synchronously when `type` contains a type with no JSON form
 *
 * @remarks
 * Enforces the exact {@link jsonSchemaFor} contract (including duplicate checks
 * on `Set` and `Dict`). When `pointer` is `""` (the default), empty or
 * whitespace-only input is refused with `"the document is empty"` and trailing
 * non-whitespace bytes after the root value are refused.
 */
export function decodeJsonValueFor<T extends EastType>(
  type: T,
  options?: JsonStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => Promise<ValueTypeOf<T>>;
export function decodeJsonValueFor(
  type: EastTypeValue,
  options?: JsonStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => Promise<unknown>;
export function decodeJsonValueFor(
  type: EastType | EastTypeValue,
  options?: JsonStreamOptions,
): (chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) => Promise<unknown> {
  const typeValue = asTypeValue(type);
  assertJsonForm(typeValue, "decodeJsonValueFor");
  validateByteBudget("maxElementBytes", options?.maxElementBytes);
  validateByteBudget("maxSkipBytes", options?.maxSkipBytes);
  const pointer = options?.pointer ?? "";
  parsePointer(pointer);

  return async (chunks) => {
    const reader = await openAsyncJsonMode(chunks, pointer, "value", options);
    let unwinding = false;
    try {
      const value = await readAsyncJsonRootValue(reader, typeValue, pointer === "");
      if (pointer === "") {
        await reader.expectEnd();
      }
      return value;
    } catch (err) {
      unwinding = true;
      throw err;
    } finally {
      if (unwinding) await closeAsyncJsonQuietly(reader);
      else await reader.close();
    }
  };
}
