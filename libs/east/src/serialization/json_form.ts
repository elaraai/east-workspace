/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which types have a JSON form: what the readers and `Json.*` ask of a type
 * before a document is opened, so a type that can never be read is refused
 * where it is written.
 */

import { toEastTypeValue, type EastTypeValue } from "../type_of_type.js";
import { printType, type EastType } from "../types.js";

/**
 * Finds the first type within a type, itself included, that a test picks out.
 *
 * @param type - The type to walk, each node before what it holds
 * @param picks - The test
 * @returns The first node picked, or `undefined` when none is
 */
export function findWithinType(type: EastTypeValue, picks: (node: EastTypeValue) => boolean): EastTypeValue | undefined {
  if (picks(type)) return type;
  switch (type.type) {
    case "Array":
    case "Set":
    case "Vector":
    case "Matrix":
    case "Ref":
      return findWithinType(type.value, picks);
    case "Dict":
      return findWithinType(type.value.key, picks) ?? findWithinType(type.value.value, picks);
    case "Struct":
    case "Variant":
      for (const member of type.value) {
        const found = findWithinType(member.type, picks);
        if (found !== undefined) return found;
      }
      return undefined;
    case "Recursive":
      // A reference back is to a wrapper this walk is already inside
      return type.value.type === "wrapper" ? findWithinType(type.value.value.inner, picks) : undefined;
    default:
      return undefined;
  }
}

/** Whether a type is a function, which JSON has no form for. */
function isFunctionType(type: EastTypeValue): boolean {
  return type.type === "Function" || type.type === "AsyncFunction";
}

/**
 * Refuses a type no JSON document can be read as.
 *
 * @param type - The type a caller asks to read
 * @param caller - The function asked, as the message names it
 * @throws {Error} When `type` is `Never`, or holds a function anywhere
 *
 * @remarks
 * A `Never` inside a type is not refused: a Variant with a case that has no
 * values reads as its other cases, and a document that holds the empty one is
 * refused by the reader where it stands.
 */
export function assertJsonReadable(type: EastType, caller: string): void {
  const value = toEastTypeValue(type);
  if (value.type === "Never" || findWithinType(value, isFunctionType) !== undefined) {
    throw new Error(`${caller} cannot read ${printType(type)} — it has no JSON form`);
  }
}

/**
 * Refuses a type no JSON Schema describes.
 *
 * @param type - The type a caller asks to describe
 * @param caller - The function asked, as the message names it
 * @throws {Error} When `type` is or holds `Never` or a function
 */
export function assertJsonDescribable(type: EastType, caller: string): void {
  const found = findWithinType(toEastTypeValue(type), node => node.type === "Never" || isFunctionType(node));
  if (found !== undefined) {
    throw new Error(`${caller} cannot describe ${printType(type)} — ${found.type} has no JSON form`);
  }
}
