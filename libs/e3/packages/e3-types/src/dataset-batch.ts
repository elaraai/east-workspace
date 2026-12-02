/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The bodies and answers of a dataset's batch reads (#1351): a POST to the
 * dataset's own path that names one batch — `findKeys=true`, `rows=true`,
 * `runs=true`, `place=true` or `within=true` — its body beast2 of that batch's
 * request type, and its answer beast2 of the batch's answer type. A rows or
 * runs answer is of a type the dataset's own decides (`datasetRowsType`,
 * `indexWindowType`, or the dataset's), so only its request is declared here.
 *
 * The client encodes a body with `encodeBeast2For`, whose v5 frames are
 * deflated by the encoding itself, in every runtime a client runs in, so a
 * batch of thousands of searches whose literals repeat travels in a fraction
 * of its logical size.
 */

import {
  ArrayType, Beast2LimitError, BooleanType, IntegerType, OptionType, StringType, StructType, VariantType, decodeBeast2For, isTypeValueEqual,
  readBeast2LogicalBytes, toEastTypeValue, type Beast2DecodeLimits, type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';
import { TreePathType } from './structure.js';

/**
 * A run of a collection's rows: its first row and how many rows it holds — a
 * narrowing's resolved runs are a list of them, ascending and disjoint.
 *
 * @property row - The run's first row, in the collection's order
 * @property count - How many rows it holds
 */
export const DatasetRunType = StructType({
  row: IntegerType,
  count: IntegerType,
});
export type DatasetRun = ValueTypeOf<typeof DatasetRunType>;

/**
 * One key search of a batch, its fields what a single search's query
 * parameters are: a whole-key `.east` literal (`key`); a String prefix
 * (`prefix`) and/or `.east` literals of a Struct key's exact leading fields
 * (`fields`); or a range, `.east` literals of a leading part of the flattened
 * key (`from`, `to`). A search names exactly one form, which the server
 * checks, refusing any other as a single search is refused.
 *
 * @property key - A whole-key literal
 * @property prefix - A String prefix: of the key, or of the field after `fields`
 * @property fields - Literals of a Struct key's leading fields, in order
 * @property from - The range's lower bound, inclusive
 * @property to - The range's upper bound, exclusive
 */
export const DatasetKeySearchType = StructType({
  key: OptionType(StringType),
  prefix: OptionType(StringType),
  fields: OptionType(ArrayType(StringType)),
  from: OptionType(ArrayType(StringType)),
  to: OptionType(ArrayType(StringType)),
});
export type DatasetKeySearchValue = ValueTypeOf<typeof DatasetKeySearchType>;

/**
 * The body of a batch of key searches (`findKeys=true`): the searches,
 * answered in this order. The index they search and the content they are
 * pinned to are the request's query parameters (`index=`, `hash=`).
 *
 * @property queries - The searches: at most 10,000
 */
export const DatasetFindKeysRequestType = StructType({
  queries: ArrayType(DatasetKeySearchType),
});
export type DatasetFindKeysRequestValue = ValueTypeOf<typeof DatasetFindKeysRequestType>;

/**
 * One key search's answer, as a single search answers it.
 *
 * @property found - Whether any row matched
 * @property row - The first row matched; for a miss, the row the key would take
 * @property count - How many rows matched
 */
export const DatasetKeyFoundType = StructType({
  found: BooleanType,
  row: IntegerType,
  count: IntegerType,
});
export type DatasetKeyFound = ValueTypeOf<typeof DatasetKeyFoundType>;

/** A batch of key searches' answer: each search's, in the order asked. */
export const DatasetFindKeysAnswerType = ArrayType(DatasetKeyFoundType);
export type DatasetFindKeysAnswer = ValueTypeOf<typeof DatasetFindKeysAnswerType>;

/**
 * The runs of a record's index whose entries' keys a read of a Dict's rows
 * asks the rows of (#1393): the server reads the keys from the index, so none
 * travels.
 *
 * @property path - The record's path, in the Dict's workspace
 * @property index - The index the runs are rows of
 * @property hash - The record's content hash the runs are positions at
 * @property runs - The runs: ascending, disjoint, each inside the index — at
 *   most 10,000
 */
export const DatasetRowsKeysOfType = StructType({
  path: TreePathType,
  index: StringType,
  hash: StringType,
  runs: ArrayType(DatasetRunType),
});
export type DatasetRowsKeysOfValue = ValueTypeOf<typeof DatasetRowsKeysOfType>;

/**
 * The body of a read of a Dict's rows (`rows=true`): the keys, as `.east`
 * literals answered in this order, or the runs of a record's index that name
 * them. The Dict's own pin is the request's `hash=`.
 */
export const DatasetRowsRequestType = VariantType({
  keys: ArrayType(StringType),
  keysOf: DatasetRowsKeysOfType,
});
export type DatasetRowsRequestValue = ValueTypeOf<typeof DatasetRowsRequestType>;

/**
 * The body of a read of several runs (`runs=true`): the runs, ascending and
 * disjoint. The pin, the index and the join are the request's query
 * parameters (`hash=`, `index=`, `join=true`).
 *
 * @property runs - The runs: at most 10,000
 */
export const DatasetRunsRequestType = StructType({
  runs: ArrayType(DatasetRunType),
});
export type DatasetRunsRequestValue = ValueTypeOf<typeof DatasetRunsRequestType>;

/**
 * The body of a placement (`place=true`, #1349): a narrowing's runs of one of
 * the record's indexes, and the window of their entries it places. The
 * record's pin is the request's `hash=`.
 *
 * @property index - The index the runs are rows of
 * @property runs - The runs: at most 10,000
 * @property offset - The runs' first entry it places, counting through them as
 *   one sequence (0 when none)
 * @property limit - How many of the runs' entries it places at most (a page's
 *   bounds when none, and they clamp it)
 */
export const DatasetPlaceRequestType = StructType({
  index: StringType,
  runs: ArrayType(DatasetRunType),
  offset: OptionType(IntegerType),
  limit: OptionType(IntegerType),
});
export type DatasetPlaceRequestValue = ValueTypeOf<typeof DatasetPlaceRequestType>;

/**
 * A record segment a placement's entries fall in.
 *
 * @property segment - The segment's number in the record's manifest
 * @property offset - Its first row in the record's order
 * @property count - How many rows it holds
 * @property rows - How many of the placement's entries it holds
 */
export const DatasetPlaceSegmentType = StructType({
  segment: IntegerType,
  offset: IntegerType,
  count: IntegerType,
  rows: IntegerType,
});
export type DatasetPlaceSegment = ValueTypeOf<typeof DatasetPlaceSegmentType>;

/**
 * A placement's answer: the record segments the window's entries fall in, in
 * the record's order and only those that hold some, and how many entries it
 * placed.
 *
 * @property segments - The segments
 * @property placed - How many of the runs' entries it placed, from the offset
 */
export const DatasetPlaceAnswerType = StructType({
  segments: ArrayType(DatasetPlaceSegmentType),
  placed: IntegerType,
});
export type DatasetPlaceAnswer = ValueTypeOf<typeof DatasetPlaceAnswerType>;

/**
 * The body of a membership read (`within=true`, #1349): a narrowing's runs of
 * one of the record's indexes, and index entry keys to answer of. The record's
 * pin is the request's `hash=`.
 *
 * @property index - The index the runs are rows of
 * @property runs - The runs: at most 10,000
 * @property keys - `.east` literals of the entries' keys, `(ik=…, k=…)`,
 *   answered in this order: at most 10,000
 */
export const DatasetWithinRequestType = StructType({
  index: StringType,
  runs: ArrayType(DatasetRunType),
  keys: ArrayType(StringType),
});
export type DatasetWithinRequestValue = ValueTypeOf<typeof DatasetWithinRequestType>;

/** A membership read's answer: whether each key lies in one of the runs, in the order asked. */
export const DatasetWithinAnswerType = ArrayType(BooleanType);
export type DatasetWithinAnswer = ValueTypeOf<typeof DatasetWithinAnswerType>;

/**
 * The most bytes a batch read's beast2 body holds: 16 MiB on the wire, and
 * 16 MiB once its frames are inflated.
 *
 * @remarks
 * A batch names at most 10,000 queries, keys or runs, so a batch of the most
 * it names has some 1.6 KB of `.east` literals for each, and the cap is four
 * times a page's byte budget, the most an answer holds. The body's frames are
 * deflated, so its wire bytes are a fraction of what it holds: the cap bounds
 * both. A route refuses a body past it on the wire before reading it whole,
 * and {@link decodeDatasetBatchBody} one past it once inflated before
 * inflating any frame.
 */
export const DATASET_BATCH_BODY_MAX = 16 * 1024 * 1024;

/**
 * The most queries, keys or runs one batch read names: 10,000, the most rows a
 * page holds (e3-api-server's `PAGE_MAX_LIMIT`), so a batch's answer is at most
 * a page's worth of entries.
 *
 * @remarks
 * {@link decodeDatasetBatchBody} holds every list of a body to it as the body
 * is decoded, before the list is built, so a body naming more is refused before
 * its value exists; e3-api-server's handlers hold a request handed to them as a
 * value to it too.
 */
export const DATASET_BATCH_MAX = 10_000;

/**
 * The most literals one key search of a batch is counted as naming, for the
 * entries a batch of key searches holds in all: a range whose both bounds name
 * 16 leaves of the key, and the search itself.
 *
 * @remarks
 * A search's literals are held to its key's own fields by the handler, which
 * the body's decode does not know, so the decode holds the batch to this many
 * entries for each of its {@link DATASET_BATCH_MAX} searches: a key of more
 * than 16 leaves searched by both bounds in full in a batch of 10,000 is a
 * batch to split.
 */
const KEY_SEARCH_ENTRIES = 33;

/**
 * The most bytes a batch body's type section holds: 1 KiB.
 *
 * @remarks
 * A batch's request type writes a section of 27 to 80 bytes (a read of runs',
 * a batch of key searches'). The table is canonical in every runtime (#770),
 * but the bound does not rest on that: a section of the batch's type in any
 * form fits it twelve times over, and is parsed and checked as any is. One
 * past it is no batch's, and is refused as its length is read, before it is
 * parsed. A body's section is parsed apart from the process's type-section
 * cache, and names no recursive type to the process, so a section a client
 * sends — refused, of another type, or the batch's own — leaves nothing behind.
 */
const BATCH_TYPE_SECTION_BYTES = 1024;

/**
 * The limits every batch's body is decoded under, beside its total: its lists,
 * its type section, and no back-reference — a body names each of its lists
 * once, so a list it names again is no client's, whose entries the total would
 * count once however often it stands in the value.
 */
const BODY_LIMITS = { maxEntries: DATASET_BATCH_MAX, maxTypeSectionBytes: BATCH_TYPE_SECTION_BYTES, backReferences: false } as const;

/**
 * Each batch read's request type, by the query flag that names the batch
 * (`findKeys=true`, …), the name a refusal gives it, and the limits its body's
 * decode is held to.
 *
 * @remarks
 * Every list of a body holds at most {@link DATASET_BATCH_MAX} entries — the
 * queries, keys or runs the batch names, and each search's `fields`, `from` and
 * `to` and a `keysOf` path alike — and the body at most `maxTotalEntries` in
 * all: the runs of a read of runs or a placement; the keys or runs of a read of
 * rows and the segments of a `keysOf` path; the runs and the keys of a
 * membership read; and a batch of key searches' searches and
 * {@link KEY_SEARCH_ENTRIES} less one literals for each. Its type section
 * holds at most {@link BATCH_TYPE_SECTION_BYTES}, and it names no list twice
 * (`backReferences: false`).
 */
export const DATASET_BATCH_REQUESTS = {
  findKeys: {
    type: DatasetFindKeysRequestType, name: 'DatasetFindKeysRequestType',
    limits: { ...BODY_LIMITS, maxTotalEntries: DATASET_BATCH_MAX * KEY_SEARCH_ENTRIES },
  },
  rows: {
    type: DatasetRowsRequestType, name: 'DatasetRowsRequestType',
    limits: { ...BODY_LIMITS, maxTotalEntries: 2 * DATASET_BATCH_MAX },
  },
  runs: {
    type: DatasetRunsRequestType, name: 'DatasetRunsRequestType',
    limits: { ...BODY_LIMITS, maxTotalEntries: DATASET_BATCH_MAX },
  },
  place: {
    type: DatasetPlaceRequestType, name: 'DatasetPlaceRequestType',
    limits: { ...BODY_LIMITS, maxTotalEntries: DATASET_BATCH_MAX },
  },
  within: {
    type: DatasetWithinRequestType, name: 'DatasetWithinRequestType',
    limits: { ...BODY_LIMITS, maxTotalEntries: 2 * DATASET_BATCH_MAX },
  },
} as const;

/** A batch read, by the query flag that names it. */
export type DatasetBatch = keyof typeof DATASET_BATCH_REQUESTS;

/** The value a batch read's body decodes to. */
export type DatasetBatchRequestValue<B extends DatasetBatch> = ValueTypeOf<(typeof DATASET_BATCH_REQUESTS)[B]['type']>;

/**
 * Why a batch read's body was refused: `payload_too_large`, its frames
 * declaring more than the cap once inflated; `too_many`, a list of it naming
 * more than {@link DATASET_BATCH_MAX} entries, or all of them more than its
 * batch's limits; or `not_beast2`, bytes that are no beast2 value of the
 * batch's request type. Its message is the refusal's words, as a route answers
 * them.
 */
export class DatasetBatchBodyError extends Error {
  /** Which refusal it is: a route answers the first 413, the others 400. */
  readonly refusal: 'payload_too_large' | 'too_many' | 'not_beast2';

  constructor(refusal: 'payload_too_large' | 'too_many' | 'not_beast2', message: string) {
    super(message);
    this.name = 'DatasetBatchBodyError';
    this.refusal = refusal;
  }
}

/** The words of the refusal of a list past {@link DATASET_BATCH_MAX}, as the handler words it. */
const tooMany = (what: string, unit: string) => (count: number): string =>
  `${what} takes at most ${DATASET_BATCH_MAX} ${unit}; this one has ${count}`;

/**
 * Each batch as its refusals name it, and the lists of its body whose refusal
 * past {@link DATASET_BATCH_MAX} the handler words: by the list's type, which
 * is the one list of that type in its batch's body.
 */
const BATCH_LISTS: { readonly [B in DatasetBatch]: { readonly noun: string; readonly lists: readonly { type: EastTypeValue; words: (count: number) => string }[] } } = {
  findKeys: {
    noun: 'a batch of key searches',
    lists: [{ type: toEastTypeValue(ArrayType(DatasetKeySearchType)), words: tooMany('A batch of key searches', 'queries') }],
  },
  rows: {
    noun: 'a read of rows',
    lists: [
      { type: toEastTypeValue(ArrayType(StringType)), words: tooMany('A read of rows by key', 'keys') },
      { type: toEastTypeValue(ArrayType(DatasetRunType)), words: tooMany('A read of rows by runs', 'runs') },
    ],
  },
  runs: { noun: 'a read of runs', lists: [{ type: toEastTypeValue(ArrayType(DatasetRunType)), words: tooMany('A read of runs', 'runs') }] },
  place: { noun: 'a placement', lists: [{ type: toEastTypeValue(ArrayType(DatasetRunType)), words: tooMany('A placement', 'runs') }] },
  within: {
    noun: 'a membership read',
    lists: [
      { type: toEastTypeValue(ArrayType(DatasetRunType)), words: tooMany('A membership read', 'runs') },
      { type: toEastTypeValue(ArrayType(StringType)), words: tooMany('A membership read', 'keys') },
    ],
  },
};

/** The refusal of a body the decode refused for a limit of its batch's. */
function tooManyRefusal(batch: DatasetBatch, err: Beast2LimitError): DatasetBatchBodyError {
  const { noun, lists } = BATCH_LISTS[batch];
  const limits: Beast2DecodeLimits = DATASET_BATCH_REQUESTS[batch].limits;
  if (err.limit === 'maxEntries') {
    const collection = err.type;
    const list = collection === null ? undefined : lists.find((l) => isTypeValueEqual(l.type, collection));
    return new DatasetBatchBodyError('too_many', list !== undefined
      ? list.words(err.count)
      : `The body of ${noun} holds a list of ${err.count} entries, past the ${DATASET_BATCH_MAX} any list of it holds at most`);
  }
  return new DatasetBatchBodyError('too_many',
    `The body of ${noun} holds at least ${err.count} entries in all, past the ${limits.maxTotalEntries} it holds at most: split it into smaller batches`);
}

const decoders = new Map<DatasetBatch, (bytes: Uint8Array) => unknown>();

/**
 * Decodes a batch read's body as its batch's request type, under the cap: the
 * one decode of it, which the route and a host that reads the body ahead of
 * the route — to authorize what it names — both call, so both read exactly
 * the same value under the same bounds.
 *
 * @remarks
 * The body's logical size is read from its frame headers first, before any
 * frame is inflated (east's `readBeast2LogicalBytes`, which refuses bytes
 * after the header that are no frame and a body that carries an index
 * footer, and holds its type section to {@link BATCH_TYPE_SECTION_BYTES}
 * before parsing it, keeping nothing of it), and a body past `cap` there is
 * refused; then it is decoded under its
 * batch's limits (`DATASET_BATCH_REQUESTS[batch].limits`), which refuse a list
 * past {@link DATASET_BATCH_MAX} as its count is read, before it is built, in
 * the words the handler refuses a request of one entry too many in. The bytes
 * on the wire are the caller's to bound as it reads them: a route refuses a
 * body past the cap before it holds it whole.
 *
 * @param batch - The batch, by its query flag
 * @param bytes - The body
 * @param cap - The most bytes it may hold once inflated (default
 *   {@link DATASET_BATCH_BODY_MAX})
 * @returns The decoded body
 * @throws {DatasetBatchBodyError} `payload_too_large` when its frames declare
 *   more than `cap` bytes; `too_many` when a list of it names more than
 *   {@link DATASET_BATCH_MAX} entries, or all of them more than its batch's
 *   limits; `not_beast2` when it is no beast2 value of the batch's request type
 *
 * @example
 * ```ts
 * const asked = decodeDatasetBatchBody('rows', bytes);
 * if (asked.type === 'keysOf') authorize(asked.value.path);
 * ```
 */
export function decodeDatasetBatchBody<B extends DatasetBatch>(
  batch: B, bytes: Uint8Array, cap: number = DATASET_BATCH_BODY_MAX,
): DatasetBatchRequestValue<B> {
  const { type, name } = DATASET_BATCH_REQUESTS[batch];
  const notBeast2 = (err: unknown): DatasetBatchBodyError =>
    new DatasetBatchBodyError('not_beast2', `The body is not beast2 of ${name}: ${err instanceof Error ? err.message : String(err)}`);
  let logical: number;
  try {
    logical = readBeast2LogicalBytes(bytes, DATASET_BATCH_REQUESTS[batch].limits);
  } catch (err) {
    throw notBeast2(err);
  }
  if (logical > cap) {
    throw new DatasetBatchBodyError('payload_too_large',
      `A batch read's body inflates to ${logical} bytes, past the ${cap} a batch's body holds at most: split it into smaller batches`);
  }
  let decode = decoders.get(batch);
  if (decode === undefined) {
    decode = decodeBeast2For(type, { limits: DATASET_BATCH_REQUESTS[batch].limits });
    decoders.set(batch, decode);
  }
  try {
    return decode(bytes) as DatasetBatchRequestValue<B>;
  } catch (err) {
    if (err instanceof Beast2LimitError && (err.limit === 'maxEntries' || err.limit === 'maxTotalEntries')) throw tooManyRefusal(batch, err);
    throw notBeast2(err);
  }
}
