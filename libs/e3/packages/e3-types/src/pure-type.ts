/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Cycle-safe pure-data and collection-key validators for East types.
 *
 * Shared across the SDK (`@elaraai/e3`), storage/verification (`@elaraai/e3-core`),
 * and differential oracle tests so every boundary enforces identical rules on
 * stored record row types, index projections, and collection keys.
 */

import {
  isVariant,
  toEastTypeValue,
  type EastType,
  type EastTypeValue,
} from '@elaraai/east';

function walkPureDataType(root: EastTypeValue, initialRequireImmutable: boolean): string | null {
  // Map active recursive wrapper id -> { inner, checkedImmutable } so that if a
  // wrapper entered with requireImmutable=false is later referenced from inside
  // a Dict/Set key (requireImmutable=true), its body is re-checked for immutability.
  const activeScope = new Map<bigint, { readonly inner: EastTypeValue; checkedImmutable: boolean }>();
  const validNumericElem = (el: EastTypeValue): boolean =>
    el.type === 'Float' || el.type === 'Integer' || el.type === 'Boolean';

  const walk = (node: EastTypeValue, path: string, requireImmutable: boolean): string | null => {
    switch (node.type) {
      case 'Function':
      case 'AsyncFunction':
      case 'Ref':
      case 'Never':
        return `${path}: '${node.type}' is not allowed in pure stored record/index data`;
      case 'Null':
      case 'Boolean':
      case 'Integer':
      case 'Float':
      case 'String':
      case 'DateTime':
      case 'Blob':
        return null;
      case 'Vector':
      case 'Matrix':
        if (!validNumericElem(node.value)) {
          return `${path}: '${node.type}' element type '${node.value.type}' must be Float, Integer, or Boolean`;
        }
        return null;
      case 'Array':
        if (requireImmutable) return `${path}: mutable 'Array' is not allowed in a collection key`;
        return walk(node.value, `${path}[]`, false);
      case 'Set':
        if (requireImmutable) return `${path}: mutable 'Set' is not allowed in a collection key`;
        return walk(node.value, `${path}<set>`, true);
      case 'Dict': {
        if (requireImmutable) return `${path}: mutable 'Dict' is not allowed in a collection key`;
        const keyErr = walk(node.value.key, `${path}<key>`, true);
        if (keyErr !== null) return keyErr;
        return walk(node.value.value, `${path}<val>`, false);
      }
      case 'Struct': {
        for (const field of node.value) {
          const err = walk(field.type, `${path}.${field.name}`, requireImmutable);
          if (err !== null) return err;
        }
        return null;
      }
      case 'Variant': {
        if (node.value.length === 0) {
          return `${path}: empty VariantType({}) is uninhabited and not allowed in pure stored data`;
        }
        for (const c of node.value) {
          const err = walk(c.type, `${path}|${c.name}`, requireImmutable);
          if (err !== null) return err;
        }
        return null;
      }
      case 'Recursive': {
        if (node.value.type === 'wrapper') {
          const id = node.value.value.id;
          const existing = activeScope.get(id);
          if (existing !== undefined) {
            if (requireImmutable && !existing.checkedImmutable) {
              existing.checkedImmutable = true;
              return walk(existing.inner, `${path}(rec)`, true);
            }
            return null;
          }
          const entry = { inner: node.value.value.inner, checkedImmutable: requireImmutable };
          activeScope.set(id, entry);
          try {
            return walk(entry.inner, `${path}(rec)`, requireImmutable);
          } finally {
            activeScope.delete(id);
          }
        }
        const target = activeScope.get(node.value.value);
        if (target === undefined) {
          return `${path}: unresolved Recursive ref id=${node.value.value}`;
        }
        if (requireImmutable && !target.checkedImmutable) {
          target.checkedImmutable = true;
          return walk(target.inner, `${path}(rec#${node.value.value})`, true);
        }
        return null;
      }
      default:
        return `${path}: unsupported type kind '${String((node as { type: unknown }).type)}'`;
    }
  };

  return walk(root, 'root', initialRequireImmutable);
}

/**
 * Cycle-safe check that an East type contains only pure serializable, inhabited
 * stored data:
 * - rejects `Function`, `AsyncFunction`, `Ref`, `Never`, and uninhabited empty
 *   `VariantType({})` anywhere in the type graph (strictly stricter than
 *   `@elaraai/east`'s `isDataType`, which permits `Ref` and `Never`),
 * - tracks active `Recursive` wrapper scopes accurately (preventing cross-sibling
 *   ID collisions, rejecting unresolved `Recursive` `ref` nodes, and re-checking
 *   wrappers referenced inside `Dict`/`Set` keys for immutability),
 * - validates `Vector`/`Matrix` element kinds and `Dict`/`Set` key immutability.
 *
 * Guaranteeing pure stored data ensures an empty BEAST2 v5 `sourceMap` and
 * byte-identical canonical `header` hashes across TS, C, and Python writers.
 *
 * @param type - East type or EastTypeValue to validate
 * @returns `null` when pure data, or a descriptive refusal naming the offending path
 */
export function checkPureDataType(type: EastType | EastTypeValue): string | null {
  const root = isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
  return walkPureDataType(root, false);
}

/**
 * Checks whether an East type contains `NeverType` anywhere in its graph
 * (cycle-safe over `RecursiveType`).
 *
 * @param type - East type or EastTypeValue to inspect
 * @returns `true` iff any reachable node is `NeverType`
 */
export function containsNever(type: EastType | EastTypeValue): boolean {
  const root = isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
  const activeScope = new Set<bigint>();
  const walk = (node: EastTypeValue): boolean => {
    switch (node.type) {
      case 'Never':
        return true;
      case 'Array':
      case 'Set':
        return walk(node.value);
      case 'Dict':
        return walk(node.value.key) || walk(node.value.value);
      case 'Struct':
        return node.value.some((f) => walk(f.type));
      case 'Variant':
        return node.value.some((c) => walk(c.type));
      case 'Function':
      case 'AsyncFunction':
        return node.value.inputs.some((p) => walk(p)) || walk(node.value.output);
      case 'Ref':
        return walk(node.value);
      case 'Recursive':
        if (node.value.type === 'wrapper') {
          const id = node.value.value.id;
          if (activeScope.has(id)) return false;
          activeScope.add(id);
          try {
            return walk(node.value.value.inner);
          } finally {
            activeScope.delete(id);
          }
        }
        return false;
      default:
        return false;
    }
  };
  return walk(root);
}

/**
 * Checks whether an East type is valid as a `Dict`/`Set` collection key:
 * cycle-safe across nested `Recursive` types, rejecting mutable `Array`, `Set`,
 * `Dict`, plus `Ref`, `Function`, `AsyncFunction`, `Never`, and empty `Variant`.
 *
 * @param type - Candidate key type
 * @returns `true` iff valid as an East collection key
 */
export function isValidCollectionKeyType(type: EastType | EastTypeValue): boolean {
  const root = isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
  return walkPureDataType(root, true) === null;
}
