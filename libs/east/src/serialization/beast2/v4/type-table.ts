/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Beast2 flat type table — encoder and decoder.
 *
 * The type table is a flat array in which each distinct type is one entry,
 * referenced by varint index; tag bytes double as indices into the decoder's
 * dispatch table. The v4 container writes it as its first section and the v5
 * container reuses it verbatim as the structural type section.
 *
 * **The table is canonical** (#770): a pure function of the type, so the same
 * type writes the same bytes in every runtime (east-c's `type_table.c` applies
 * the same rules, and east-py encodes through it) and whether the type was
 * built in code or read back off the wire. e3 content-addresses beast2 bytes,
 * so anything less puts one value under several hashes. The rules, as
 * {@link TypeTableBuilder} applies them:
 *
 * - Entries are committed in a post-order walk over the type in declaration
 *   order: Struct fields as declared, Variant cases as sorted, Function inputs
 *   then output, Dict key then value. A child therefore sits at a lower index
 *   than its parent, which the decoders rely on.
 * - A Recursive wrapper takes its index before its body is walked, so the
 *   body's self-references name that index.
 * - An entry whose bytes (tag + parameters) are already in the table is not
 *   written again. Two occurrences of one type — inside or outside a
 *   recursive wrapper's body, as an `EastType` or as an `EastTypeValue`, as
 *   one object or as many — are one entry.
 * - Two Recursive wrappers are one entry when {@link isTypeValueEqual} says
 *   so. A wrapper's id is not written, so wrappers compare up to their naming.
 *
 * Because the table writes no id, it is what a recursive type's id is a hash
 * of ({@link recursiveTypeId}): every runtime names a recursive type by the
 * table it writes for it, and the decoder names each wrapper it reads so.
 *
 * Nothing here constructs an `EastType`: the table is a function of type
 * values alone.
 *
 * See v4/SPEC.md for the entry grammar and v5/SPEC.md for the type section.
 */

import type { EastTypeValue } from "../../../type_of_type.js";
import { isTypeValueEqual } from "../../../type_value_equal.js";
import { getTypeId } from "../../../types.js";
import { variant } from "../../../containers/variant.js";
import { BufferWriter, BufferReader } from "../../binary-utils.js";
import { sha256Hex } from "../v5/sha256.js";
import { Beast2LimitError } from "../limits.js";

// =============================================================================
// Tag bytes (frequency-ordered, used as direct array indices)
// =============================================================================

const TAG_NULL           = 0x00;
const TAG_STRING         = 0x01;
const TAG_INTEGER        = 0x02;
const TAG_FLOAT          = 0x03;
const TAG_BOOLEAN        = 0x04;
const TAG_DATETIME       = 0x05;
const TAG_BLOB           = 0x06;
const TAG_NEVER          = 0x07;
const TAG_VARIANT        = 0x08;
const TAG_STRUCT         = 0x09;
const TAG_ARRAY          = 0x0A;
const TAG_DICT           = 0x0B;
const TAG_SET            = 0x0C;
const TAG_REF            = 0x0D;
const TAG_VECTOR         = 0x0E;
const TAG_MATRIX         = 0x0F;
const TAG_FUNCTION       = 0x10;
const TAG_ASYNC_FUNCTION = 0x11;
const TAG_RECURSIVE      = 0x12;

const TAG_FOR_TYPE: Record<string, number> = {
  Null: TAG_NULL, String: TAG_STRING, Integer: TAG_INTEGER, Float: TAG_FLOAT,
  Boolean: TAG_BOOLEAN, DateTime: TAG_DATETIME, Blob: TAG_BLOB, Never: TAG_NEVER,
  Variant: TAG_VARIANT, Struct: TAG_STRUCT, Array: TAG_ARRAY, Dict: TAG_DICT,
  Set: TAG_SET, Ref: TAG_REF, Vector: TAG_VECTOR, Matrix: TAG_MATRIX,
  Function: TAG_FUNCTION, AsyncFunction: TAG_ASYNC_FUNCTION, Recursive: TAG_RECURSIVE,
};

// =============================================================================
// Encoder
// =============================================================================

interface TableEntry {
  tag: number;
  params: Uint8Array;
}

/** A Recursive wrapper whose body is being walked. */
interface OpenWrapper {
  id: bigint;
  idx: number;
}

/** A Recursive wrapper whose entry is complete. */
interface CommittedWrapper {
  etv: EastTypeValue;
  idx: number;
}

type RecursivePayload = variant<"ref", bigint> | variant<"wrapper", { id: bigint; inner: EastTypeValue }>;

/**
 * Builds the canonical flat type table of one or more type values (see the
 * module comment for the rules). A caller holding an `EastType` converts it
 * with `toEastTypeValue` first.
 *
 * Usage:
 *   const builder = new TypeTableBuilder();
 *   const rootIdx = builder.add(toEastTypeValue(myType));
 *   builder.add(someIRTypeAnnotation);              // a later type shares entries
 *   writeTypeTableSection(rootIdx, builder.entries, writer);
 */
export class TypeTableBuilder {
  readonly entries: TableEntry[] = [];
  /** Entry bytes (tag + parameters) → index: the same bytes are the same wire node. */
  private readonly byContent = new Map<string, number>();
  /** Type value → index: a memo over the walk. */
  private readonly byObject = new Map<object, number>();
  /** type_id → index, for the values `toEastTypeValue` stamps. */
  private readonly byTid = new Map<number, number>();
  /** Recursive wrapper id → the wrapper's index, for every wrapper added. */
  private readonly byWrapperId = new Map<bigint, number>();
  /** Committed wrappers, deduplicated structurally. */
  private readonly wrappers: CommittedWrapper[] = [];
  /** Wrappers whose bodies are being walked, innermost last. */
  private readonly open: OpenWrapper[] = [];
  /** Where each entry's parameters are written. An entry is a few bytes and is
   *  written after its children's, so one small writer serves them all: a
   *  writer for each would allocate its default 16 KB every time. */
  private readonly writer = new BufferWriter(256);

  /** Create a copy with the same entries and lookups (the v4 encoder extends a
   *  cached root closure per value). */
  clone(): TypeTableBuilder {
    const c = new TypeTableBuilder();
    for (const e of this.entries) c.entries.push(e);
    for (const [k, v] of this.byContent) c.byContent.set(k, v);
    for (const [k, v] of this.byObject) c.byObject.set(k, v);
    for (const [k, v] of this.byTid) c.byTid.set(k, v);
    for (const [k, v] of this.byWrapperId) c.byWrapperId.set(k, v);
    for (const w of this.wrappers) c.wrappers.push(w);
    for (const w of this.open) c.open.push(w);
    return c;
  }

  /** Add a type and return its index; a type already in the table returns its
   *  existing index and writes nothing. */
  add(type: EastTypeValue): number {
    return this.visit(type);
  }

  /** Add an EastTypeValue (for IR type annotations). */
  addETV(etv: EastTypeValue): number {
    return this.add(etv);
  }

  /** Look up a type's index without adding it: by object, by type_id, or — for
   *  a Recursive ref or wrapper — by the wrapper's id. */
  indexOf(etv: EastTypeValue): number {
    const idx = this.lookup(etv);
    if (idx === undefined) throw new Error(`Type not in table: ${etv.type}`);
    return idx;
  }

  /** Whether {@link indexOf} would find the type. `add` is idempotent, so a
   *  miss here is never a reason not to add. */
  has(etv: EastTypeValue): boolean {
    return this.lookup(etv) !== undefined;
  }

  private lookup(etv: EastTypeValue): number | undefined {
    const memo = this.byObject.get(etv);
    if (memo !== undefined) return memo;
    const tid = getTypeId(etv);
    if (tid !== undefined) {
      const known = this.byTid.get(tid);
      if (known !== undefined) return known;
    }
    if (etv.type === "Recursive") {
      const id = recursiveId(etv.value as RecursivePayload);
      return this.openWrapper(id) ?? this.byWrapperId.get(id);
    }
    return undefined;
  }

  // ── The walk ────────────────────────────────────────────────────────

  private visit(etv: EastTypeValue): number {
    const memo = this.byObject.get(etv);
    if (memo !== undefined) return memo;
    const tid = getTypeId(etv);
    if (tid !== undefined) {
      const known = this.byTid.get(tid);
      if (known !== undefined) {
        this.byObject.set(etv, known);
        return known;
      }
    }
    const idx = this.visitNode(etv);
    this.byObject.set(etv, idx);
    if (tid !== undefined) this.byTid.set(tid, idx);
    return idx;
  }

  /** Commit the entry of a node after its children (post-order). */
  private visitNode(etv: EastTypeValue): number {
    switch (etv.type) {
      case "Never": case "Null": case "Boolean": case "Integer":
      case "Float": case "String": case "DateTime": case "Blob":
        return this.commit(TAG_FOR_TYPE[etv.type]!, EMPTY);

      case "Array": case "Set": case "Ref": case "Vector": case "Matrix": {
        const child = this.visit(etv.value as EastTypeValue);
        const w = this.parameters();
        w.writeVarint(child);
        return this.commit(TAG_FOR_TYPE[etv.type]!, w.pop());
      }

      case "Dict": {
        const ki = this.visit(etv.value.key as EastTypeValue);
        const vi = this.visit(etv.value.value as EastTypeValue);
        const w = this.parameters();
        w.writeVarint(ki);
        w.writeVarint(vi);
        return this.commit(TAG_DICT, w.pop());
      }

      case "Struct": case "Variant": {
        const members = etv.value as { name: string; type: EastTypeValue }[];
        const indices = members.map(m => this.visit(m.type));
        const w = this.parameters();
        w.writeVarint(members.length);
        for (let i = 0; i < members.length; i++) {
          w.writeStringUtf8Varint(members[i]!.name);
          w.writeVarint(indices[i]!);
        }
        return this.commit(TAG_FOR_TYPE[etv.type]!, w.pop());
      }

      case "Function": case "AsyncFunction": {
        const inputs = (etv.value.inputs as EastTypeValue[]).map(i => this.visit(i));
        const output = this.visit(etv.value.output as EastTypeValue);
        const w = this.parameters();
        w.writeVarint(inputs.length);
        for (const ii of inputs) w.writeVarint(ii);
        w.writeVarint(output);
        return this.commit(TAG_FOR_TYPE[etv.type]!, w.pop());
      }

      case "Recursive":
        return this.visitRecursive(etv.value as RecursivePayload, etv);

      default:
        throw new Error(`Unknown EastTypeValue case: ${(etv as any).type}`);
    }
  }

  private visitRecursive(payload: RecursivePayload, etv: EastTypeValue): number {
    const id = recursiveId(payload);
    // A self-reference — a ref, or the wrapper spelled out again inside its
    // own body — names the wrapper being walked.
    const open = this.openWrapper(id);
    if (open !== undefined) return open;
    if (payload.type === "ref") {
      // A ref outside its wrapper's body stands for the whole recursive type.
      const committed = this.byWrapperId.get(id);
      if (committed !== undefined) return committed;
      throw new Error(`beast2 type table: Recursive ref(${id}) is bound by no wrapper`);
    }
    // The wrapper's entry exists only once its body does, so a repeat is found
    // by comparing types, not bytes — up to the naming of wrappers.
    for (const w of this.wrappers) {
      if (isTypeValueEqual(w.etv, etv)) {
        // Bind THIS id to the shared entry too. One recursive type reaches a
        // table under different wrapper ids — an interned type id in this
        // process, a table index off the wire — and the id is a runtime
        // artefact that is never written. Binding only the first wrapper's
        // would leave a later bare `ref` under the second id bound by no
        // wrapper, which is an encode failure, not a naming difference.
        this.byWrapperId.set(id, w.idx);
        return w.idx;
      }
    }
    // Take the index before the body so its self-references resolve.
    const idx = this.entries.length;
    this.entries.push(null!);
    this.open.push({ id, idx });
    let innerIdx: number;
    try {
      innerIdx = this.visit(payload.value.inner);
    } finally {
      this.open.pop();
    }
    const w = this.parameters();
    w.writeVarint(innerIdx);
    this.entries[idx] = { tag: TAG_RECURSIVE, params: w.pop().slice() };
    this.wrappers.push({ etv, idx });
    this.byWrapperId.set(id, idx);
    return idx;
  }

  private openWrapper(id: bigint): number | undefined {
    for (let i = this.open.length - 1; i >= 0; i--) {
      if (this.open[i]!.id === id) return this.open[i]!.idx;
    }
    return undefined;
  }

  /** The writer for one entry's parameters, emptied: the children's entries are
   *  all written by the time a node asks for it. */
  private parameters(): BufferWriter {
    this.writer.pop();
    return this.writer;
  }

  /** Append an entry unless the same bytes are already in the table. `params`
   *  may be the writer's own bytes, which the next entry overwrites, so a new
   *  entry keeps a copy of them. */
  private commit(tag: number, params: Uint8Array): number {
    const key = contentKey(tag, params);
    const existing = this.byContent.get(key);
    if (existing !== undefined) return existing;
    const idx = this.entries.length;
    this.entries.push({ tag, params: params.length === 0 ? EMPTY : params.slice() });
    this.byContent.set(key, idx);
    return idx;
  }
}

const EMPTY = new Uint8Array(0);

/** The id a `Recursive` payload names — the wrapper's own id, or a ref's. */
function recursiveId(payload: RecursivePayload): bigint {
  return payload.type === "ref" ? payload.value : payload.value.id;
}

/** The entry's bytes as a map key (one code unit per byte). */
function contentKey(tag: number, params: Uint8Array): string {
  let key = String.fromCharCode(tag);
  for (let i = 0; i < params.length; i++) key += String.fromCharCode(params[i]!);
  return key;
}

// =============================================================================
// Type Table Section Writer
// =============================================================================

/**
 * Write the type table section to a BufferWriter:
 *   [varint header_byte_length] [varint root_idx] [varint count] [entries...]
 */
export function writeTypeTableSection(
  rootIdx: number,
  entries: TableEntry[],
  writer: BufferWriter,
): void {
  const hw = new BufferWriter();
  hw.writeVarint(rootIdx);
  hw.writeVarint(entries.length);
  for (const e of entries) {
    hw.writeUint8(e.tag);
    hw.writeBytes(e.params);
  }
  const headerBytes = hw.toUint8Array();
  writer.writeVarint(headerBytes.length);
  writer.writeBytes(headerBytes);
}

// =============================================================================
// Recursive type ids
// =============================================================================

/** The digest each id has named in this process, so that a second type whose
 *  table hashes to the same id is refused rather than taken for the first. */
const digestOfId = new Map<bigint, string>();

/**
 * The id every runtime names a recursive type by: the first 62 bits of the
 * SHA-256 of its canonical type-table section, the bytes
 * {@link writeTypeTableSection} writes for the type alone.
 *
 * @param type - a recursive type's `wrapper`, under any naming: the table
 *   writes no id, so the result does not depend on the ids `type` carries
 * @returns the id, below 2^62
 * @throws {Error} When another type this process named has the same id.
 *
 * @remarks
 * Sixty-two bits zigzag into 63, which a varint writes in nine bytes. east-c
 * computes the same id (`east_type_structural_id`), and east-py takes it from
 * east-c, so one recursive type has one id in every process and runtime, and
 * the IR that holds it depends on the program alone.
 */
export function recursiveTypeId(type: EastTypeValue): bigint {
  return recursiveIdFromDigest(tableDigest(type));
}

/** The SHA-256 of a type's canonical type-table section, in lowercase hex. */
function tableDigest(type: EastTypeValue): string {
  const builder = new TypeTableBuilder();
  const root = builder.add(type);
  const writer = new BufferWriter();
  writeTypeTableSection(root, builder.entries, writer);
  return sha256Hex(writer.toUint8Array());
}

/** A digest's first 62 bits: the id of the recursive type whose table it is the SHA-256 of. */
function idOfDigest(digest: string): bigint {
  return BigInt(`0x${digest.slice(0, 16)}`) >> 2n;
}

/**
 * The id of the recursive type whose type table has the SHA-256 `digest`,
 * registered against it.
 *
 * @param digest - a SHA-256 digest, in lowercase hex
 * @returns the digest's first 62 bits
 * @throws {Error} When another digest this process registered has the same id.
 * @internal Exported for the guard's spec.
 */
export function recursiveIdFromDigest(digest: string): bigint {
  const id = idOfDigest(digest);
  const named = digestOfId.get(id);
  if (named === undefined) digestOfId.set(id, digest);
  else if (named !== digest) throw new Error(`Two recursive types have the id ${id}: their type tables hash to ${named} and ${digest}`);
  return id;
}

// =============================================================================
// Type Table Section Decoder
// =============================================================================

/**
 * Parsed type table entry before reconstruction to EastTypeValue.
 */
interface ParsedEntry {
  tag: number;
  /** For primitives: undefined. For others: parsed parameters. */
  childIndices: number[];
  /** For Struct/Variant: field/case names */
  names?: string[];
}

// ── Section skip-cache (#417) ─────────────────────────────────────────
// Every decode used to re-parse (and re-intern) the blob's whole type-table
// section; for recursive schemas (IRType, EastTypeValueType, UIComponentType)
// that parse dominates small-blob decode time. Sections are content-addressed
// here: same payload bytes ⇒ the same parsed (frozen, shared) table. Keyed on
// the FNV-1a-64 of the payload with a full byte compare on hit, so a corrupted
// section misses and parses/fails exactly as before. Bounded — the distinct
// schema count per process is tiny.

interface CachedTypeSection {
  /** A private copy of the section payload (the decode-time view aliases the
   *  caller's blob and must not be retained). */
  payload: Uint8Array;
  rootType: EastTypeValue;
  typeTable: readonly EastTypeValue[];
}

const TYPE_SECTION_CACHE_MAX = 128;
const typeSectionCache = new Map<number, CachedTypeSection[]>();
let typeSectionCacheCount = 0;

/** Fast FNV-1a-32 for the cache key. Number arithmetic on purpose — the
 *  BigInt FNV-1a-64 used for the v5 well-known wire hash costs more per byte
 *  than the parse this cache skips. Collisions are handled by the full byte
 *  compare below; the hash only needs distribution, not identity. */
function hashSectionPayload(bytes: Uint8Array): number {
  let h = 0x811c9dc5 | 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  // Fold the length in so same-hash different-length buckets never mix.
  return (h ^ bytes.length) >>> 0;
}

function payloadEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Read the type table section from a BufferReader.
 * Returns the root EastTypeValue and the full type table for IR restoration.
 *
 * The reader must be positioned after the magic bytes. Parsed sections are
 * cached by content (#417): decoding N blobs of the same schema parses the
 * section once and shares one frozen table.
 *
 * A read given `maxBytes` — a reader of a blob someone else wrote — refuses a
 * section past it as its length is read, before its bytes are, and parses a
 * section of its own: it may find one the cache holds, but never adds one, and
 * gives a recursive type in it its id without registering the id with the
 * process. So a section such a reader is sent leaves nothing behind it, whether
 * the decode goes on to read the blob or refuses it.
 *
 * @param reader - the reader, at the section
 * @param maxBytes - the most bytes the section may hold; none when left out
 * @throws {Beast2LimitError} When the section holds more than `maxBytes`
 *   (`maxTypeSectionBytes`)
 */
export function readTypeTableSection(reader: BufferReader, maxBytes?: number): {
  rootType: EastTypeValue;
  typeTable: EastTypeValue[];
} {
  const headerByteLength = reader.readVarint();
  if (maxBytes !== undefined && headerByteLength > maxBytes) {
    throw new Beast2LimitError("maxTypeSectionBytes", headerByteLength, null,
      `beast2: the type section holds ${headerByteLength} bytes, past the ${maxBytes} this decode reads`);
  }
  const payload = reader.readBytesView(headerByteLength);

  const key = hashSectionPayload(payload);
  const bucket = typeSectionCache.get(key);
  if (bucket) {
    for (const entry of bucket) {
      if (payloadEqual(entry.payload, payload)) {
        return { rootType: entry.rootType, typeTable: entry.typeTable as EastTypeValue[] };
      }
    }
  }
  if (maxBytes !== undefined) return parseTypeTableSectionPayload(payload, true);

  const result = parseTypeTableSectionPayload(payload, false);

  if (typeSectionCacheCount >= TYPE_SECTION_CACHE_MAX) {
    // Evict the oldest hash bucket (Map preserves insertion order).
    const oldest = typeSectionCache.keys().next().value;
    if (oldest !== undefined) {
      typeSectionCacheCount -= typeSectionCache.get(oldest)!.length;
      typeSectionCache.delete(oldest);
    }
  }
  const stored: CachedTypeSection = {
    payload: new Uint8Array(payload),
    rootType: result.rootType,
    typeTable: Object.freeze(result.typeTable),
  };
  const existing = typeSectionCache.get(key);
  if (existing) existing.push(stored);
  else typeSectionCache.set(key, [stored]);
  typeSectionCacheCount++;

  return { rootType: stored.rootType, typeTable: stored.typeTable as EastTypeValue[] };
}

/** Parse a type table section payload (`varint(root_idx) varint(count)
 *  entries…`) — the uncached path behind {@link readTypeTableSection}. A
 *  `bounded` parse — a section a bounded read was sent — holds the entries the
 *  section declares to its bytes, each at least one, before it allocates them,
 *  and registers no recursive type's id. */
function parseTypeTableSectionPayload(payload: Uint8Array, bounded: boolean): {
  rootType: EastTypeValue;
  typeTable: EastTypeValue[];
} {
  const reader = new BufferReader(payload, 0);
  const rootIdx = reader.readVarint();
  const entryCount = reader.readVarint();
  if (bounded && entryCount > payload.length) {
    throw new Error(`Type table declares ${entryCount} entries in ${payload.length} bytes`);
  }

  // Phase 1: Parse raw entries
  const parsed = new Array<ParsedEntry>(entryCount);
  for (let i = 0; i < entryCount; i++) {
    const tag = reader.readUint8();
    const parse = ENTRY_PARSERS[tag];
    if (!parse) throw new Error(`Type table entry ${i} has unknown tag 0x${tag.toString(16)}`);
    parsed[i] = parse(reader);
    // Every child index names an entry of this table.
    for (const child of parsed[i]!.childIndices) {
      if (child >= entryCount) throw new Error(`Type table entry ${i} references entry ${child} of ${entryCount}`);
    }
  }

  if (reader.offset !== payload.length) {
    throw new Error(`Type table size mismatch: expected offset ${payload.length}, got ${reader.offset}`);
  }
  if (rootIdx >= entryCount) {
    throw new Error(`Type table root index ${rootIdx} out of range (${entryCount} entries)`);
  }

  // Phase 2: Reconstruct EastTypeValue tree with Recursive wrapper/ref references
  const table = reconstructTypes(parsed, !bounded);

  return { rootType: table[rootIdx]!, typeTable: table };
}

/**
 * Skip the type table section without decoding.
 */
export function skipTypeTableSection(reader: BufferReader): void {
  reader.skip(reader.readVarint());
}

// ── Entry parsers (fixed-index dispatch table) ────────────────────────

type EntryParser = (reader: BufferReader) => ParsedEntry;

function parsePrimitive(tag: number): EntryParser {
  const entry: ParsedEntry = { tag, childIndices: [] };
  return () => entry;
}

function parseSingleParam(tag: number): EntryParser {
  return (r) => ({ tag, childIndices: [r.readVarint()] });
}

function parseDict(r: BufferReader): ParsedEntry {
  return { tag: TAG_DICT, childIndices: [r.readVarint(), r.readVarint()] };
}

function parseNamedFields(tag: number): EntryParser {
  return (r) => {
    const n = r.readVarint();
    const names: string[] = [];
    const indices: number[] = [];
    for (let i = 0; i < n; i++) {
      names.push(r.readStringUtf8Varint());
      indices.push(r.readVarint());
    }
    return { tag, childIndices: indices, names };
  };
}

function parseFunc(tag: number): EntryParser {
  return (r) => {
    const n = r.readVarint();
    const indices: number[] = [];
    for (let i = 0; i < n; i++) indices.push(r.readVarint());
    indices.push(r.readVarint()); // output
    return { tag, childIndices: indices };
  };
}

function parseRecursive(r: BufferReader): ParsedEntry {
  return { tag: TAG_RECURSIVE, childIndices: [r.readVarint()] };
}

const ENTRY_PARSERS: EntryParser[] = [
  /* 0x00 */ parsePrimitive(TAG_NULL),
  /* 0x01 */ parsePrimitive(TAG_STRING),
  /* 0x02 */ parsePrimitive(TAG_INTEGER),
  /* 0x03 */ parsePrimitive(TAG_FLOAT),
  /* 0x04 */ parsePrimitive(TAG_BOOLEAN),
  /* 0x05 */ parsePrimitive(TAG_DATETIME),
  /* 0x06 */ parsePrimitive(TAG_BLOB),
  /* 0x07 */ parsePrimitive(TAG_NEVER),
  /* 0x08 */ parseNamedFields(TAG_VARIANT),
  /* 0x09 */ parseNamedFields(TAG_STRUCT),
  /* 0x0A */ parseSingleParam(TAG_ARRAY),
  /* 0x0B */ parseDict,
  /* 0x0C */ parseSingleParam(TAG_SET),
  /* 0x0D */ parseSingleParam(TAG_REF),
  /* 0x0E */ parseSingleParam(TAG_VECTOR),
  /* 0x0F */ parseSingleParam(TAG_MATRIX),
  /* 0x10 */ parseFunc(TAG_FUNCTION),
  /* 0x11 */ parseFunc(TAG_ASYNC_FUNCTION),
  /* 0x12 */ parseRecursive,
];

// ── Reconstruction: flat table → EastTypeValue with wrapper/ref recursion ──

const TAG_TO_CASE: string[] = [
  "Null", "String", "Integer", "Float", "Boolean", "DateTime", "Blob", "Never",
  "Variant", "Struct", "Array", "Dict", "Set", "Ref", "Vector", "Matrix",
  "Function", "AsyncFunction", "Recursive",
];

const PRIMITIVE_ETV: EastTypeValue[] = [
  variant("Null", null) as EastTypeValue,
  variant("String", null) as EastTypeValue,
  variant("Integer", null) as EastTypeValue,
  variant("Float", null) as EastTypeValue,
  variant("Boolean", null) as EastTypeValue,
  variant("DateTime", null) as EastTypeValue,
  variant("Blob", null) as EastTypeValue,
  variant("Never", null) as EastTypeValue,
];

/** A type built inside a wrapper's body, with the shallowest open wrapper
 *  (a stack position) its `ref`s reach. */
interface OpenBuild {
  value: EastTypeValue;
  minRef: number;
}

/**
 * Reconstruct EastTypeValue objects from parsed flat table entries.
 *
 * A Recursive entry becomes `wrapper({id, inner})`, and inside its body a
 * reference back to it is `ref(id)`. The walk names it by its table index,
 * then {@link nameWrappers} by its id, so a type read off the wire is the same
 * type value as the one built in code. The returned
 * table holds every entry's **closed** form — built in no wrapper's scope, so
 * it is a complete type wherever it is used (v4 value-table entries name
 * element types by index).
 *
 * The same entry can be reached from inside a wrapper's body and from outside
 * it — a canonical table writes `Array<T>` once whether it occurs as `T`'s
 * child or as another field's type — and the two readings are different
 * objects: inside, references to `T` are `ref`s; outside, they are the
 * wrapper. So an object built under a wrapper (one that holds a `ref` to it)
 * is memoized only for that wrapper's scope, and an object that references no
 * open wrapper is closed and memoized for good. One table index yields one
 * closed object, shared by every reference to it, so a decoded type is a
 * canonical input to {@link TypeTableBuilder} in turn.
 *
 * The walk is top-down, so the outside reading of `Array<T>` can be under
 * construction when `T` — its child, indexed before it — opens and its body
 * reaches `Array<T>` again. That re-entry is `T`'s own recursion, built as
 * the inside reading in `T`'s scope; only a cycle with no wrapper in it is
 * malformed. So entries under construction are tracked per open wrapper
 * (#773 — east-ui's `TreeView.nodes`, an `Array<Inner>` whose `Inner` has
 * `children: Array<self>`, under the `UIComponentType` wrapper).
 *
 * `register` registers each wrapper's id with the process, as
 * {@link recursiveTypeId} does; a section a bounded read was sent registers none.
 */
function reconstructTypes(parsed: ParsedEntry[], register: boolean): EastTypeValue[] {
  const closed = new Array<EastTypeValue | undefined>(parsed.length);
  // Open wrapper indices, outermost first; `scopes[i]` memoizes what was
  // built under `stack[i]` and reaches an open wrapper.
  const stack: number[] = [];
  const scopes: Map<number, OpenBuild>[] = [];
  // Non-wrapper entries under construction since the innermost open wrapper
  // was pushed (`building[0]` for none): a cycle through them has no wrapper
  // to close it and is malformed. Reaching one from inside a wrapper opened
  // later is that wrapper's recursion, so each wrapper starts a fresh set.
  const building: Set<number>[] = [new Set()];
  // Shallowest stack position referenced by the subtree under construction
  // (Infinity = nothing referenced).
  let minRef = Infinity;

  function build(idx: number): EastTypeValue {
    const pos = stack.indexOf(idx);
    if (pos !== -1) {
      if (pos < minRef) minRef = pos;
      return variant("Recursive", variant("ref", BigInt(idx))) as EastTypeValue;
    }
    const done = closed[idx];
    if (done !== undefined) return done;
    if (scopes.length > 0) {
      const scoped = scopes[scopes.length - 1]!.get(idx);
      if (scoped !== undefined) {
        if (scoped.minRef < minRef) minRef = scoped.minRef;
        return scoped.value;
      }
    }

    const entry = parsed[idx]!;
    if (entry.tag <= TAG_NEVER) {
      const primitive = PRIMITIVE_ETV[entry.tag]!;
      closed[idx] = primitive;
      return primitive;
    }

    const depth = stack.length;
    const outerMinRef = minRef;
    minRef = Infinity;
    let result: EastTypeValue;
    if (entry.tag === TAG_RECURSIVE) {
      stack.push(idx);
      scopes.push(new Map());
      building.push(new Set());
      let inner: EastTypeValue;
      try {
        inner = build(entry.childIndices[0]!);
      } finally {
        stack.pop();
        scopes.pop();
        building.pop();
      }
      result = variant("Recursive", variant("wrapper", { id: BigInt(idx), inner })) as unknown as EastTypeValue;
    } else {
      const open = building[building.length - 1]!;
      if (open.has(idx)) {
        throw new Error(`Type table entry ${idx} refers to itself without a Recursive wrapper`);
      }
      open.add(idx);
      try {
        result = buildCompound(entry);
      } finally {
        open.delete(idx);
      }
    }
    const mine = minRef;
    // Closed ⇔ nothing under this entry referenced a wrapper open above it
    // (a wrapper's own self-references sit at `depth`, so it stays closed).
    if (mine >= depth) {
      closed[idx] = result;
    } else {
      scopes[scopes.length - 1]!.set(idx, { value: result, minRef: mine });
    }
    minRef = Math.min(outerMinRef, mine);
    return result;
  }

  function buildCompound(entry: ParsedEntry): EastTypeValue {
    switch (entry.tag) {
      case TAG_VARIANT:
      case TAG_STRUCT: {
        const members = entry.names!.map((name, i) => ({ name, type: build(entry.childIndices[i]!) }));
        return variant(TAG_TO_CASE[entry.tag]!, members) as EastTypeValue;
      }
      case TAG_ARRAY:
      case TAG_SET:
      case TAG_REF:
      case TAG_VECTOR:
      case TAG_MATRIX:
        return variant(TAG_TO_CASE[entry.tag]!, build(entry.childIndices[0]!)) as EastTypeValue;
      case TAG_DICT: {
        const key = build(entry.childIndices[0]!);
        const value = build(entry.childIndices[1]!);
        return variant("Dict", { key, value }) as EastTypeValue;
      }
      case TAG_FUNCTION:
      case TAG_ASYNC_FUNCTION: {
        const n = entry.childIndices.length - 1;
        const inputs: EastTypeValue[] = [];
        for (let i = 0; i < n; i++) inputs.push(build(entry.childIndices[i]!));
        const output = build(entry.childIndices[n]!);
        return variant(TAG_TO_CASE[entry.tag]!, { inputs, output }) as EastTypeValue;
      }
      default:
        throw new Error(`Unexpected compound tag 0x${entry.tag.toString(16)}`);
    }
  }

  // Build ALL entries (not just root-reachable) in their closed form. Extra
  // entries from IR capture types are needed for function IR type restoration
  // during v4 decode.
  for (let i = 0; i < parsed.length; i++) {
    if (closed[i] === undefined) build(i);
  }

  return nameWrappers(closed as EastTypeValue[], register);
}

/**
 * Renames a decoded table's wrappers from their table indices to their ids
 * ({@link recursiveTypeId}). The renamed table keeps the decoded one's
 * sharing, one object for one object, so it is still a canonical input to
 * {@link TypeTableBuilder}; a subtree holding no recursive type is kept as it
 * is. An id is registered with the process when `register` says so.
 */
function nameWrappers(table: EastTypeValue[], register: boolean): EastTypeValue[] {
  const ids = new Map<bigint, bigint>();
  for (let i = 0; i < table.length; i++) {
    if (table[i]!.type === "Recursive") {
      ids.set(BigInt(i), register ? recursiveTypeId(table[i]!) : idOfDigest(tableDigest(table[i]!)));
    }
  }
  if (ids.size === 0) return table;
  const renamed = new Map<EastTypeValue, EastTypeValue>();
  const rename = (t: EastTypeValue): EastTypeValue => {
    const done = renamed.get(t);
    if (done !== undefined) return done;
    let result: EastTypeValue;
    switch (t.type) {
      case "Never": case "Null": case "Boolean": case "Integer":
      case "Float": case "String": case "DateTime": case "Blob":
        return t;
      case "Ref": case "Array": case "Set": case "Vector": case "Matrix": {
        const value = rename(t.value);
        result = value === t.value ? t : variant(t.type, value) as EastTypeValue;
        break;
      }
      case "Dict": {
        const key = rename(t.value.key);
        const value = rename(t.value.value);
        result = key === t.value.key && value === t.value.value ? t : variant("Dict", { key, value });
        break;
      }
      case "Struct": case "Variant": {
        const members = t.value as { name: string; type: EastTypeValue }[];
        const types = members.map(m => rename(m.type));
        result = types.every((type, i) => type === members[i]!.type)
          ? t
          : variant(t.type, members.map((m, i) => ({ name: m.name, type: types[i]! }))) as EastTypeValue;
        break;
      }
      case "Function": case "AsyncFunction": {
        const inputs = (t.value.inputs as EastTypeValue[]).map(rename);
        const output = rename(t.value.output);
        result = output === t.value.output && inputs.every((input, i) => input === t.value.inputs[i])
          ? t
          : variant(t.type, { inputs, output }) as EastTypeValue;
        break;
      }
      case "Recursive": {
        const payload = t.value as RecursivePayload;
        result = (payload.type === "ref"
          ? variant("Recursive", variant("ref", ids.get(payload.value)!))
          : variant("Recursive", variant("wrapper", { id: ids.get(payload.value.id)!, inner: rename(payload.value.inner) }))) as unknown as EastTypeValue;
        break;
      }
    }
    renamed.set(t, result);
    return result;
  };
  return table.map(rename);
}
