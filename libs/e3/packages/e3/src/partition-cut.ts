/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a partitioned Set or Dict is cut by, checked where it is declared: a
 * stream task's inputs (`e3.partition`), and a composite record's
 * `source.load`, whose delivery and source are cut together.
 *
 * @packageDocumentation
 */

import type { EastType } from '@elaraai/east';

/**
 * The types a Set or a Dict is cut by: those of the fields `by` names, or the
 * key's own where it names none.
 *
 * Rows sort by a key's fields in order, so only leading ones keep the rows
 * they group together.
 *
 * @param where - The collection, as a refusal names it
 * @param key - Its key's type
 * @param by - The fields, as `e3.partition` names them
 * @returns The types, in the fields' order
 * @throws {Error} When `by` names something other than leading fields of the key
 */
export function cutTypes(where: string, key: EastType, by: readonly string[]): EastType[] {
  if (by.length === 0) return [key];
  if (key.type !== 'Struct') {
    throw new Error(`${where} has a ${key.type} key, which has no fields for \`by\` to name`);
  }
  const fields = (key as EastType & { fields: Record<string, EastType> }).fields;
  const order = Object.keys(fields);
  return by.map((entry, i) => {
    const [head, ...path] = entry.split('.');
    if (order[i] !== head || (path.length > 0 && i !== by.length - 1)) {
      throw new Error(
        `${where}: \`by\` (${by.join(', ')}) must name leading key fields in order — the key's fields are ` +
        `(${order.join(', ')}), and only the last entry may read into one, as 'at.day' does`
      );
    }
    let level = fields[head!]!;
    for (const step of path) {
      const levelFields = level.type === 'Struct' ? Object.keys((level as EastType & { fields: Record<string, EastType> }).fields) : [];
      if (levelFields[0] !== step) {
        throw new Error(
          `${where}: \`by\` path '${entry}' reads '${step}', which is not the first field of ` +
          `${level.type === 'Struct' ? `(${levelFields.join(', ')})` : `a ${level.type}`} — rows sort by a struct's first field, so only it groups them`
        );
      }
      level = (level as EastType & { fields: Record<string, EastType> }).fields[step]!;
    }
    return level;
  });
}
