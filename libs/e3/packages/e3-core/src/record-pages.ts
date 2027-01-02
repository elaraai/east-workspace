/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a record remembers of the pages that save to it, and what it says of a Save from that.
 *
 * A page numbers its Saves of a record. The record keeps, for the last {@link PAGES_REMEMBERED} pages that saved, the last
 * number that is settled and which before it are not in. So each number is taken once, and nothing of a page is taken after
 * a later one of its own. Pure: the record's ref is read and written by who calls.
 */
import {
  ArrayType, DictType, IntegerType, SortedMap, StringType, StructType,
  compareFor, equalFor, parseFor, printFor, variant, type ValueTypeOf,
} from '@elaraai/east';
import type { DatasetRef } from '@elaraai/e3-types';
import { uuidv7 } from './uuid.js';

/** One page. */
const PageType = StructType({
  /** Below it, the page has heard all. */
  first: IntegerType,
  /** The last number settled. */
  last: IntegerType,
  /** How many Saves of pages the record had settled then. */
  count: IntegerType,
  /** Of first to last, those that are not in. */
  missing: ArrayType(StructType({ first: IntegerType, last: IntegerType })),
});
type Page = ValueTypeOf<typeof PageType>;

const PagesType = StructType({
  /** This beginning of the record, by a name of its own. */
  begun: StringType,
  /** The count at which the newest page it has dropped last saved. */
  dropped: IntegerType,
  /** The pages, by their names. */
  pages: DictType(StringType, PageType),
});
/** What a record remembers of pages. */
export type Pages = ValueTypeOf<typeof PagesType>;

/** Where a record is: what a page hears with every answer and every status, and sends back with a Save. */
export interface Heard {
  readonly begun: string;
  readonly count: bigint;
}

/** Some of a page's Saves, by their numbers. */
export interface Asked {
  readonly page: string;
  readonly first: bigint;
  readonly last: bigint;
  /** What the page had heard before it first sent them. */
  readonly since: Heard;
}

/** The pages a record remembers. */
export const PAGES_REMEMBERED = 64;

/** The slot of a record's ref that holds them. */
const SLOT = '$pages';
const print = printFor(PagesType);
const parse = parseFor(PagesType);
const byName = compareFor(StringType);
const sameName = equalFor(StringType);

const greater = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/** The slot read or written last: a Save asks for its record's pages several times. */
let latest: { readonly slot: string; readonly pages: Pages } | undefined;

/** What a record's ref remembers of pages. One that was begun before there was a slot has the empty name. */
export function pagesOf(versions: ReadonlyMap<string, string> | undefined): Pages {
  const slot = versions?.get(SLOT);
  if (slot === undefined) return { begun: '', dropped: 0n, pages: new SortedMap<string, Page>([], byName) };
  if (latest !== undefined && Object.is(slot, latest.slot)) return latest.pages;
  const read = parse(slot);
  if (!read.success) throw new Error(`a record's ref holds pages that can not be read: ${read.error}`);
  latest = { slot, pages: read.value };
  return read.value;
}

/** A ref's versions with these pages. */
export function withPages(versions: ReadonlyMap<string, string>, pages: Pages): Map<string, string> {
  const slot = print(pages);
  latest = { slot, pages };
  return new Map(versions).set(SLOT, slot);
}

/**
 * The versions of a record begun here: made, copied, or put back from a backup. No Save that was made for another
 * beginning is taken.
 */
export function begunHere(versions: ReadonlyMap<string, string>): Map<string, string> {
  return withPages(versions, { ...pagesOf(undefined), begun: uuidv7() });
}

/**
 * A dataset's ref as a copy of its workspace holds it, or one put back from a backup: a record's is begun there, any
 * other's is as it was.
 *
 * Whoever writes refs back from a backup passes each through this. A record put back as it stood counts the Saves of pages
 * from there again, so a request on its way from before could be taken a second time.
 */
export function refBegunHere(path: string, ref: DatasetRef): DatasetRef {
  if (!path.startsWith('records/') || ref.type !== 'value') return ref;
  return variant('value', { ...ref.value, versions: begunHere(ref.value.versions) });
}

/** Where the record is: it has settled as many Saves of pages as the page that saved last says. */
export function heardOf({ begun, pages }: Pages): Heard {
  let count = 0n;
  for (const page of pages.values()) count = greater(page.count, count);
  return { begun, count };
}

/**
 * What the record says of a page's Save: it is in, it is not in and never will be, the record does not know, or it is new
 * and may be taken.
 */
export function judged(
  remembered: Pages,
  { page: name, since }: Asked,
  number: bigint,
): 'in' | 'missing' | 'unknown' | 'new' {
  if (!sameName(since.begun, remembered.begun)) return 'unknown';
  const page = remembered.pages.get(name);
  // A page that the record does not have may have been dropped since
  if (page === undefined) return since.count < remembered.dropped ? 'unknown' : 'new';
  if (number > page.last) return 'new';
  // The page has heard of it, so nothing of it is kept
  if (number < page.first) return 'unknown';
  const isMissing = page.missing.some((run) => run.first <= number && number <= run.last);
  return isMissing ? 'missing' : 'in';
}

/**
 * The pages once the Save `last` of a request is settled, whose first number is `first`: it is in, or nothing of the page's
 * up to it that was not in before.
 *
 * A page that has heard of more than the record has settled, since the record's ref was put back, is written down one above
 * what it heard: so what the record says of its Saves from here on stands.
 */
export function settled(remembered: Pages, { page: name, first, last, since }: Asked, isIn: boolean): Pages {
  const before = remembered.pages.get(name);

  // What the page has heard of goes
  const missing = (before?.missing ?? [])
    .filter((run) => run.last >= first)
    .map((run) => ({ first: greater(run.first, first), last: run.last }));

  // Not in either: the numbers that were passed over since the last one settled, and this one where it isn't in
  const from = greater(before?.last ?? first - 1n, first - 1n) + 1n;
  const to = isIn ? last - 1n : last;
  if (from <= to) {
    const end = missing.at(-1);
    if (end !== undefined && end.last === from - 1n) end.last = to;
    else missing.push({ first: from, last: to });
  }

  const pages = new SortedMap([...remembered.pages], byName).set(name, {
    first: greater(before?.first ?? first, first),
    last,
    count: greater(since.count, heardOf(remembered).count) + 1n,
    missing,
  });
  if (pages.size <= PAGES_REMEMBERED) return { ...remembered, pages };

  // One too many: the page that saved longest ago goes
  const [oldest, { count: dropped }] = [...pages].reduce((a, b) => (b[1].count < a[1].count ? b : a));
  pages.delete(oldest);
  return { ...remembered, dropped, pages };
}
