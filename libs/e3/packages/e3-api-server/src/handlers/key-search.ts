/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Key searches over a stored Set or Dict: a query compiled into the monotone
 * bounds it locates, and the bounds of many queries located together, each
 * segment they touch read once (#1351).
 *
 * Every form of a search addresses one contiguous row range in the canonical
 * key order, so each is one or two monotone predicates — false, then true,
 * over the keys in order — and a predicate's boundary row is found by a bisect
 * of the manifest's fences, which reads nothing, then a binary search of the
 * one segment that holds it, which decodes the keys it compares and no value.
 * A search through an index addresses the index
 * key, `ik`, and ranges bound the index collection's flattened key.
 *
 * @packageDocumentation
 */

import {
  equalFor, isVariant, keyAtOrPast, keyLeaves, printFor, segmentKeyTypeOf, some, StringType, toEastTypeValue, type EastTypeValue, type option, type variant,
} from '@elaraai/east';
import type { DatasetSegments, StorageBackend } from '@elaraai/e3-core/portable';
import { comparators, DeadlinePassedError, eachSegment, firstWhere, Pace, parsers, readFence, rowsBefore, type DecodedSegment, type SegmentRef } from './segments.js';

/**
 * One key search: exactly one form — `key` (a whole-key `.east` literal),
 * `prefix` and/or `fields` (exact leading fields of a Struct key, then a
 * String prefix of the next), or a `from`/`to` range of `.east` literals of a
 * leading prefix of the flattened key.
 */
export interface KeySearchQuery {
  key?: string;
  prefix?: string;
  fields?: string[];
  from?: string[];
  to?: string[];
}

/** Where a bound fell: its row, and the key at that row when there is one. */
export interface Located {
  row: number;
  key: unknown;
  hasKey: boolean;
}

/** Why a query cannot be searched, as a route refuses it. */
export interface KeySearchRefusal {
  /** The error's type: `bad_request` or `key_parse_error`. */
  type: string;
  message: string;
}

/** A monotone predicate locating a search boundary, optionally annotated with
 *  an exact-fence matcher: when `exact(fence)` holds, every key strictly before
 *  `fence` is guaranteed not to satisfy the predicate, letting `locateAll`
 *  resolve the boundary at `fence`'s row without reading the preceding segment. */
export type KeyBound = ((key: unknown) => boolean) & {
  readonly exact?: (fence: unknown) => boolean;
};

/** Annotates a monotone bound predicate with an exact-fence short-circuit matcher. */
function withExact(pred: (key: unknown) => boolean, exact: (fence: unknown) => boolean): KeyBound {
  return Object.assign(pred, { exact });
}

/** A compiled search: the bounds it locates, and its answer from where they fell. */
export interface KeySearch {
  /** The monotone predicates to locate, in order. */
  readonly bounds: readonly KeyBound[];
  /**
   * The answer, from where each bound fell.
   *
   * @param located - Each bound's location, in the order of {@link bounds}
   * @param elementCount - The collection's element count, which an open end
   *   of a range reaches
   */
  answer(located: readonly Located[], elementCount: number): { found: boolean; row: number; count: number };
}

/**
 * The literals a batch's searches have parsed, by where in the key each is:
 * the same text at the same place recurs in thousands of a batch's searches —
 * the leading fields every bound of a window shares — and is parsed once.
 *
 * @remarks
 * One memo serves the searches of one request against one collection
 * ({@link KeySearchTarget}): a place names a type of that collection's key,
 * so a memo is never kept past the request, nor shared between collections.
 * A literal's parse, its failure among them, is the one a search without the
 * memo makes, so a batch answers and refuses exactly as its searches alone do.
 */
export interface KeySearchMemo {
  /**
   * A literal parsed as a value of the type at a place of the key.
   *
   * @param place - Where in the key: `key`, `field <j>` or `leaf <i>`
   * @param type - The type at that place
   * @param literal - The `.east` text
   * @returns The parse: the value, or why it is not one
   */
  parse(place: string, type: EastTypeValue, literal: string): ParsedLiteral;
}

/** A literal's parse, as East's `parseFor` answers it. */
export type ParsedLiteral = { success: true; value: unknown } | { success: false; error: string };

/**
 * A memo for the searches of one request: each place's parser built once, and
 * each distinct literal at it parsed once.
 *
 * @returns An empty memo
 */
export function keySearchMemo(): KeySearchMemo {
  const places = new Map<string, { parse: (literal: string) => ParsedLiteral; parsed: Map<string, ParsedLiteral> }>();
  return {
    parse(place, type, literal) {
      let at = places.get(place);
      if (at === undefined) {
        at = { parse: parsers(type), parsed: new Map() };
        places.set(place, at);
      }
      let parsed = at.parsed.get(literal);
      if (parsed === undefined) {
        parsed = at.parse(literal);
        at.parsed.set(literal, parsed);
      }
      return parsed;
    },
  };
}

/** What a search is compiled against: the collection it searches. */
export interface KeySearchTarget {
  /** The collection's key type: a Dict's key, a Set's element — for an index,
   *  `{ik, k}`. */
  keyType: EastTypeValue;
  /** Whether the collection is an index, whose forms address `ik`. */
  indexed: boolean;
  /** How a refusal names the keys searched. */
  keysNoun: string;
}

/**
 * Compiles a key search against a collection: its bounds, or why it cannot be
 * searched.
 *
 * @param query - The search
 * @param target - The collection's key type, and whether it is an index
 * @param memo - The literals the request's other searches of the same
 *   collection have parsed: a batch passes one memo to every search it
 *   compiles; a lone search parses its own
 * @returns The compiled search, or the refusal a route answers it with
 */
const STRING_TYPE_VALUE: EastTypeValue = toEastTypeValue(StringType);
const stringEqual = equalFor(StringType);
const printString = printFor(StringType);

/** Whether `type` is `Option<String>` (`Variant<{ none: Null, some: String }>`). */
function isOptionStringType(type: EastTypeValue): boolean {
  if (type.type !== 'Variant') return false;
  const cases = type.value as { name: string; type: EastTypeValue }[];
  return cases.length === 2
    && cases.some(c => stringEqual(c.name, 'none') && c.type.type === 'Null')
    && cases.some(c => stringEqual(c.name, 'some') && c.type.type === 'String');
}

/** Compiles a case-scoped `fields` (+ optional `prefix`) search over a `Variant` key. */
function compileVariantFieldsSearch(
  formKeyType: EastTypeValue,
  formKey: (k: unknown) => unknown,
  indexed: boolean,
  fields: readonly string[],
  prefix: string | undefined,
  memo: KeySearchMemo,
): KeySearch | KeySearchRefusal {
  const variantMeta = formKeyType.value as { name: string; type: EastTypeValue }[];
  const parsedCase = memo.parse('variant:case', STRING_TYPE_VALUE, fields[0]!);
  if (!parsedCase.success) {
    return { type: 'key_parse_error', message: `variant case: ${parsedCase.error}` };
  }
  const caseName = parsedCase.value as string;
  const caseEntry = variantMeta.find(c => stringEqual(c.name, caseName));
  if (caseEntry === undefined) {
    return { type: 'key_parse_error', message: `unknown Variant case '${caseName}'` };
  }
  const tagCmp = comparators(STRING_TYPE_VALUE);
  const caseOrder = (k: unknown): number => tagCmp((formKey(k) as variant<string, unknown>).type, caseName);
  const payloadOf = (k: unknown): unknown => (formKey(k) as variant<string, unknown>).value;
  const restFields = fields.slice(1);

  if (restFields.length === 0 && prefix === undefined) {
    const pred = (k: unknown): boolean => caseOrder(k) >= 0;
    const lowerPred = !indexed && caseEntry.type.type === 'Null'
      ? withExact(pred, (k) => caseOrder(k) === 0)
      : pred;
    const upperPred: KeyBound = (k) => caseOrder(k) > 0;
    return {
      bounds: [lowerPred, upperPred],
      answer(located) {
        const count = located[1]!.row - located[0]!.row;
        return { found: count > 0, row: located[0]!.row, count };
      },
    };
  }

  if (caseEntry.type.type === 'Struct') {
    const innerMeta = caseEntry.type.value as { name: string; type: EastTypeValue }[];
    if (restFields.length > innerMeta.length) {
      return { type: 'bad_request', message: `Variant case '${caseName}' has ${innerMeta.length} fields, got ${restFields.length}` };
    }
    const innerValues: unknown[] = [];
    for (let j = 0; j < restFields.length; j++) {
      const parsed = memo.parse(`variant:${caseName}:field ${j}`, innerMeta[j]!.type, restFields[j]!);
      if (!parsed.success) {
        return { type: 'key_parse_error', message: `field '${caseName}.${innerMeta[j]!.name}': ${parsed.error}` };
      }
      innerValues.push(parsed.value);
    }
    let innerOpt = false;
    let innerPrefixValue: unknown = prefix;
    if (prefix !== undefined) {
      const prefixIdx = innerValues.length;
      const prefixField = prefixIdx < innerMeta.length ? innerMeta[prefixIdx] : undefined;
      if (prefixField === undefined) {
        return { type: 'bad_request', message: `All ${innerMeta.length} fields of Variant case '${caseName}' are exact — nothing left for a prefix` };
      }
      innerOpt = isOptionStringType(prefixField.type);
      if (prefixField.type.type !== 'String' && !innerOpt) {
        return {
          type: 'bad_request',
          message: `prefix continues key field '${caseName}.${prefixField.name}', which is ${prefixField.type.type}, not String or Option<String>`,
        };
      }
      if (innerOpt) innerPrefixValue = some(prefix);
    }
    const fieldCmps = innerMeta.map((f) => comparators(f.type));
    const lead = (k: unknown): number => {
      const tc = caseOrder(k);
      if (tc !== 0) return tc;
      const struct = payloadOf(k) as Record<string, unknown>;
      for (let j = 0; j < innerValues.length; j++) {
        const c = fieldCmps[j]!(struct[innerMeta[j]!.name], innerValues[j]);
        if (c !== 0) return c;
      }
      return 0;
    };
    let lowerPred: KeyBound;
    let upperPred: KeyBound;
    if (prefix === undefined) {
      const pred = (k: unknown): boolean => lead(k) >= 0;
      lowerPred = !indexed && innerValues.length === innerMeta.length ? withExact(pred, (k) => lead(k) === 0) : pred;
      upperPred = (k) => lead(k) > 0;
    } else {
      const prefixIdx = innerValues.length;
      const prefixName = innerMeta[prefixIdx]!.name;
      const prefixCmp = fieldCmps[prefixIdx]!;
      const matches = (value: unknown): boolean => {
        if (!innerOpt) return (value as string).startsWith(prefix);
        return isVariant(value) && stringEqual(value.type, 'some') && (value.value as string).startsWith(prefix);
      };
      const pred = (k: unknown): boolean => {
        const c = lead(k);
        return c !== 0 ? c > 0 : prefixCmp((payloadOf(k) as Record<string, unknown>)[prefixName], innerPrefixValue) >= 0;
      };
      lowerPred = !indexed && prefixIdx === innerMeta.length - 1
        ? withExact(pred, (k) => lead(k) === 0 && prefixCmp((payloadOf(k) as Record<string, unknown>)[prefixName], innerPrefixValue) === 0)
        : pred;
      upperPred = (k) => {
        const c = lead(k);
        if (c !== 0) return c > 0;
        const field = (payloadOf(k) as Record<string, unknown>)[prefixName];
        return prefixCmp(field, innerPrefixValue) > 0 && !matches(field);
      };
    }
    return {
      bounds: [lowerPred, upperPred],
      answer(located) {
        const count = located[1]!.row - located[0]!.row;
        return { found: count > 0, row: located[0]!.row, count };
      },
    };
  }

  if (restFields.length > 0) {
    return {
      type: 'bad_request',
      message: `Leading-field search inside Variant case '${caseName}' addresses Struct payloads; '${caseName}' holds ${caseEntry.type.type}`,
    };
  }
  const innerOpt = isOptionStringType(caseEntry.type);
  if (caseEntry.type.type !== 'String' && !innerOpt) {
    return {
      type: 'bad_request',
      message: `prefix continues Variant case '${caseName}', which is ${caseEntry.type.type}, not String or Option<String>`,
    };
  }
  const innerCmp = comparators(caseEntry.type);
  const innerPrefixValue: unknown = innerOpt ? some(prefix!) : prefix!;
  const matches = (value: unknown): boolean => {
    if (!innerOpt) return (value as string).startsWith(prefix!);
    return isVariant(value) && stringEqual(value.type, 'some') && (value.value as string).startsWith(prefix!);
  };
  const pred = (k: unknown): boolean => {
    const c = caseOrder(k);
    return c !== 0 ? c > 0 : innerCmp(payloadOf(k), innerPrefixValue) >= 0;
  };
  const lowerPred = !indexed
    ? withExact(pred, (k) => caseOrder(k) === 0 && innerCmp(payloadOf(k), innerPrefixValue) === 0)
    : pred;
  const upperPred: KeyBound = (k) => {
    const c = caseOrder(k);
    if (c !== 0) return c > 0;
    const val = payloadOf(k);
    return innerCmp(val, innerPrefixValue) > 0 && !matches(val);
  };
  return {
    bounds: [lowerPred, upperPred],
    answer(located) {
      const count = located[1]!.row - located[0]!.row;
      return { found: count > 0, row: located[0]!.row, count };
    },
  };
}

export function compileKeySearch(
  query: KeySearchQuery, target: KeySearchTarget, memo: KeySearchMemo = keySearchMemo(),
): KeySearch | KeySearchRefusal {
  const { keyType: keyTypeValue, indexed, keysNoun } = target;
  // Through an index, the key, prefix and fields forms address the index key
  // `ik` — the key a client holds, as the record's signature names it — not
  // the collection's `{ik, k}`, which pairs it with each row's own key. The
  // collection sorts by `ik` first, so a predicate over it is monotone over
  // the collection's order. The range form bounds the collection's
  // flattened key, which begins inside `ik`.
  const formKeyType: EastTypeValue = indexed
    ? (keyTypeValue.value as { name: string; type: EastTypeValue }[]).find((f) => f.name === 'ik')!.type
    : keyTypeValue;
  const formKey = indexed ? (k: unknown): unknown => (k as { ik: unknown }).ik : (k: unknown): unknown => k;

  const fields = query.fields !== undefined && query.fields.length > 0 ? query.fields : undefined;
  const ranged = (query.from !== undefined && query.from.length > 0) || (query.to !== undefined && query.to.length > 0);
  const forms = [query.key !== undefined, query.prefix !== undefined || fields !== undefined, ranged];
  if (forms.filter(Boolean).length !== 1) {
    return { type: 'bad_request', message: 'Pass a key literal, or a prefix and/or leading fields, or a from/to range — exactly one form' };
  }

  // The range form's bounds are leading parts of the key — its first leaves,
  // in the order the collection is sorted in — so each bounds one contiguous
  // row range. The rule is East's own (`keyLeaves`, `keyAtOrPast`, #1616): the
  // one an East function's `range` reads by.
  const leaves = keyLeaves(keyTypeValue);
  const parseBound = (label: string, literals: string[] | undefined): { values: unknown[] } | KeySearchRefusal => {
    if (literals === undefined || literals.length === 0) return { values: [] };
    if (literals.length > leaves.length) {
      return {
        type: 'bad_request',
        message: `${label} names ${literals.length} key fields, but the key flattens to ${leaves.length}: `
          + leaves.map((leaf) => leaf.path.join('.') || '(the key)').join(', '),
      };
    }
    const values: unknown[] = [];
    for (let i = 0; i < literals.length; i++) {
      const parsed = memo.parse(`leaf ${i}`, leaves[i]!.type, literals[i]!);
      if (!parsed.success) {
        return { type: 'key_parse_error', message: `${label} field '${leaves[i]!.path.join('.') || '(the key)'}': ${parsed.error}` };
      }
      values.push(parsed.value);
    }
    return { values };
  };
  const lowerBound = parseBound('from', query.from);
  if ('type' in lowerBound) return lowerBound;
  const upperBound = parseBound('to', query.to);
  if ('type' in upperBound) return upperBound;
  const structMeta = formKeyType.type === 'Struct'
    ? formKeyType.value as { name: string; type: EastTypeValue }[]
    : null;
  if (fields !== undefined && formKeyType.type === 'Variant') {
    return compileVariantFieldsSearch(formKeyType, formKey, indexed, fields, query.prefix, memo);
  }
  if (fields !== undefined) {
    if (structMeta === null) {
      return { type: 'bad_request', message: `Leading-field search addresses Struct keys; ${keysNoun} are ${formKeyType.type}` };
    }
    if (fields.length > structMeta.length) {
      return { type: 'bad_request', message: `Key has ${structMeta.length} fields, got ${fields.length}` };
    }
  }
  const fieldValues: unknown[] = [];
  if (fields !== undefined && structMeta !== null) {
    for (let j = 0; j < fields.length; j++) {
      const parsed = memo.parse(`field ${j}`, structMeta[j]!.type, fields[j]!);
      if (!parsed.success) {
        return { type: 'key_parse_error', message: `field '${structMeta[j]!.name}': ${parsed.error}` };
      }
      fieldValues.push(parsed.value);
    }
  }
  let optionalPrefix = false;
  let prefixValue: unknown = query.prefix;
  if (query.prefix !== undefined) {
    const prefixIdx = fieldValues.length;
    const prefixFieldType = structMeta !== null
      ? (prefixIdx < structMeta.length ? structMeta[prefixIdx]!.type : undefined)
      : formKeyType;
    if (prefixFieldType === undefined) {
      return { type: 'bad_request', message: `All ${structMeta!.length} key fields are exact — nothing left for a prefix` };
    }
    if (prefixFieldType.type === 'Variant') {
      optionalPrefix = isOptionStringType(prefixFieldType);
      if (!optionalPrefix && fields === undefined && structMeta === null) {
        const stringCases = (prefixFieldType.value as { name: string; type: EastTypeValue }[]).filter(c => c.type.type === 'String');
        if (stringCases.length === 1) {
          return compileVariantFieldsSearch(formKeyType, formKey, indexed, [printString(stringCases[0]!.name)], query.prefix, memo);
        }
      }
    }
    if (prefixFieldType.type !== 'String' && !optionalPrefix) {
      return {
        type: 'bad_request',
        message: structMeta !== null
          ? `prefix continues key field '${structMeta[prefixIdx]!.name}', which is ${prefixFieldType.type}, not String or Option<String>`
          : `prefix search needs String or Option<String> keys; ${keysNoun} are ${formKeyType.type}`,
      };
    }
    if (optionalPrefix) prefixValue = some(query.prefix);
  }
  const matchesPrefix = (value: unknown): boolean => {
    if (!optionalPrefix) return (value as string).startsWith(query.prefix!);
    const option = value as option<string>;
    return option.type === 'some' && option.value.startsWith(query.prefix!);
  };
  let keyValue: unknown;
  if (query.key !== undefined) {
    const parsed = memo.parse('key', formKeyType, query.key);
    if (!parsed.success) {
      return { type: 'key_parse_error', message: parsed.error };
    }
    keyValue = parsed.value;
  }
  const cmp = comparators(formKeyType);

  if (ranged) {
    // Two bisects, one contiguous range: `[from, to)` on the flattened
    // prefix. An absent bound is the collection's own end.
    const hasLower = query.from !== undefined && query.from.length > 0;
    const hasUpper = query.to !== undefined && query.to.length > 0;
    const fullExact = (values: unknown[]): ((fence: unknown) => boolean) | undefined => {
      if (values.length !== leaves.length) return undefined;
      const leafCmps = leaves.map((leaf) => comparators(leaf.type));
      return (fence: unknown): boolean => {
        for (let i = 0; i < leaves.length; i++) {
          let cur: unknown = fence;
          for (const seg of leaves[i]!.path) cur = (cur as Record<string, unknown>)[seg];
          if (leafCmps[i]!(cur, values[i]) !== 0) return false;
        }
        return true;
      };
    };
    const makeBound = (values: unknown[]): KeyBound => {
      const pred = keyAtOrPast(leaves, values);
      const exact = fullExact(values);
      return exact === undefined ? pred : withExact(pred, exact);
    };
    const bounds: KeyBound[] = [
      ...(hasLower ? [makeBound(lowerBound.values)] : []),
      ...(hasUpper ? [makeBound(upperBound.values)] : []),
    ];
    return {
      bounds,
      answer(located, elementCount) {
        const lower = hasLower ? located[0]!.row : 0;
        const upper = hasUpper ? located[hasLower ? 1 : 0]!.row : elementCount;
        const count = Math.max(0, upper - lower);
        return { found: count > 0, row: lower, count };
      },
    };
  }
  if (query.key !== undefined) {
    if (indexed) {
      // An index holds an entry per row under a key, so a key is a run.
      return {
        bounds: [(k) => cmp(formKey(k), keyValue) >= 0, (k) => cmp(formKey(k), keyValue) > 0],
        answer(located) {
          const count = located[1]!.row - located[0]!.row;
          return { found: count > 0, row: located[0]!.row, count };
        },
      };
    }
    return {
      bounds: [withExact((k) => cmp(formKey(k), keyValue) >= 0, (k) => cmp(k, keyValue) === 0)],
      answer(located) {
        const at = located[0]!;
        const found = at.hasKey && cmp(at.key, keyValue) === 0;
        return { found, row: at.row, count: found ? 1 : 0 };
      },
    };
  }
  // Range query — a String prefix, or a struct key's exact leading fields
  // with an optional prefix on the next field. Both predicates depend only on
  // the leading field tuple, and struct keys compare field-by-field in
  // declaration order, so they are monotone over the canonical key order;
  // prefix-extending strings form one contiguous interval in East
  // (code-point) order.
  let lowerPred: KeyBound;
  let upperPred: KeyBound;
  const prefix = query.prefix;
  if (structMeta !== null) {
    const fieldCmps = structMeta.map((f) => comparators(f.type));
    const lead = (k: unknown): number => {
      const key = formKey(k) as Record<string, unknown>;
      for (let j = 0; j < fieldValues.length; j++) {
        const c = fieldCmps[j]!(key[structMeta[j]!.name], fieldValues[j]);
        if (c !== 0) return c;
      }
      return 0;
    };
    if (prefix === undefined) {
      const pred = (k: unknown) => lead(k) >= 0;
      lowerPred = !indexed && fieldValues.length === structMeta.length ? withExact(pred, (k) => lead(k) === 0) : pred;
      upperPred = (k) => lead(k) > 0;
    } else {
      const prefixIdx = fieldValues.length;
      const prefixName = structMeta[prefixIdx]!.name;
      const prefixCmp = fieldCmps[prefixIdx]!;
      const pred = (k: unknown) => {
        const c = lead(k);
        return c !== 0 ? c > 0 : prefixCmp((formKey(k) as Record<string, unknown>)[prefixName], prefixValue) >= 0;
      };
      lowerPred = !indexed && prefixIdx === structMeta.length - 1
        ? withExact(pred, (k) => lead(k) === 0 && prefixCmp((k as Record<string, unknown>)[prefixName], prefixValue) === 0)
        : pred;
      upperPred = (k) => {
        const c = lead(k);
        if (c !== 0) return c > 0;
        const field = (formKey(k) as Record<string, unknown>)[prefixName];
        return prefixCmp(field, prefixValue) > 0 && !matchesPrefix(field);
      };
    }
  } else {
    // Scalar String / Option<String> keys: none sorts before every
    // some(String), so the same pair of monotone predicates bounds only
    // present strings, including for an empty prefix.
    const pred = (k: unknown) => cmp(formKey(k), prefixValue) >= 0;
    lowerPred = !indexed ? withExact(pred, (k) => cmp(k, prefixValue) === 0) : pred;
    upperPred = (k) => cmp(formKey(k), prefixValue) > 0 && !matchesPrefix(formKey(k));
  }
  return {
    bounds: [lowerPred, upperPred],
    answer(located) {
      const count = located[1]!.row - located[0]!.row;
      return { found: count > 0, row: located[0]!.row, count };
    },
  };
}

/**
 * Where a monotone predicate's boundary is over one collection, as far as its
 * fences tell, which reads nothing.
 *
 * @param segments - The opened collection, a Set or a Dict
 * @param pred - The predicate
 * @returns The boundary, or the segment it lies in, to be read: the greatest
 *   whose fence the predicate does not hold at
 */
function placedByFences(segments: DatasetSegments, pred: KeyBound): Located | number {
  const { segmentCount, cumulative } = segments;
  if (segmentCount === 0) return { row: 0, key: undefined, hasKey: false };
  const firstFence = readFence(segments, 0);
  if (pred(firstFence)) return { row: 0, key: firstFence, hasKey: true };
  const segment = firstWhere(segmentCount - 1, (i) => pred(readFence(segments, i + 1)));
  // When `exact(fence(segment + 1))` holds, every key in `segment` is strictly
  // before the boundary: it is the next segment's first row, with no segment
  // read.
  if (segment + 1 < segmentCount && pred.exact !== undefined) {
    const nextFence = readFence(segments, segment + 1);
    if (pred.exact(nextFence)) return { row: cumulative[segment]!, key: nextFence, hasKey: true };
  }
  return segment;
}

/**
 * Where each of many monotone predicates first holds over a stored Set's or
 * Dict's keys, in canonical order — each segment the predicates land in read
 * once, several at a time, and searched in by bisection. The keys may lie in
 * one collection or, as a composite record's index holds them, across several
 * whose keys are apart: a predicate's row is then the sum of its rows in each,
 * and the key there the least of theirs.
 *
 * @remarks
 * A predicate's segment is found by a bisect of the manifest's fences, which
 * reads nothing: the greatest segment whose fence it does not hold at. Every
 * segment so found is read once for all the predicates landing in it, through
 * the kept segments, and each predicate's row is a binary search of that
 * segment's keys, each decoded as the search compares it — no value is built.
 * When the boundary is the first row of a later segment,
 * that segment's fence is the key there, and nothing more is read. A long batch
 * gives the event loop its turns as it goes ({@link Pace}).
 *
 * Given a deadline (#1836), no segment read starts past it: a predicate whose
 * segment it left unread refuses the locations whole, as a search answers
 * every bound or none. The bisects of the fences, which read nothing, and the
 * searches of the segments in hand — those read, and those the backend already
 * kept — go on whatever the time: refusing what is in hand would only make the
 * batch ask again for it.
 *
 * @param storage - The backend the collections are read through
 * @param repo - The repository they are in
 * @param sources - The opened collections, Sets or Dicts of one type: one, or
 *   several no two of which hold one key
 * @param preds - The predicates, each false, then true, over the keys in order
 * @param deadline - When the searches stop, on `Date.now()`'s clock, if any
 * @returns Each predicate's location, in order
 * @throws {DeadlinePassedError} When the deadline left a segment a predicate
 *   lands in unread, saying how many predicates are not located
 */
export async function locateAll(
  storage: StorageBackend, repo: string, sources: readonly DatasetSegments[], preds: readonly KeyBound[], deadline?: number,
): Promise<Located[]> {
  if (preds.length === 0 || sources.length === 0) return preds.map(() => ({ row: 0, key: undefined, hasKey: false }));
  const pace = new Pace();
  // Where each predicate falls in each source: by the fences, or else in a
  // segment, which is read once for every predicate landing in it, and let go
  const placed: Located[][] = preds.map(() => new Array<Located>(sources.length));
  const needed: (SegmentRef & { readonly source: number; readonly landing: number[] })[] = [];
  const reads = sources.map(() => new Map<number, number[]>());
  for (const [p, pred] of preds.entries()) {
    for (const [source, segments] of sources.entries()) {
      const place = placedByFences(segments, pred);
      if (typeof place !== 'number') {
        placed[p]![source] = place;
        continue;
      }
      const landing = reads[source]!.get(place);
      if (landing !== undefined) {
        landing.push(p);
        continue;
      }
      const first = [p];
      reads[source]!.set(place, first);
      needed.push({ segments, index: place, source, landing: first });
    }
    if (pace.due()) await pace.turn();
  }
  // The predicates landing in a segment the deadline left unread.
  const unread = new Set<number>();
  await eachSegment(storage, repo, needed, deadline, async (segment, at) => {
    const { segments, index, source, landing } = needed[at]!;
    for (const p of landing) {
      if (segment === undefined) {
        unread.add(p);
        continue;
      }
      placed[p]![source] = boundaryIn(segments, index, segment, preds[p]!);
      if (pace.due()) await pace.turn();
    }
  });
  if (unread.size > 0) {
    throw new DeadlinePassedError(`the deadline passed with ${unread.size} of the batch's ${preds.length} search bounds not yet found`);
  }
  const cmp = comparators(segmentKeyTypeOf(sources[0]!.typeValue)!);
  const out: Located[] = [];
  for (const places of placed) {
    const total: Located = { row: 0, key: undefined, hasKey: false };
    for (const { row, key, hasKey } of places) {
      total.row += row;
      if (hasKey && (!total.hasKey || cmp(key, total.key) < 0)) {
        total.key = key;
        total.hasKey = true;
      }
    }
    out.push(total);
    if (pace.due()) await pace.turn();
  }
  return out;
}

/** Where a monotone predicate's boundary is in a collection, given the segment
 *  its fences place it in ({@link placedByFences}), read. */
function boundaryIn(segments: DatasetSegments, index: number, segment: DecodedSegment, pred: KeyBound): Located {
  const at = firstWhere(segment.count, (row) => pred(segment.key(row)));
  const base = rowsBefore(segments.cumulative, index);
  if (at < segment.count) return { row: base + at, key: segment.key(at), hasKey: true };
  if (index + 1 < segments.segmentCount) return { row: base + at, key: readFence(segments, index + 1), hasKey: true };
  return { row: segments.elementCount, key: undefined, hasKey: false };
}
