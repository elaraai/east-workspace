/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/** Runs a page's line for one record ({@link recordLine}): its clock, its requests, and what the tab keeps of it. */
import {
  ArrayType, BooleanType, DateTimeType, DictType, IntegerType, OptionType, SortedMap, StringType, StructType,
  compareFor, decodeBeast2For, encodeBeast2For, none, some, variant, type ValueTypeOf,
} from '@elaraai/east';
import { DATASET_BATCH_MAX, RECORD_PAGE_WAIT_MS, RecordHeardType, SaveEndType, type NotSaved, type SaveEnd } from '@elaraai/e3-types';
import {
  answered, askAnswered, closes, givenUp, hears, loaded, made, next, parting, unanswered, type Line, type Sent,
} from './record-line.js';
import { workspaceRecordMutations } from './records.js';
import { ApiError, TRANSIENT_STATUS, type RequestOptions } from './http.js';
import type { MutationsRequest, MutationsResult, RecordHeard } from './types.js';

/** What a tab keeps of a line, for the page that is loaded in it next. */
const KeptType = StructType({
  /**
   * What was sent and has no outcome. `told`: its callers have been told that it isn't known, as the record was closed to
   * them. It may still be at work, so it is asked about before the next Save goes, and nothing more is said of it.
   * `sentAt`: when it went last, by a clock that can be set. So no more rests on it than how long a page that is loaded
   * again waits before it has the record close what it has not taken: what becomes of a Save, the record alone says.
   */
  sent: ArrayType(StructType({
    page: StringType,
    first: IntegerType,
    since: RecordHeardType,
    told: BooleanType,
    saves: ArrayType(StructType({ id: OptionType(StringType), mutation: StringType, sentAt: DateTimeType })),
  })),
  /** The outcomes that no caller has heard, by the Save's id. */
  ended: DictType(StringType, SaveEndType),
  /**
   * What is not in, and was not said yet: of those made without an id, each that ended while another Save was under way; and
   * those that the page was left with before they could be sent. `named`: made under an id. What the page has said to its
   * person ends with it: so beside a button whose press it said was not in, the next page can say that all is in, of what
   * was saved since.
   */
  left: ArrayType(StructType({ mutation: StringType, named: BooleanType, end: SaveEndType })),
  /** Whether one made beside these is in, or may be, which its person hasn't been told ({@link LineWord.notIn}). */
  someIn: BooleanType,
});
const encodeKept = encodeBeast2For(KeptType);
const decodeKept = decodeBeast2For(KeptType);
const byText = compareFor(StringType);

/** One Save: a mutation, and its arguments as beast2. */
export interface RecordSave {
  readonly mutation: string;
  readonly args: Uint8Array[];
  /**
   * Whether it may go, where that isn't known yet: `null`, or what it comes to instead. It has its place in the line from
   * the press on, and nothing that was pressed after it goes before it.
   */
  readonly check?: Promise<NotInEnd | null>;
}

/** What a line is run with. */
export interface RecordLineHost {
  /** Sends a request once. `leaving`: as the page is left, so it has to outlive it. */
  send(request: Pick<MutationsRequest, 'asks' | 'close' | 'from' | 'saves'>, leaving: boolean): Promise<MutationsResult>;
  /** What the tab keeps. */
  readonly kept?: { read(): Uint8Array | undefined; write(bytes: Uint8Array): void; remove(): void } | undefined;
  /** The line's word has changed. */
  changed?(word: LineWord): void;
  /** After how many ms there is "no answer yet", a question is given up, and what was heard is too old to send by. */
  readonly late: number;
  /** How many ms a request that carries Saves is waited for, and a Save is sent again while others are first. */
  readonly wait?: number;
}

/** What a page shows of a record. */
export interface LineWord {
  /** A Save has no outcome yet. */
  readonly pending: boolean;
  /** And one of them has had none for `late`. */
  readonly noAnswer: boolean;
  /**
   * The first that is not in, or not known, since the person was last told. One that lands later takes nothing of it away.
   * With it gone, the next one stands here: the line holds the first of each mutation ({@link RecordLine.told}).
   * `someIn`: of those made since, some are in, or may be, and whoever made one of them reads this too.
   */
  readonly notIn: { readonly mutation: string; readonly end: NotInEnd; readonly someIn: boolean } | null;
}

/** An end of a Save that is not in, or not known to be. */
export type NotInEnd = Exclude<SaveEnd, { type: 'committed' }>;

export interface RecordLine {
  /**
   * Makes a Save. Told once, when the record has said what became of it.
   *
   * @param by - An id, by which the Save can be asked for also after the page is loaded again: who gives one that the line
   *   has is told of that Save. `before`: a page before this one made it, so it is not made here. Where the tab doesn't
   *   know it, this is what it comes to
   */
  save(save: RecordSave, by?: { readonly id: string; readonly before?: NotInEnd | undefined }): Promise<SaveEnd>;
  /** Whether it was given a Save under an id, and has not told that it isn't in. */
  has(id: string): boolean;
  /**
   * Another Save is made: what the word has said of those before it is over. By default a person pressed a button, having
   * read it. What ended while a Save was under way was not said yet, and stands.
   *
   * @param mutation - An editing session makes its next Save, of this mutation. It takes the place of its own before, which
   *   its banner says, so those are over, said here or not. Nobody need have pressed anything, and what a button left stands
   */
  told(mutation?: string): void;
  /** A status answer got through, and said where the record is, or that nothing has changed. */
  hear(heard?: RecordHeard): void;
  /** A status request failed: what was heard isn't trusted, and the next Save asks first. */
  away(): void;
  /**
   * The page is left, and is over: all that can go does in one last request, and the tab keeps what the next page has to
   * know. From then on it sends, keeps and tells nothing, also where Back shows the page again.
   */
  leave(): void;
  readonly word: LineWord;
}

/** A Save without an outcome. */
interface Item {
  readonly id: string;
  /** Its caller gave the id. */
  readonly named: boolean;
  readonly mutation: string;
  /** None of one that the page before sent. */
  readonly args: Uint8Array[] | undefined;
  /** When its time began: as it was made, and of one that the page before sent, as that went. */
  readonly at: number;
  /** When it went last, for the next page in the tab. */
  sentAt: Date;
  readonly tells: ((end: SaveEnd) => void)[];
  /** It may go. */
  checked: boolean;
  /** A request with it got through, or may have, and ended without a word about it. */
  maybeIn: boolean;
  /** What it comes to where it is not in. */
  notIn: NotInEnd;
}

/** What the word holds of a mutation: the first end of its Saves that is not in, those made under an id apart from the others. */
interface NotIn {
  readonly mutation: string;
  readonly named: boolean;
  readonly end: NotInEnd;
}

/** A request of a line: a question, or Saves, or, with neither, where the record is. */
interface Flight {
  readonly asks?: readonly Sent<Item>[];
  readonly close?: boolean;
  readonly saves?: Sent<Item>;
}

const hex = (bytes: number): string => (
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')
);
/** Where a record is, to be compared. */
const place = (heard: RecordHeard | null): string => (heard === null ? '' : `${heard.begun} ${heard.count}`);
const wire = ({ page, since: { begun, count }, first }: Sent<Item>) => ({ page, since: { begun, count }, first: BigInt(first) });

const notSaved = (why: NotSaved['type']): Extract<SaveEnd, { type: 'not_saved' }> => variant('not_saved', variant(why, null));
const notKnown: NotInEnd = variant('unknown', null);
const isSignedOut = (end: SaveEnd): boolean => end.type === 'not_saved' && end.value.type === 'signed_out';
/** What the word holds, and one more that is not in: the first of its mutation stands. */
const beside = (held: readonly NotIn[], more: NotIn): readonly NotIn[] => (
  held.some(({ mutation, named }) => mutation === more.mutation && named === more.named) ? held : [...held, more]
);

/**
 * Whether an error is e3's own no to a request, in its own words, or its host's to somebody who may not open the record.
 * From any other — a gateway's, a server that failed, a deploy that holds the workspace — nothing follows for what was asked.
 */
function isRefusal(error: Error): error is ApiError {
  if (!(error instanceof ApiError)) return false;
  if (error.status === undefined) return !['internal', 'workspace_locked'].includes(error.code);
  return error.status === 403 && error.named;
}

/** What a Save comes to that was not sent, or is not in, by the error that stood in its way. */
export function notSent(error: Error): Extract<SaveEnd, { type: 'invalid' | 'not_saved' }> {
  if (isRefusal(error)) {
    const { code, details } = error;
    return variant('invalid', { message: typeof details === 'string' ? details : code.replaceAll('_', ' ') });
  }
  if (error.name === 'AuthError') return notSaved('signed_out');
  const isAway = !(error instanceof ApiError) || TRANSIENT_STATUS.includes(error.status ?? 0);
  return notSaved(isAway ? 'no_connection' : 'server_failed');
}

/**
 * Makes a page's line for one record. It asks at once where the record is.
 *
 * @param host - What it sends through, and where the tab keeps what has no outcome
 * @returns The line: one for a record in a page
 */
export function recordLine(host: RecordLineHost): RecordLine {
  const { late, wait = RECORD_PAGE_WAIT_MS } = host;
  /** A clock that nobody sets. */
  const clock = (): number => performance.now();

  const open = new Map<string, Item>();
  /** The outcomes that no caller has heard. */
  const ended = new Map<string, SaveEnd>();
  /** Those that one has, of what is in or may be: an id is never made a second time. */
  const heardOf = new Map<string, SaveEnd>();
  /** What is not in since its person was last told, in the order it came. */
  let notIn: readonly NotIn[] = [];
  /** What of it the word has said: what it held as nothing was under way. */
  let said: readonly NotIn[] = [];
  /** Of those made since the person was last told, one is in, or may be. */
  let someIn = false;
  let isLeft = false;

  /** The request on its way: until when it is waited for, and whether it carries Saves. */
  let flying: { readonly until: number; readonly carries: boolean } | null = null;
  let flight = 0;
  let heardAt = -Infinity;
  /** When it was last found that nothing can go. */
  let awayAt = -Infinity;
  /** Where the record was at the last question. */
  let lookedAt: string | null = null;
  /** The most bytes that the server takes in a request. */
  let requestBytes: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keptAs: readonly unknown[] = [];

  let line: Line<Item> = loaded(hex(8), restored());

  const sent = (): readonly Sent<Item>[] => (line.out === null ? line.asks : [...line.asks, line.out]);
  const oldest = (): number => Math.min(Infinity, ...[...open.values()].map((i) => i.at));
  const isLate = (): boolean => clock() - oldest() >= late;
  const isAway = (): boolean => clock() - awayAt < late;
  const isOver = (item: Item): boolean => clock() - item.at >= wait;
  const word = (): LineWord => {
    const [first] = notIn;
    return { pending: open.size > 0, noAnswer: isLate(), notIn: first === undefined ? null : { mutation: first.mutation, end: first.end, someIn } };
  };

  /** What the tab has kept of the page before. */
  function restored(): Sent<Item>[] {
    let kept: ValueTypeOf<typeof KeptType>;
    try {
      const bytes = host.kept?.read();
      if (bytes === undefined) return [];
      kept = decodeKept(bytes);
    } catch { return []; }
    for (const [id, end] of kept.ended) ended.set(id, end);
    someIn = kept.someIn;
    for (const { mutation, named, end } of kept.left) if (end.type !== 'committed') notIn = beside(notIn, { mutation, named, end });
    return kept.sent.map(({ page, first, since, told, saves }) => {
      const items = saves.map(({ id, mutation, sentAt }): Item => ({
        id: id.type === 'some' ? id.value : hex(16), named: id.type === 'some', mutation, args: undefined,
        at: clock() - Math.min(wait, Math.max(0, Date.now() - sentAt.getTime())), sentAt,
        tells: [], checked: true, maybeIn: true, notIn: notSaved('no_reason'),
      }));
      if (!told) for (const item of items) open.set(item.id, item);
      return { page, first: Number(first), since, loaded: true, saves: items };
    });
  }

  function keep(): void {
    // What still waits as the page is left can't be sent: the next page in the tab says so, and what this one had no time to
    const waits = isLeft ? line.waiting : [], unsaid = notIn.filter((one) => !one.named && !said.includes(one));
    const held = [line.out, line.out?.saves[0]?.sentAt ?? null, ...line.asks, ...ended.values(), ...unsaid, ...waits], now = [someIn, ...held];
    if (now.length === keptAs.length && now.every((x, i) => Object.is(x, keptAs[i]))) return;
    keptAs = now;
    const leftAs = waits.filter((i) => i.named).map(({ id }): [string, SaveEnd] => [id, notSaved('page_left')]);
    try {
      if (held.every((x) => x === null)) host.kept?.remove();
      else host.kept?.write(encodeKept({
        sent: sent().map(({ page, first, since, saves }) => ({
          page, first: BigInt(first), since, told: !saves.some(({ id }) => open.has(id)),
          saves: saves.map(({ id, named, mutation, sentAt }) => ({ id: named ? some(id) : none, mutation, sentAt })),
        })),
        ended: new SortedMap([...ended, ...leftAs], byText),
        left: [...unsaid, ...waits.map(({ mutation, named }) => ({ mutation, named, end: notSaved('page_left') }))],
        someIn,
      }));
    } catch { /* a store that is full, or refused: the next page knows of nothing here, and says so */ }
  }

  /**
   * What became of a Save: its callers are told, or, where it has none yet, whoever asks for it by its id will be. Every end
   * that a caller is told comes this way, so the word counts each, also of one that had ended before it was asked for.
   */
  function comes(as: SaveEnd, { id, named, mutation, tells }: Pick<Item, 'id' | 'named' | 'mutation' | 'tells'>): void {
    const mayBeIn = as.type === 'committed' || as.type === 'unknown';
    if (named && tells.length === 0) ended.set(id, as);
    else if (named) {
      ended.delete(id);
      if (mayBeIn) heardOf.set(id, as);
    }
    if (as.type !== 'committed') notIn = beside(notIn, { mutation, named, end: as });
    someIn ||= mayBeIn;
    for (const tell of tells.splice(0)) tell(as);
  }

  function end(item: Item, as: SaveEnd): void {
    if (open.delete(item.id)) comes(as, item); // else it is told already, and was asked about once more
  }

  /** What the record says of a Save. */
  function ends(item: Item, { type, value }: MutationsResult['saves'][number]): void {
    if (type === 'not_saved') end(item, item.notIn);
    else if (type === 'unknown') end(item, notKnown);
    else end(item, variant(type as 'committed', value as never));
  }

  /** What was never sent comes to `as`, but for what is `kept`. */
  function handBack(as: SaveEnd, kept: (item: Item) => boolean = () => false): void {
    const gone = line.waiting.filter((i) => !kept(i));
    line = { ...line, waiting: line.waiting.filter(kept) };
    for (const item of gone) end(item, as);
  }

  /** Nothing can go now. What was never sent is handed back, but for what waits behind a Save that is still asked about. */
  function nothingGoes(as: SaveEnd): void {
    awayAt = clock();
    handBack(as, (i) => !isSignedOut(as) && sent().length > 0 && !isOver(i));
  }

  /** A request ended that carried Saves, and said nothing of these: the record is asked. */
  function lost(saves: readonly Item[], as: NotInEnd, maybeIn = true): void {
    for (const item of saves) {
      item.notIn = as;
      item.maybeIn ||= maybeIn;
    }
    line = unanswered(line);
  }

  /** What may go now goes, one request at a time: a question first, then what waits. */
  function step(): void {
    if (isLeft) return;
    // With nothing under way, the word says now what is not in
    if (open.size === 0) said = notIn;
    keep();
    if (flying === null && !isAway()) go();
    host.changed?.(word());
    clearTimeout(timer);
    if (open.size === 0) return;
    timer = setTimeout(tick, Math.max(1, due() - clock()));
    (timer as { unref?: () => void }).unref?.();
  }

  function go(): void {
    if (open.size === 0) return;
    if (line.asks.length > 0) {
      const close = closes(line, line.asks.some((a) => a.saves.some(isOver)));
      // A look finds nothing new while the record has settled nothing since the last
      if (close || place(line.heard) !== lookedAt) fly({ asks: line.asks, close });
      return;
    }
    if (line.out === null && line.waiting.length > 0) {
      if (clock() - heardAt >= late || requestBytes === undefined) {
        fly({});
        return;
      }
      const most = fitting(requestBytes);
      if (most === 0) return;
      line = next(line, most);
    }
    if (line.out !== null) fly({ saves: line.out });
  }

  /** How many of those that wait go in one request: none past the first that isn't checked. */
  function fitting(most: number): number {
    let bytes = 1024;
    let n = 0;
    for (const { checked, mutation, args } of line.waiting) {
      bytes += mutation.length + 64 + args!.reduce((sum, a) => sum + a.length + 16, 0);
      if (!checked || n >= DATASET_BATCH_MAX || (n > 0 && bytes > most)) break;
      n++;
    }
    return n;
  }

  /** When something is due by itself: the word, an answer given up, or the record asked again. */
  function due(): number {
    const again = flying === null ? clock() + late : flying.until;
    return isLate() ? again : Math.min(again, oldest() + late);
  }

  function tick(): void {
    if (flying === null) lookedAt = null; // for a page that hears no status: it looks again every `late`
    else if (clock() >= flying.until) {
      const { carries } = flying;
      flying = null;
      flight++;
      if (carries) lost(line.out?.saves ?? [], notSaved('no_connection'));
      else nothingGoes(notSaved('no_connection'));
    }
    // Whether a Save may go is waited for no longer than an answer is
    handBack(notSaved('no_connection'), (i) => i.checked || !isOver(i));
    step();
  }

  function fly({ asks = [], close = false, saves: out }: Flight, leaving = false): void {
    const mine = ++flight;
    if (out !== undefined) {
      const sentAt = new Date(Date.now());
      for (const item of out.saves) item.sentAt = sentAt;
      // The tab has it before it goes
      keep();
    }
    flying = { until: clock() + (out === undefined ? late : wait), carries: out !== undefined };
    const request = {
      asks: asks.map((ask) => ({ ...wire(ask), last: BigInt(ask.first + ask.saves.length - 1) })),
      close,
      from: out === undefined ? none : some(wire(out)),
      // Each Save's own list: beast2 writes one it meets again as a reference, which e3 refuses
      saves: (out?.saves ?? []).map(({ mutation, args }) => ({ mutation, args: [...args!] })),
    };
    host.send(request, leaving).then(
      (answer) => {
        if (mine !== flight) return;
        flying = null;
        read(answer, asks.length, out !== undefined);
      },
      (error: Error) => {
        if (mine !== flight) return;
        flying = null;
        failed(error, asks, out);
      },
    );
  }

  function read(answer: MutationsResult, asked: number, carried: boolean): void {
    const { heard, asks, saves, error } = answer;
    line = hears(line, heard);
    heardAt = clock();
    awayAt = -Infinity;
    requestBytes = Number(answer.requestBytes);
    if (asked > 0) lookedAt = place(heard);
    const questions = line.asks.slice(0, asked);
    for (let q = asked - 1; q >= 0; q--) line = askAnswered(line, q, asks[q]?.length ?? 0);
    // Told in the order they were made
    questions.forEach(({ saves: items }, q) => asks[q]?.forEach((outcome, i) => { ends(items[i]!, outcome); }));
    if (carried && line.out !== null) {
      const { saves: items, since } = line.out;
      const hasFailed = error.type === 'some';
      // What an error ended may be in: only without one has the record not taken the rest
      line = answered(line, saves.length, hasFailed ? since : heard);
      saves.forEach((outcome, i) => { ends(items[i]!, outcome); });
      // A copy of the request may still bring in what this one left out
      for (const item of line.out?.saves ?? []) item.maybeIn = true;
      if (hasFailed) lost(line.out?.saves ?? [], notSaved('server_failed'));
      else if (saves.length === 0 && isOver(items[0]!)) {
        // Others were first at every try, and its time is over. Until then it goes again as it is
        items[0]!.notIn = notSaved('others_first');
        line = givenUp(line);
      }
    }
    step();
  }

  function failed(error: Error, asks: readonly Sent<Item>[], out: Sent<Item> | undefined): void {
    const as = notSent(error);
    const isRefused = isRefusal(error);
    if (out !== undefined) {
      lost(out.saves, as, !isRefused);
      if (isSignedOut(as)) nothingGoes(as);
    } else if (!isRefused) nothingGoes(as);
    else if (asks.length === 0) handBack(as);
    else {
      // The question is refused: nothing more is heard of what may be in, and the rest is not. But one who may not open the
      // record now may do so later, and what was sent can still be at work then. So it is asked about before the next Save
      // goes, by another name, as by a page that is loaded: nothing of it is sent again
      line = unanswered(line);
      const { asks: all, heard, waiting } = line;
      const stays = error.status === 403 ? all.filter(({ saves }) => saves.some((item) => item.maybeIn)) : [];
      // With nothing to ask, the page keeps its name: the number of its next Save closes those before it
      line = stays.length === 0 ? { ...line, asks: [] } : { ...loaded(hex(8), stays), heard, waiting };
      for (const item of all.flatMap((a) => a.saves)) end(item, item.maybeIn ? notKnown : item.notIn);
      handBack(as);
    }
    step();
  }

  function save({ mutation, args, check }: RecordSave, by: Parameters<RecordLine['save']>[1], tell: Item['tells'][number]): void {
    if (isLeft) return;
    const id = by?.id ?? hex(16);
    const same = open.get(id);
    if (same !== undefined) {
      same.tells.push(tell);
      return;
    }
    const was = ended.get(id) ?? heardOf.get(id) ?? by?.before;
    if (was !== undefined) {
      comes(was, { id, named: true, mutation, tells: [tell] });
      step();
      return;
    }
    const item: Item = {
      id, named: by !== undefined, mutation, args, at: clock(), sentAt: new Date(Date.now()), tells: [tell],
      checked: check === undefined, maybeIn: false, notIn: notSaved('no_connection'),
    };
    void check?.then((refused) => {
      if (isLeft || !line.waiting.includes(item)) return; // handed back meanwhile
      item.checked = true;
      if (refused !== null) handBack(refused, (i) => i !== item);
      step();
    });
    // Nothing got through just now: the record is asked first where it is, and the Save goes once that is answered
    if (isAway()) awayAt = heardAt = -Infinity;
    open.set(id, item);
    line = made(line, item);
    step();
  }

  // What the page before sent and has no outcome yet is asked about at once
  if (open.size > 0) step(); else fly({});

  return {
    save: (given, by) => new Promise((tell) => { save(given, by, tell); }),
    has: (id) => open.has(id) || ended.has(id) || heardOf.has(id),
    told: (mutation) => {
      notIn = notIn.filter((one) => (mutation === undefined ? !said.includes(one) : !one.named || one.mutation !== mutation));
      // While a Save is under way, one made beside it that is in wasn't said yet either
      if (notIn.length === 0 && open.size === 0) someIn = false;
    },
    hear: (heard) => {
      const now = heard === undefined ? line.heard : { begun: heard.begun, count: heard.count };
      awayAt = -Infinity;
      if (now !== null) {
        line = hears(line, now);
        heardAt = clock();
      }
      step();
    },
    away: () => { heardAt = -Infinity; },
    leave: () => {
      // A page that Back showed again is left once more as it is loaded
      if (isLeft) return;
      isLeft = true;
      clearTimeout(timer);
      line = parting(line);
      if (line.out === null) keep();
      else fly({ saves: line.out, asks: line.asks, close: true }, true);
      flight++; // whatever is answered from here on, the next page asks for
    },
    get word() { return word(); },
  };
}

/**
 * A page's line for one record of a workspace, over this client.
 *
 * @param options - Read at each request, so that a token that was renewed is used
 */
export function workspaceRecordLine(
  url: string, repo: string, ws: string, record: string, options: () => RequestOptions, more: Omit<RecordLineHost, 'send'>,
): RecordLine {
  return recordLine({
    ...more,
    send: async (request, leaving) => (
      workspaceRecordMutations(url, repo, ws, record, { ...request, actor: none, limits: none }, options(), { keepalive: leaving })
    ),
  });
}
