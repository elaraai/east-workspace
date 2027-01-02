/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A page's line for one record: its Saves go in the order they were made, one request at a time with all that waits, and
 * each once. Where no answer came, the record is asked what became of them. Steps on a value: no clock, no network
 * ({@link recordLine} runs them).
 */
import type { RecordHeard } from './types.js';

/** Saves that were sent: their page, the number of the first, and what the page had heard before. */
export interface Sent<S> {
  readonly page: string;
  readonly first: number;
  readonly since: RecordHeard;
  readonly saves: readonly S[];
  /** The page that stood in this tab before sent them. */
  readonly loaded: boolean;
}

export interface Line<S> {
  readonly page: string;
  /** The number of the next Save that is sent. */
  readonly next: number;
  /** Where the record was as the page heard of it last: null until it has. */
  readonly heard: RecordHeard | null;
  readonly waiting: readonly S[];
  /** What was sent and has its answer to come. */
  readonly out: Sent<S> | null;
  /** What was sent and got no answer. */
  readonly asks: readonly Sent<S>[];
}

/**
 * A page that is loaded in a tab, also in a copy of one: another page than those before, which asks about what the tab
 * kept of them. All of one page's is one question: of two, the second would forget what the first was told.
 */
export function loaded<S>(page: string, kept: readonly Sent<S>[]): Line<S> {
  const of = (sent: Sent<S>): readonly Sent<S>[] => kept.filter((k) => k.page === sent.page);
  const asks = kept.filter((k) => of(k)[0] === k).map((k) => ({ ...k, saves: of(k).flatMap((a) => a.saves), loaded: true }));
  return { page, next: 1, heard: null, waiting: [], out: null, asks };
}

export const made = <S>(l: Line<S>, save: S): Line<S> => ({ ...l, waiting: [...l.waiting, save] });

/** The page has heard where the record is. It goes by what it heard last, also where that is less: a ref may be put back. */
export const hears = <S>(l: Line<S>, heard: RecordHeard): Line<S> => ({ ...l, heard });

/** The first `most` of what waits go, where nothing is out, nothing is to be asked, and the page knows where the record is. */
export function next<S>(l: Line<S>, most = Infinity): Line<S> {
  if (l.asks.length > 0 || l.out !== null || l.waiting.length === 0 || l.heard === null) return l;
  const saves = l.waiting.slice(0, most);
  return {
    ...l,
    next: l.next + saves.length,
    waiting: l.waiting.slice(most),
    out: { page: l.page, first: l.next, since: l.heard, saves, loaded: false },
  };
}

/** The first `n` of what is out are settled. The server has not taken the rest, as of what it says: they go as they are. */
export function answered<S>(l: Line<S>, n: number, since: RecordHeard): Line<S> {
  if (l.out === null || n >= l.out.saves.length) return { ...l, out: null };
  return { ...l, out: { ...l.out, first: l.out.first + n, since, saves: l.out.saves.slice(n) } };
}

/**
 * Others were first at every try of the first Save of what is out, and its time is over: it alone is asked about, which
 * closes it, and the rest goes after that.
 */
export function givenUp<S>(l: Line<S>): Line<S> {
  if (l.out === null) return l;
  const [first, ...rest] = l.out.saves;
  return {
    ...l,
    asks: [...l.asks, { ...l.out, saves: [first!] }],
    out: rest.length === 0 ? null : { ...l.out, first: l.out.first + 1, saves: rest },
  };
}

/** No answer came, or an error did. */
export const unanswered = <S>(l: Line<S>): Line<S> => (l.out === null ? l : { ...l, out: null, asks: [...l.asks, l.out] });

/**
 * Whether the question closes what it asks about, so that what is not in never will be: where the page's own request
 * ended without an answer, where a Save waits to go after it, or where its time is over. What the page before sent may
 * still be at work.
 */
export const closes = <S>(l: Line<S>, over: boolean): boolean => over || l.waiting.length > 0 || l.asks.some((a) => !a.loaded);

/** The record has said of the first `said` of a question's Saves. The rest it has not seen yet. */
export function askAnswered<S>(l: Line<S>, at: number, said: number): Line<S> {
  const rest = (ask: Sent<S>): Sent<S>[] => (
    said >= ask.saves.length ? [] : [{ ...ask, first: ask.first + said, saves: ask.saves.slice(said) }]
  );
  return { ...l, asks: l.asks.flatMap((ask, i) => (i === at ? rest(ask) : [ask])) };
}

/**
 * The page is left: all of its own that is unsettled goes in one request, whatever was sent of it before, over what the
 * page heard last. That request first closes what the page before sent. Where the page has heard nothing yet, it stays.
 */
export function parting<S>(l: Line<S>): Line<S> {
  const own = [...l.asks.filter((a) => a.page === l.page), ...(l.out === null ? [] : [l.out])];
  const saves = [...own.flatMap((o) => o.saves), ...l.waiting];
  const since = own[0]?.since ?? l.heard ?? l.asks[0]?.since ?? null;
  if (saves.length === 0 || since === null) return l;
  return {
    ...l,
    next: l.next + l.waiting.length,
    waiting: [],
    asks: l.asks.filter((a) => a.page !== l.page),
    out: { page: l.page, first: own[0]?.first ?? l.next, since, saves, loaded: false },
  };
}
