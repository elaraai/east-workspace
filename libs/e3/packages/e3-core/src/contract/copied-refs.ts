/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/** What a workspace's refs are to a copy of it, or to one that is made from its bundle. */

import assert from 'node:assert/strict';
import { DictType, StringType, equalFor, variant } from '@elaraai/east';
import { DatasetRefType, type DatasetRef } from '@elaraai/e3-types';
import { pagesOf, withPages } from '../record-pages.js';

const sameRefs = equalFor(DictType(StringType, DatasetRefType));

const isRecord = (path: string): boolean => path.startsWith('records/');

/** The refs, a record's as one that remembers no pages. */
function withoutPages(refs: ReadonlyMap<string, DatasetRef>): Map<string, DatasetRef> {
  return new Map([...refs].map(([path, ref]) => {
    if (!isRecord(path) || ref.type !== 'value') return [path, ref];
    return [path, variant('value', { ...ref.value, versions: withPages(ref.value.versions, pagesOf(undefined)) })];
  }));
}

/**
 * Holds a copy to what it was made from: it has the same refs, each with the same value and versions, and each of its
 * records is begun anew, so that no Save a page made for the other workspace's is taken in it (#2176).
 *
 * @param copy - The copy's refs, by their paths
 * @param source - The refs it was made from
 * @param message - What it says where they differ
 */
export function assertRefsCopied(copy: ReadonlyMap<string, DatasetRef>, source: ReadonlyMap<string, DatasetRef>, message = 'every ref is the source\'s'): void {
  assert.ok(sameRefs(withoutPages(copy), withoutPages(source)), message);
  for (const [path, ref] of copy) {
    const from = source.get(path);
    if (!isRecord(path) || ref.type !== 'value' || from?.type !== 'value') continue;
    const { begun, pages } = pagesOf(ref.value.versions);
    assert.notEqual(begun, pagesOf(from.value.versions).begun, `${path} is begun anew, under a name of its own`);
    assert.equal(pages.size, 0, `${path} has taken no page's Save`);
  }
}
