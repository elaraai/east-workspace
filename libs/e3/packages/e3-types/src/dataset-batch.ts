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
  ArrayType, BooleanType, IntegerType, OptionType, StringType, StructType, VariantType, type ValueTypeOf,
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
