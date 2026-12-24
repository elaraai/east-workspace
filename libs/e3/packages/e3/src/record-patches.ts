/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The patch type of a record's rows, whose type its declaration gives.
 *
 * A write program's row type is the record's, known only as the program is
 * built, and TypeScript cannot compute the patch of a type it does not know:
 * it recurses without end. So a row's patch type is East's own, made from the
 * type's runtime form; the patch functions over it are East's too,
 * `East.patchesFor(type)`.
 *
 * @packageDocumentation
 */
import { NullType, PatchType, StructType, VariantType, printType, toEastTypeValue, type EastType } from '@elaraai/east';
import { sameEastType } from './record-guards.js';
import type { RowType } from './record-keys.js';

/**
 * The patch type of a type known only at run time: East's own, made from the
 * type's runtime form, as a generic factory makes it.
 *
 * @param type - The type
 * @returns `PatchType(type)`
 */
export function patchTypeOf(type: EastType): EastType {
  return PatchType(toEastTypeValue(type));
}

/**
 * The patch type of a struct known only at run time, spelt out as far as its
 * fields, so that a program reads a patch of it a field at a time.
 *
 * @param type - The struct
 * @returns `PatchType(type)`, whose `patch` case holds each field's own patch
 * @throws {Error} When that is not East's own
 */
export function structPatchOf(type: RowType) {
  // In the struct's order, as a list, as East's own patch type lists them (#1574)
  const patches: RowType = StructType(Object.entries(type.fields).map(([field, held]): readonly [string, EastType] => [field, patchTypeOf(held)]));
  const patchType = VariantType({ unchanged: NullType, replace: StructType({ before: type, after: type }), patch: patches });
  const own = patchTypeOf(type);
  if (!sameEastType(patchType, own)) throw new Error(`a patch of ${printType(type)}, read a field at a time, is not East's ${printType(own)}`);
  return patchType;
}
