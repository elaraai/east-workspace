/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Reading the objects a package is made of, whichever release exported it.
 *
 * A package's objects are stored as the SDK that exported it wrote them, and
 * are never rewritten: a hash names each. Their types grow as e3 does, by one
 * rule. A struct gains only a field that can be empty — an Option, an Array, a
 * Set or a Dict — where empty means what an object without the field did, and a
 * variant gains cases. So an object an earlier release wrote is read as one of
 * today's, with what it lacks empty, and nothing keeps the earlier type: an
 * object's bytes say their own.
 *
 * Any other change is a type an earlier object does not read as, and its
 * package is exported again (`docs/conventions/WIRE_MIGRATION.md`).
 *
 * @packageDocumentation
 */

import {
  decodeBeast2, decodeBeast2For, defaultValue, diffTypeValues, isOptionValue, isValueOf, readBeast2Type, toEastTypeValue, variant,
  type EastType, type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';

/** Whether a type has an empty value, which says there is nothing there. */
function canBeEmpty(type: EastTypeValue): boolean {
  return type.type === 'Array' || type.type === 'Set' || type.type === 'Dict' || isOptionValue(type);
}

/**
 * Whether an object of one type reads as another: they are the same, but that
 * its structs may lack fields that can be empty, and its variants cases.
 *
 * @remarks
 * No stored type has a struct in a Set or in a Dict's key, and a field one
 * there lacked would not be filled: {@link readStored} refuses such an object.
 *
 * @param stored - The type the object's bytes name
 * @param now - The type it is to be read as
 * @returns Whether {@link readStored} reads it
 */
export function readsAsStored(stored: EastTypeValue, now: EastTypeValue): boolean {
  return diffTypeValues(stored, now, { maxDiffs: Infinity })
    .every((diff) => diff.kind === 'missing-case' || (diff.kind === 'missing-field' && canBeEmpty(diff.expected)));
}

/** A value of an earlier form of a type, as one of the type: each field it
 *  lacks is empty, and the fields are in the type's order. */
function filled(value: unknown, now: EastTypeValue): unknown {
  switch (now.type) {
    case 'Struct': {
      const held = value as Record<string, unknown>;
      return Object.fromEntries(now.value.map(({ name, type }) => [name, name in held ? filled(held[name], type) : defaultValue(type)]));
    }
    case 'Variant': {
      const held = value as variant<string, unknown>;
      const payload = now.value.find(({ name }) => name === held.type);
      return payload === undefined ? value : variant(held.type, filled(held.value, payload.type));
    }
    case 'Array':
      return (value as unknown[]).map((element) => filled(element, now.value));
    case 'Dict': {
      // In the Dict decoded, which holds its keys in East's order
      const dict = value as Map<unknown, unknown>;
      for (const [key, held] of [...dict]) dict.set(key, filled(held, now.value.value));
      return dict;
    }
    default:
      return value;
  }
}

/**
 * A reader of a stored type, which reads what an earlier release wrote too.
 *
 * @remarks
 * An object of today's type is decoded as `decodeBeast2For` decodes it. Of any
 * other, the type its bytes name is asked first ({@link readsAsStored}), before
 * anything of its value is read; then it is decoded as that type, given what it
 * lacks, and checked to be a value of today's.
 *
 * @param type - The type, as this release writes it
 * @returns The reader
 *
 * @example
 * ```ts
 * const readRecord = readStored(RecordObjectType);
 * readRecord(bytes).sources.size; // 0 for one an SDK exported before records had sources
 * ```
 */
export function readStored<T extends EastType>(type: T): (data: Uint8Array) => ValueTypeOf<T> {
  const now = toEastTypeValue(type);
  const decode = decodeBeast2For(type) as (data: Uint8Array) => ValueTypeOf<T>;
  return (data) => {
    try {
      return decode(data);
    } catch (refusal) {
      let stored: EastTypeValue;
      try {
        stored = readBeast2Type(data);
      } catch {
        throw refusal;
      }
      if (!readsAsStored(stored, now)) throw refusal;
      const value = filled(decodeBeast2(data).value, now);
      if (!isValueOf(value, type)) throw refusal;
      return value as ValueTypeOf<T>;
    }
  };
}
