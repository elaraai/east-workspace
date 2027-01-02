/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A page's line for one record (`recordLine`), held to what it promises over every order of what can meet there, to a
 * depth, and over random lives past it: presses, also before the record has been described, answers, requests and answers
 * lost, a gateway that answers in e3's place, e3's own refusal, access to the record taken away and given back, others that
 * save, others that are first at every try, silence, the machine's clock set by somebody, the page loaded again, whose
 * editing session asks for its Save at once or opens later, and the page before it shown once more by Back, which then is
 * loaded again, as a page's own lines do it (e3-ui-components' `record-lines.ts`). The record is played, in plain numbers,
 * by the rule that `e3-core`'s `record-pages.ts` holds over its ref, and so are the clocks.
 *
 * What holds in every one of them:
 *
 * - A Save is in once at most, and no older one after a newer one.
 * - What its caller is told is true, and stays so. One that is told "not saved" never lands.
 * - "Not known" is said only once so many others have saved that the record may have forgotten the page, or where its person
 *   may not open the record. Of the second, none lands after a newer one.
 * - A Save goes only once it is checked, but for one that the page is left with.
 * - No silence about an earlier Save fails one that waits behind it.
 * - A page that was left sends, keeps and tells nothing more, whatever it is answered and whatever is pressed on it.
 * - While a Save has no outcome, the word says so. What of the Saves is not in is said from then on, whatever lands after
 *   it, until the person presses having been told. What the word says now is what was told last.
 * - The word counts every end that a caller is told: also of a Save that had ended before it was asked for, and of one of a
 *   page before that the line doesn't know.
 * - A button's press that is not in is said until a button is pressed, whatever a table's editing session saves meanwhile:
 *   the word never says that all is in. A session's next Save takes the place of its own before, and of nothing else, also
 *   while another Save is under way.
 * - What a page has said ends with it, and a press of a button ends nothing else. What a page has not said yet, as a Save was
 *   still under way, the next one says, and so what had no outcome as the page was left.
 * - The word is read by whoever made one of them. So where it says that one is not in, and some of the others are in, or
 *   may be, it says that too: nobody reads that their Save isn't in which is.
 * - Once requests get through, every Save has an outcome.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBeast2For, encodeBeast2For, none, some, variant } from '@elaraai/east';
import { BEAST2_CONTENT_TYPE, MutationsRequestType, MutationsResultType, ResponseType, type MutationsRequest, type MutationsResult, type SaveEnd } from '@elaraai/e3-types';
import { ApiError, parseErrorBody, type RequestOptions } from './http.js';
import { recordLine, workspaceRecordLine, type LineWord, type NotInEnd, type RecordLine } from './record-saves.js';

const LATE = 10_000;
const WAIT = 90_000;
const REMEMBERED = 2;

// ── The clock ───────────────────────────────────────────────────────────────

const real = { now: performance.now.bind(performance), today: Date.now, set: globalThis.setTimeout, clear: globalThis.clearTimeout };
let now = 0;
/** By how much the machine's own clock is ahead: a person can set that one. */
let ahead = 0;
let timers = new Map<number, { at: number; run: () => void }>();
let serial = 0;
beforeEach(() => {
  performance.now = () => now;
  Date.now = () => Date.UTC(2027, 0, 2) + now + ahead;
  globalThis.setTimeout = ((run: () => void, ms: number) => {
    timers.set(++serial, { at: now + ms, run });
    return serial;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: number) => { timers.delete(id); }) as typeof clearTimeout;
});
afterEach(() => { performance.now = real.now; Date.now = real.today; globalThis.setTimeout = real.set; globalThis.clearTimeout = real.clear; });
/** A clock that stands at nothing, for the next life. */
const begin = (): void => { now = 0; ahead = 0; timers = new Map(); };
/** Lets what a promise sets going run to its end. */
const settled = async (): Promise<void> => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
/** Time passes: whatever is due runs at its time. */
async function pass(ms: number): Promise<void> {
  const until = now + ms;
  for (;;) {
    const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
    if (due === undefined) break;
    timers.delete(due[0]);
    now = Math.max(now, due[1].at);
    due[1].run();
    await settled();
  }
  now = until;
}

// ── The record, and the way there ───────────────────────────────────────────

type Outcome = MutationsResult['saves'][number];
type Request = Pick<MutationsRequest, 'asks' | 'close' | 'from' | 'saves'>;
interface Remembered { first: number; last: number; count: number; missing: Set<number> }
/** What a Save does: what it carries, or, where it carries nothing, its mutation. */
const whatOf = ({ mutation, args: [what] }: Request['saves'][number]): string => (what === undefined ? mutation : new TextDecoder().decode(what));
/** A record by the rule of `record-pages.ts`. It takes what says `add n`, and refuses `refuse n`. */
class PlayedRecord {
  readonly rows: string[] = [];
  private readonly pages = new Map<string, Remembered>();
  private count = 0;
  private dropped = 0;
  /** How many others have saved. */
  others = 0;
  /** Every page that it has settled a Save of: a page loaded again is another. */
  readonly saved = new Set<string>();
  get heard(): MutationsResult['heard'] { return { begun: 'b', count: BigInt(this.count) }; }
  private judge(page: string, since: number, n: number): 'in' | 'missing' | 'unknown' | 'new' {
    const at = this.pages.get(page);
    if (at !== undefined && n <= at.last) return n < at.first ? 'unknown' : at.missing.has(n) ? 'missing' : 'in';
    return at === undefined && since < this.dropped ? 'unknown' : 'new';
  }
  private settle(page: string, first: number, n: number, isIn: boolean): void {
    this.saved.add(page);
    const at = this.pages.get(page), missing = new Set([...(at?.missing ?? [])].filter((m) => m >= first));
    for (let m = Math.max(at?.last ?? 0, first - 1) + 1; m <= (isIn ? n - 1 : n); m++) missing.add(m);
    this.pages.set(page, { first: Math.max(at?.first ?? 1, first), last: n, count: ++this.count, missing });
    if (this.pages.size <= REMEMBERED) return;
    const [name, oldest] = [...this.pages].reduce((a, b) => (b[1].count < a[1].count ? b : a));
    this.pages.delete(name);
    this.dropped = oldest.count;
  }
  other(): void { this.others++; this.settle(`other ${this.others}`, 1, 1, true); }
  /**
   * A request reaches it.
   *
   * @param how - `raced`: others are first at every try of its Saves. `fails`: an error ends it once its second Save, or
   *   its only one, is written
   */
  take(request: Request, how?: 'raced' | 'fails'): MutationsResult {
    const said = {
      in: variant('committed', { commitHash: 'c', stateHash: 's' }), missing: variant('not_saved', null), unknown: variant('unknown', null),
    } as const;
    const asks = request.asks.map(({ page, since, first, last }) => {
      if (request.close && this.judge(page, Number(since.count), Number(last)) === 'new') this.settle(page, Number(first), Number(last), false);
      const of: Outcome[] = [];
      for (let n = Number(first); n <= Number(last); n++) {
        const at = this.judge(page, Number(since.count), n);
        if (at === 'new') break;
        of.push(said[at]);
      }
      return of;
    });
    const saves: Outcome[] = [];
    const answer = (error: MutationsResult['error']): MutationsResult => ({ heard: this.heard, requestBytes: 1_000_000n, asks, saves, error });
    if (request.from.type === 'some') {
      const { page, since, first } = request.from.value;
      for (const [i, what] of request.saves.map(whatOf).entries()) {
        const n = Number(first) + i, was = this.judge(page, Number(since.count), n);
        if (was !== 'new') { saves.push(said[was]); continue; }
        if (how === 'raced') break;
        const takes = what.startsWith('add');
        this.settle(page, Number(first), n, takes);
        if (takes) this.rows.push(what);
        if (how === 'fails' && (i === 1 || request.saves.length === 1)) return answer(some(variant('internal', { message: 'the store is down' })));
        saves.push(takes ? said.in : variant('conflict', { attempts: 1n, detail: some('the list has changed') }));
      }
    }
    return answer(none);
  }
}

/** A page in a tab: its line, what it was told last, whether that was with no Save under way, whether it was left, and the timers it was left with. */
interface Page {
  readonly line: RecordLine;
  word: LineWord;
  hasSaid: boolean;
  isLeft: boolean;
  timers: [number, { at: number; run: () => void }][];
}
/** A request on its way, and who waits for it. */
interface Going {
  readonly page: () => Page;
  readonly request: Request;
  readonly leaving: boolean;
  readonly answer: (a: MutationsResult) => void;
  readonly fail: (e: Error) => void;
}
const offline = (): Error => new TypeError('fetch failed');
const notKnown = variant('unknown', null);

/** A tab with a page in it, and the network between it and the record. */
class Tab {
  readonly record = new PlayedRecord();
  page!: Page;
  /** The page that stood here before, which Back shows again. */
  before: Page | undefined;
  /** The requests on their way: the last is the page's, where it still waits for one. */
  readonly out: Going[] = [];
  /** How often it sent a request, and with how many Saves. */
  readonly sent: number[] = [];
  /** Saves that may not go yet, by what they do. */
  readonly unchecked = new Set<string>();
  /** What its pages did that they should not have. */
  readonly wrong: string[] = [];
  private kept: Uint8Array | undefined;
  constructor() { this.load(); }
  get line(): RecordLine { return this.page.line; }
  get word(): LineWord { return this.page.word; }
  private load(): void {
    let page: Page | undefined;
    const may = (what: string): void => { if (page?.isLeft === true) this.wrong.push(`a page that was left ${what}`); };
    const line = recordLine({
      late: LATE, wait: WAIT, changed: (word) => { may('speaks'); if (page !== undefined) Object.assign(page, { word, hasSaid: !word.pending }); },
      kept: {
        read: () => this.kept,
        write: (bytes) => { may('keeps'); this.kept = bytes; },
        remove: () => { may('forgets'); this.kept = undefined; },
      },
      send: (request, leaving) => new Promise((answer, fail) => {
        may('sends');
        for (const what of request.saves.map(whatOf)) if (!leaving && this.unchecked.has(what)) this.wrong.push(`${what} goes unchecked`);
        this.sent.push(request.saves.length);
        this.out.push({ page: () => page!, request, leaving, answer, fail });
      }),
    });
    this.page = page = { line, word: line.word, hasSaid: false, isLeft: false, timers: [] };
  }
  /** The page is left: nothing of it runs on, unless Back shows it again. */
  private async leave(): Promise<void> {
    this.page.line.leave();
    this.page.isLeft = true;
    await settled();
    this.page.timers = [...timers];
    timers.clear();
  }
  /** The page is left, and another is loaded in the tab. */
  async reload(forgets = false): Promise<void> {
    await this.leave();
    this.before = this.page;
    if (forgets) this.kept = undefined;
    this.load();
    await settled();
  }
  /**
   * The page is left for the one before it, which shows first, as Chromium does it, and lives until it is loaded again, two
   * seconds later. What it `waited` for went with its connection, or was answered meanwhile, and something in it saves.
   */
  async back(waited: readonly Going[], isAnswered = false): Promise<void> {
    const before = this.before!;
    this.before = undefined;
    for (const going of waited.filter((each) => each.page() === before)) {
      if (isAnswered) going.answer(this.record.take(going.request)); else going.fail(offline());
    }
    await settled();
    await this.leave();
    for (const [id, timer] of before.timers) timers.set(id, timer);
    for (const by of [undefined, { id: 'handed in before', before: notKnown }]) {
      void before.line.save({ mutation: 'add to a page that was left', args: [] }, by).then(() => this.wrong.push('a page that was left tells'));
    }
    before.line.hear(this.record.heard);
    await pass(2_000);
    before.line.leave();
    timers.clear();
    this.load();
    await settled();
  }
  /** The request on its way is answered: by the record, or by `instead`. */
  async answer(instead?: (request: Request) => MutationsResult | Error): Promise<void> {
    const out = this.out.pop();
    if (out === undefined) return;
    const said = instead === undefined ? this.record.take(out.request) : instead(out.request);
    if ('heard' in said) out.answer(said); else out.fail(said);
    await settled();
  }
  /** Every request gets through from here on, until nothing is on its way. */
  async rest(): Promise<void> {
    for (let i = 0; this.line.word.pending || this.out.length > 0; i++) {
      assert.ok(i < 60, 'a Save never has an outcome');
      if (this.out.length > 0) await this.answer(); else await pass(LATE);
    }
  }
}

// ── What is pressed, told and true ──────────────────────────────────────────

const gateway = new ApiError('mutation_failed', '<h1>502</h1>', undefined, 502);
const refused = new ApiError('permission_denied', null);
/** The host's no to somebody who may not open the record, in its own words. */
const NO_ACCESS = 'You do not have access to this repository';
const mayNot = parseErrorBody(JSON.stringify({ error: { type: 'forbidden', message: NO_ACCESS } }), 'forbidden', 403);
const MOVES = [
  'press add', 'press refuse', 'the record is described', 'its description refuses what was pressed',
  'answered', 'lost on its way', 'answer lost', 'a gateway answers', 'answered by a gateway after it was taken', 'e3 refuses it', 'an error ends it',
  'its person may not open the record',
  'others are first', 'others are first until its time is over', 'another saves', 'ten seconds pass', 'the clock is set an hour on', 'the clock is set back',
  'loaded again', 'loaded again, and the tab has kept nothing', 'an old one arrives',
  'back to the page before', 'back to the page before, which was answered meanwhile',
  'the next page opens its editing session late', 'its editing session opens',
] as const;
type Move = typeof MOVES[number];
/** What a page knows of a Save: since when, and what it was told of it. */
interface Known { readonly at: number; end?: SaveEnd }
/**
 * A Save that somebody makes: with a button, which hears of it by the page's word alone, or in a table, whose editing session
 * makes it under an id, and asks for it again in the page that is loaded next.
 */
interface Press { readonly what: string; readonly isTable: boolean; readonly mutation: string; readonly known: Map<Page, Known> }

/** One life of a tab: its presses, and what is held of each. */
class Life {
  readonly tab = new Tab();
  private readonly presses: Press[] = [];
  /** Those that the word is to say, where they are not in: until a button is pressed, and a table's until it saves again. */
  private readonly standing = new Set<number>();
  /** Those of them that the page has said, or would have, had they not been in: a button's press ends these. */
  private readonly said = new Set<number>();
  /** Those of them, a table's, that may have ended where nobody asked for them: whether the word says them, its session alone may know. */
  private readonly unsure = new Set<number>();
  /** Those that are not in, in the order in which the word has them: what the page before had not said, then what this one told their makers. */
  private ended: number[] = [];
  /** The presses made, or handed in again, since the person was last told of all: the word is read for these, whoever made them. */
  private readonly since = new Set<number>();
  /** The next page opens its editing session late: nothing in it asks for what was handed in before, until it does. */
  private opensLate = false;
  /** What a page before made that nobody in this one has asked for: a button's, or a table's whose session isn't open yet. */
  private unasked: number[] = [];
  /** There was some as this page was loaded: in which order those ended it alone knows. */
  private hadUnasked = false;
  /** e3 refused to say of some, or the tab forgot them: they are "not known", and nothing holds back those after them. */
  private untold = false;
  /** The record was closed to its person for a while: what may be in is "not known" too, and holds back those after it. */
  private closed = false;
  private loads = 0;
  /** Requests that no page waits for, and that may still reach the record. */
  private readonly old: Going[] = [];
  /** What is done once the record is described: each press may go, or is refused. */
  private checks: ((refused: NotInEnd | null) => void)[] = [];

  /**
   * @param most - How many presses are made at most
   * @param described - Whether the page has the record's description before the first press
   * @param isTable - Whether a press, by its number, is a table's
   */
  constructor(private readonly most: number, private described: boolean, private readonly isTable: (k: number) => boolean) {}

  can(): Move[] {
    const last = this.tab.out.at(-1), saves = (last?.request.saves.length ?? 0) > 0;
    const back = this.tab.before !== undefined;
    const may: { readonly [M in Move]?: boolean } = {
      'press add': this.presses.length < this.most, 'press refuse': this.presses.length < this.most,
      'the record is described': this.checks.length > 0, 'its description refuses what was pressed': this.checks.length > 0,
      'an error ends it': saves, 'others are first': saves, 'others are first until its time is over': saves,
      'another saves': this.tab.record.others < 2, 'ten seconds pass': true,
      // The machine's clock matters to what a page kept for the next
      'the clock is set an hour on': ahead === 0 && this.loads < 2, 'the clock is set back': ahead > 0,
      'loaded again': this.loads < 2, 'loaded again, and the tab has kept nothing': this.loads < 2,
      'an old one arrives': this.old.length > 0, 'back to the page before': back, 'back to the page before, which was answered meanwhile': back,
      'the next page opens its editing session late': !this.opensLate && this.loads < 2, 'its editing session opens': this.unasked.some(this.isTable),
    };
    return MOVES.filter((move) => may[move] ?? last !== undefined);
  }
  /** The page hands a Save to its line, and is told of it. */
  private async tell(k: number, before: boolean): Promise<void> {
    const { what, isTable, mutation, known } = this.presses[k]!, { page } = this.tab, mine: Known = { at: now };
    // As the page's runtime does: who presses a button was told what the page has said, and a table's Save takes the place of
    // its own. Of what a session hands in again, nobody pressed anything
    if (!before) {
      const { pending } = page.line.word;
      page.line.told(isTable ? mutation : undefined);
      for (const other of this.standing) {
        if (!isTable) { if (this.said.has(other)) this.standing.delete(other); continue; }
        // Of its own, one that has not ended yet can still be said
        if (!this.isTable(other)) continue;
        if (!pending || this.ended.includes(other)) this.standing.delete(other);
        else if (this.unasked.includes(other)) this.unsure.add(other);
      }
      if (!pending && page.line.word.notIn === null) this.since.clear();
    }
    this.since.add(k); this.standing.add(k); this.unsure.delete(k);
    known.set(page, mine);
    const check = before || this.described ? undefined : new Promise<NotInEnd | null>((ok) => {
      this.tab.unchecked.add(what);
      this.checks.push((end) => { this.tab.unchecked.delete(what); ok(end); });
    });
    const save = { mutation, args: [new TextEncoder().encode(what)], ...(check !== undefined && { check }) };
    void page.line.save(save, isTable ? { id: `${k}`, before: before ? notKnown : undefined } : undefined).then((end) => {
      if (mine.end !== undefined) this.tab.wrong.push(`${what} is told twice`);
      if (page.isLeft) this.tab.wrong.push(`${what} is told in a page that was left`);
      mine.end = end;
      if (end.type === 'not_saved' && end.value.type === 'no_connection' && now - mine.at < WAIT) {
        const waits = this.presses.slice(0, k).find(this.openIn(page));
        if (waits !== undefined) this.tab.wrong.push(`${what} is failed by the silence about ${waits.what}`);
      }
      if (end.type !== 'committed') this.ended.push(k);
    });
    await settled();
  }
  /** The editing session of the page opens, and asks for what it had handed in, by its id. */
  private async open(): Promise<void> {
    const handedIn = this.unasked.filter(this.isTable);
    this.unasked = this.unasked.filter((k) => !this.isTable(k));
    for (const k of handedIn) await this.tell(k, true);
  }
  async make(move: Move): Promise<void> {
    const { tab } = this;
    switch (move) {
      case 'press add': case 'press refuse': {
        const k = this.presses.length, isTable = this.isTable(k);
        // Some buttons make the table's own mutation
        this.presses.push({ what: `${move.slice(6)} ${k}`, isTable, mutation: isTable || k % 3 === 2 ? 'patch' : 'press', known: new Map() });
        await this.tell(k, false);
        break;
      }
      case 'the next page opens its editing session late': this.opensLate = true; break;
      case 'its editing session opens': await this.open(); break;
      case 'the record is described': this.described = true; await this.check(null); break;
      case 'its description refuses what was pressed': await this.check(variant('invalid', { message: 'no such mutation' })); break;
      case 'answered': await tab.answer(); break;
      case 'lost on its way': await tab.answer(offline); break;
      case 'answer lost': await tab.answer((request) => { tab.record.take(request); return offline(); }); break;
      case 'a gateway answers': await tab.answer(() => gateway); break;
      case 'answered by a gateway after it was taken': await tab.answer((request) => { tab.record.take(request); return gateway; }); break;
      case 'e3 refuses it': this.untold = true; await tab.answer(() => refused); break;
      case 'its person may not open the record': this.closed = true; await tab.answer(() => mayNot); break;
      case 'an error ends it': await tab.answer((request) => tab.record.take(request, 'fails')); break;
      case 'others are first': await tab.answer((request) => tab.record.take(request, 'raced')); break;
      case 'others are first until its time is over':
        for (let i = 0; i < 12 && (tab.out.at(-1)?.request.saves.length ?? 0) > 0; i++) {
          if (i > 0) await pass(LATE);
          await tab.answer((request) => tab.record.take(request, 'raced'));
        }
        break;
      case 'another saves': tab.record.other(); break;
      case 'the clock is set an hour on': ahead = 3_600_000; break;
      case 'the clock is set back': ahead = 0; break;
      case 'ten seconds pass': {
        const before = tab.out.slice();
        await pass(LATE);
        // One that was given up as the time passed is nobody's any more
        for (const gone of tab.out.length > before.length ? before : []) {
          tab.out.splice(tab.out.indexOf(gone), 1);
          this.old.push(gone);
        }
        break;
      }
      case 'loaded again': case 'loaded again, and the tab has kept nothing': {
        const forgets = move !== 'loaded again' && (this.unasked.length > 0 || this.presses.some(this.openIn(tab.page)));
        this.untold ||= forgets;
        this.loads++;
        await this.leave(() => tab.reload(forgets), forgets);
        break;
      }
      case 'back to the page before': await this.leave(() => tab.back(this.old)); break;
      case 'back to the page before, which was answered meanwhile': await this.leave(() => tab.back(this.old, true)); break;
      case 'an old one arrives': tab.record.take(this.old.shift()!.request); break;
    }
    this.holds();
  }
  private openIn(page: Page): (press: { readonly known: Map<Page, Known> }) => boolean {
    return ({ known }) => known.has(page) && known.get(page)!.end === undefined;
  }
  /** The page is left for another: one that is loaded, or the one before it, as it was. */
  private async leave(go: () => Promise<void>, forgets = false): Promise<void> {
    const { tab } = this, isOpen = this.openIn(tab.page);
    // A table's session asks for what it has no answer to. Of a button's, the next page says what this one hasn't
    const unsaid = (k: number): boolean => !forgets && !this.isTable(k) && this.standing.has(k) && !this.said.has(k);
    const ended = this.ended.filter(unsaid);
    const goesOn = [...this.presses.keys()].filter((k) => (
      (this.unasked.includes(k) || isOpen(this.presses[k]!)) && !ended.includes(k) && (this.isTable(k) || unsaid(k))
    ));
    const unsure = goesOn.filter((k) => this.isTable(k) && this.unasked.includes(k));
    this.standing.clear(); this.said.clear(); this.unsure.clear();
    if (forgets) this.since.clear();
    else for (const k of [...ended, ...goesOn]) this.standing.add(k);
    for (const k of unsure) this.unsure.add(k);
    this.ended = ended;
    this.unasked = goesOn;
    // What waits for the record's description waits no more: the page that asked for it is gone
    this.checks = [];
    tab.unchecked.clear();
    // What the page sent is on its way still, and nobody's to wait for
    this.old.push(...tab.out.splice(0));
    await go();
    this.old.push(...tab.out.filter((going) => going.page() !== tab.page));
    tab.out.splice(0, tab.out.length, ...tab.out.filter((going) => going.page() === tab.page));
    this.hadUnasked = goesOn.some((k) => this.opensLate || !this.isTable(k));
    if (!this.opensLate) await this.open();
    this.opensLate = false;
  }
  private async check(refusal: NotInEnd | null): Promise<void> {
    for (const done of this.checks.splice(0)) done(refusal);
    await settled();
  }
  /** What holds after every move. */
  private holds(): void {
    const { page, line, record: { rows, saved: { size: pages } } } = this.tab, { word } = line;
    assert.deepEqual(this.tab.wrong, []);
    assert.equal(new Set(rows).size, rows.length, `in twice: ${rows.join(', ')}`);
    const ends = (k: number): string[] => [...this.presses[k]!.known.values()].flatMap(({ end }) => end?.type ?? []);
    const isTold = (k: number): boolean => ends(k).some((end) => end !== 'unknown');
    // Where some are "not known", one that no page was told of may be among them: the page that made it may be gone
    const isKnown = (k: number): boolean => isTold(k) && !ends(k).includes('unknown');
    const order = rows.map((row) => Number(row.split(' ')[1])).filter((k) => !this.untold || isKnown(k));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'an older one after a newer one');
    for (const { what, known } of this.presses) {
      for (const { end } of known.values()) {
        if (end === undefined) continue;
        if (end.type === 'committed') assert.ok(rows.includes(what), `${what}: told that it is in, and it is not`);
        else if (end.type === 'unknown') assert.ok(pages > REMEMBERED || this.untold || this.closed, `${what}: "not known", and the record knows`);
        else assert.ok(!rows.includes(what), `${what}: told "${end.type}", and it is in`);
      }
    }
    const open = this.presses.some(this.openIn(page));
    // One that nobody in the page has asked for may be without an outcome too
    if (this.unasked.length === 0 || open) assert.equal(word.pending, open, 'the word, and whether a Save has no outcome');
    assert.deepEqual(this.tab.word, word, 'what was told last, and what the word says now');
    const { notIn } = word, standing = [...this.standing], isIn = (k: number): boolean => rows.includes(this.presses[k]!.what);
    const first = this.ended.find((k) => this.standing.has(k));
    if (!this.hadUnasked) assert.equal(notIn?.mutation, first === undefined ? undefined : this.presses[first]!.mutation, 'the first that is not in since the person was told');
    for (const k of standing) {
      const { what, known } = this.presses[k]!, end = known.get(page)?.end;
      const isOver = end === undefined ? !word.pending && !isIn(k) && !this.unsure.has(k) : end.type !== 'committed';
      if (isOver) assert.notEqual(notIn, null, `${what} is not in, and the word says nothing of it`);
    }
    if (page.hasSaid) for (const k of standing) this.said.add(k);
    if (notIn === null) return;
    const isSaid = standing.some((k) => this.presses[k]!.mutation === notIn.mutation && (notIn.end.type === 'unknown' || !isIn(k)));
    assert.ok(isSaid, `the word says that ${notIn.mutation} is not in, and it is, or its person was told`);
    if (word.pending) return;
    const landed = [...this.since].find(isIn);
    if (!notIn.someIn) assert.equal(landed, undefined, `press ${landed} is in, and who made it reads that ${notIn.mutation} is not, as if nothing were`);
    else assert.ok(landed !== undefined || ![...this.since].every(isKnown), 'some are in, it says, and none is');
  }
  async rest(): Promise<void> {
    await this.check(null);
    await this.tab.rest();
    this.holds();
    await this.open();
    for (const { request } of this.old.splice(0)) this.tab.record.take(request);
    await settled();
    this.holds();
    assert.ok(!this.tab.line.word.pending, 'a Save has no outcome at rest');
  }
}

/** A life with these moves made, brought to rest: `undefined` where one of them can't be made. */
async function live(moves: readonly Move[], ...of: ConstructorParameters<typeof Life>): Promise<Move[] | undefined> {
  begin();
  const life = new Life(...of);
  await settled();
  for (const move of moves) { if (!life.can().includes(move)) return undefined; await life.make(move); }
  const next = life.can();
  await life.rest();
  return next;
}
const failing = (moves: readonly string[]) => (error: unknown): never => {
  throw new Error(`${(error as Error).message}\n  after: ${moves.join('; ')}`, { cause: error });
};

describe('a page\'s line for one record', () => {
  for (const described of [true, false]) {
    it(`every order of what can meet there, to a depth, each brought to rest${described ? '' : ': pressed before the record is described'}`, async () => {
      const DEPTH = Number(process.env['RECORD_LINE_DEPTH'] ?? 5) - (described ? 0 : 1);
      let orders = 0;
      const walk = async (moves: Move[], tables: number): Promise<void> => {
        const next = await live(moves, 3, described, (k) => k % 2 === tables).catch(failing(moves));
        orders++;
        if (moves.length < DEPTH) for (const move of next ?? []) await walk([...moves, move], tables);
      };
      // Nothing can go wrong before the first press. It is a table's or a button's, and from there they take turns
      for (const tables of [0, 1]) for (const first of ['press add', 'press refuse'] as const) await walk([first], tables);
      console.info(`  ${orders} orders of ${DEPTH} events`);
      assert.ok(orders > 1_000);
    });
  }

  it('random lives past that depth', async () => {
    let seed = 7;
    const random = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let n = 0; n < Number(process.env['RECORD_LINE_LIVES'] ?? 3_000); n++) {
      begin();
      // Any of its presses is a table's
      const tables = Math.floor(random() * 256), life = new Life(8, n % 2 === 0, (k) => ((tables >> k) & 1) === 1), moves: Move[] = [];
      await settled();
      try {
        for (let i = 0; i < 40; i++) {
          const can = life.can(), move = can[Math.floor(random() * can.length)]!;
          moves.push(move);
          await life.make(move);
        }
        await life.rest();
      } catch (error) { failing(moves)(error); }
    }
  });

  /** A tab at rest, whose page has heard where the record is, and what each press of it came to. */
  const tabWith = async (heard = true) => {
    begin();
    const tab = new Tab(), ends: Record<string, SaveEnd> = {};
    if (heard) await tab.answer();
    const press = (mutation: string, check?: Promise<NotInEnd | null>): void => {
      if (!tab.line.word.pending) tab.line.told();
      void tab.line.save({ mutation, args: [], ...(check !== undefined && { check }) }).then((end) => { ends[mutation] = end; });
    };
    return { tab, ends, press };
  };
  const notSaved = (why: 'no_connection' | 'no_reason' | 'others_first' | 'page_left') => variant('not_saved', variant(why, null));
  const raced = (tab: Tab) => (request: Request): MutationsResult => tab.record.take(request, 'raced');

  // Three quick presses: one that lands, one that the record refuses, and one that lands. The refusal stays said.
  const quick = async (requests: 'one' | 'two'): Promise<void> => {
    const { tab, ends, press } = await tabWith(requests === 'two');
    press('add 1'); press('refuse 2'); press('add 3');
    await settled();
    await tab.rest();
    assert.deepEqual(Object.entries(ends).map(([mutation, { type }]) => `${mutation}: ${type}`), ['add 1: committed', 'refuse 2: conflict', 'add 3: committed']);
    assert.deepEqual(tab.sent.filter((n) => n > 0), requests === 'one' ? [3] : [1, 2]);
    assert.deepEqual([tab.word.pending, tab.word.notIn?.mutation, tab.word.notIn?.end.type], [false, 'refuse 2', 'conflict']);
    // Ten minutes of statuses take nothing of it away
    for (let i = 0; i < 60; i++) { await pass(LATE); tab.line.hear({ begun: 'b', count: BigInt(3 + i) }); }
    assert.equal(tab.word.notIn?.mutation, 'refuse 2');
    // The next press that the person makes, having been told, does
    press('add 4');
    await settled();
    assert.equal(tab.word.notIn, null);
    await tab.rest();
    assert.equal(tab.word.notIn, null);
  };
  it('a refused press stays said although a later one lands: all three in one request', () => quick('one'));
  it('a refused press stays said although a later one lands: in two requests', () => quick('two'));

  it('two presses, one of them lost with the connection: the word says that it is not in, and that another is, whichever it was, also in a page that is loaded meanwhile. With both lost it says so of both', async () => {
    for (const isLost of ['the first', 'the second', 'the second, and the page is loaded again', 'both'] as const) {
      const { tab, press } = await tabWith();
      press('add 1');
      await settled();
      if (isLost.startsWith('the second')) { press('add 2'); await tab.answer(); await tab.answer(offline); }
      else { await tab.answer(offline); press('add 2'); }
      if (isLost === 'both') { await tab.answer(); await tab.answer(offline); }
      if (isLost.endsWith('again')) { await tab.reload(); tab.out.splice(0, 2); for (let i = 0; i < 9; i++) { await tab.answer(); await pass(LATE); } }
      await tab.rest();
      const first = isLost.startsWith('the second') ? 2 : 1, end = notSaved(isLost.endsWith('again') ? 'no_reason' : 'no_connection');
      assert.deepEqual([tab.record.rows, tab.word.notIn], [isLost === 'both' ? [] : [`add ${3 - first}`], { mutation: `add ${first}`, end, someIn: isLost !== 'both' }], isLost);
      // The next press is of a person who has been told
      press('add 3');
      await settled();
      await tab.answer(offline);
      await tab.rest();
      assert.deepEqual(tab.word.notIn, { mutation: 'add 3', end: notSaved('no_connection'), someIn: false }, isLost);
    }
  });

  it('a Save that others are before at every try is sent again with its number until its time is over, and then it is closed', async () => {
    const { tab, ends, press } = await tabWith();
    press('add 1');
    await settled();
    for (let i = 0; i < 9; i++) { assert.deepEqual(ends, {}); await pass(LATE); await tab.answer(raced(tab)); }
    assert.equal(tab.out[0]?.request.close, true);
    await tab.answer();
    assert.deepEqual([ends, tab.record.rows], [{ 'add 1': notSaved('others_first') }, []]);
  });

  it('a question about one without an answer fails nothing that waits behind it, and the next answer is believed', async () => {
    const { tab, ends, press } = await tabWith();
    // Three in one request: they wait for the first look
    tab.line.away();
    press('add 1'); press('add 2'); press('add 3');
    await settled();
    await tab.answer();
    for (let i = 0; i < 9; i++) { await pass(LATE); await tab.answer(raced(tab)); }
    // The time of the first is over, and the record is asked about it alone. That is never answered, and the next answer is lost
    assert.deepEqual([tab.out.at(-1)!.request.asks.map(({ first, last }) => [first, last]), tab.out.at(-1)!.request.close], [[[1n, 1n]], true]);
    await pass(LATE);
    assert.deepEqual(ends, {});
    await pass(LATE);
    await tab.answer((request) => { tab.record.take(request); return offline(); });
    await pass(LATE);
    await tab.rest();
    assert.deepEqual([ends['add 1'], ends['add 2']?.type, ends['add 3']?.type], [notSaved('others_first'), 'committed', 'committed']);
    assert.deepEqual(tab.record.rows, ['add 2', 'add 3']);
  });

  it('loaded again while a Save is on its way, the page looks for it and does not close it, until another Save waits or its time is over', async () => {
    for (const then of ['it arrives', 'another Save waits', 'its time is over'] as const) {
      const { tab, press } = await tabWith();
      press('add 1');
      await settled();
      const before = tab.out.slice();
      await tab.reload();
      const leaving = tab.out.find((o) => !before.includes(o) && o.request.saves.length > 0)!;
      const asked = tab.out.at(-1)!.request;
      assert.deepEqual([asked.asks.length, asked.close], [1, false]);
      await tab.answer();
      if (then === 'it arrives') {
        tab.record.take(leaving.request);
        await pass(LATE);
        await tab.rest();
        assert.deepEqual([tab.record.rows, tab.word.notIn], [['add 1'], null]);
        continue;
      }
      if (then === 'another Save waits') {
        void tab.line.save({ mutation: 'add 2', args: [] });
      } else {
        for (let i = 0; i < 8; i++) {
          await pass(LATE);
          assert.equal(tab.out.at(-1)!.request.close, false);
          await tab.answer();
        }
        await pass(LATE);
      }
      await settled();
      assert.equal(tab.out.at(-1)!.request.close, true);
      await tab.rest();
      assert.equal(tab.word.notIn?.mutation, 'add 1');
      tab.record.take(leaving.request);
      assert.ok(!tab.record.rows.includes('add 1'));
    }
  });

  it('loaded again, and once more, the page waits for what was sent as long as if it had been loaded once, and no longer whatever its clock is set to: the record closes it, and a copy lands no more', async () => {
    for (const [clock, sets, waits] of [['is left alone', 0, 50_000], ['is set an hour on', 3_600_000, 0], ['is set back an hour', -3_600_000, WAIT]] as const) {
      const { tab, press } = await tabWith();
      press('add 1');
      await settled();
      const before = tab.out.slice();
      await tab.reload();
      // Its last request is late too, and is on its way from now on
      const leaving = tab.out.find((o) => !before.includes(o) && o.request.saves.length > 0)!;
      for (let i = 0; i < 4; i++) { await tab.answer(); await pass(LATE); }
      assert.deepEqual([tab.word.pending, tab.out.at(-1)!.request.close], [true, false], clock);
      ahead = sets;
      await tab.reload();
      for (let t = 0; t < waits; t += LATE) {
        assert.equal(tab.out.at(-1)!.request.close, false, `${clock}: ${t} ms after the second load`);
        await tab.answer();
        await pass(LATE);
      }
      assert.equal(tab.out.at(-1)!.request.close, true, clock);
      await tab.rest();
      tab.record.take(leaving.request);
      assert.deepEqual([tab.record.rows, tab.word.notIn], [[], { mutation: 'add 1', end: notSaved('no_reason'), someIn: false }], clock);
    }
  });

  it('left before the record has said where it is, a Save is not sent: the page loaded next says that it is not saved, and Back sends it no more', async () => {
    const { tab } = await tabWith(false), given = { mutation: 'add 7', args: [] };
    void tab.line.save(given, { id: 'a' });
    await settled();
    await tab.reload();
    assert.deepEqual([tab.word.notIn?.mutation, tab.word.notIn?.end], ['add 7', notSaved('page_left')]);
    assert.deepEqual(await tab.line.save(given, { id: 'a', before: notKnown }), notSaved('page_left'));
    // Pressed again there, it is in
    tab.line.told();
    void tab.line.save(given);
    await tab.rest();
    assert.deepEqual(tab.record.rows, ['add 7']);
    await tab.back([]);
    await tab.rest();
    assert.deepEqual([tab.wrong, tab.record.rows, tab.word.notIn], [[], ['add 7'], null]);
  });

  it('loaded again, a Save that had ended before its editing session asks for it is said by the word, like one that ends after: one that was never sent, one that the tab does not know, and one that was lost, asked for once that is known', async () => {
    for (const [way, end] of [['never sent', notSaved('page_left')], ['not known to the tab', notKnown], ['lost, and asked for late', notSaved('no_reason')]] as const) {
      const { tab, press } = await tabWith(way !== 'never sent'), given = { mutation: 'add 1', args: [] };
      void tab.line.save(given, { id: 'a' });
      await settled();
      await tab.reload(way === 'not known to the tab');
      // None of what the page before sent arrives
      tab.out.splice(0, tab.out.length - 1);
      await tab.rest();
      // Whatever its person was told of until now
      tab.line.told();
      assert.deepEqual(await tab.line.save(given, { id: 'a', before: notKnown }), end, way);
      const said = { pending: false, noAnswer: false, notIn: { mutation: 'add 1', end, someIn: way === 'not known to the tab' } };
      assert.deepEqual([tab.word, tab.line.word], [said, said], way);
      tab.line.hear(tab.record.heard);
      assert.deepEqual(tab.word, said, `${way}: after the next status`);
      // Pressed again, by one who was told, it is in
      press('add 2');
      await settled();
      await tab.rest();
      assert.deepEqual([tab.record.rows, tab.word.notIn], [['add 2'], null], way);
    }
  });

  it('one that the tab does not know is told "not known" while the record is asked about another, and the page is loaded again: where the other is not in, the word says that one may be', async () => {
    const { tab, press } = await tabWith(), given = { mutation: 'add 1', args: [] };
    void tab.line.save(given, { id: 'a' });
    await settled();
    await tab.answer((request) => { tab.record.take(request); return offline(); });
    await tab.reload(true);
    tab.out.splice(0, tab.out.length - 1);
    await tab.answer();
    press('add 2');
    await settled();
    await tab.answer(offline);
    await tab.reload();
    // Its editing session opens only now
    assert.deepEqual(await tab.line.save(given, { id: 'a', before: notKnown }), notKnown);
    await tab.reload();
    tab.out.splice(0, tab.out.length - 1);
    await tab.rest();
    assert.deepEqual([tab.record.rows, tab.word.notIn], [['add 1'], { mutation: 'add 2', end: notSaved('no_reason'), someIn: true }]);
  });

  // The page before is left with a Save on its way, and its answer comes as Back shows that page again
  it('Back to a page that was left: what the page between kept stands, and what was pressed there is in before what is pressed now, or said', async () => {
    for (const then of ['lost', 'late', 'in time'] as const) {
      const { tab, press } = await tabWith();
      press('add 1');
      await settled();
      await tab.reload();
      const old = tab.out.splice(0, 2);
      assert.deepEqual(old.map(({ request, leaving }) => [request.saves.length, leaving]), [[1, false], [1, true]]);
      tab.record.take(old[0]!.request);
      await tab.answer();
      press('add 58');
      await settled();
      assert.deepEqual(tab.out.at(-1)!.request.saves.map(({ mutation }) => mutation), ['add 58']);
      await tab.back(old, true);
      assert.deepEqual(tab.wrong, []);
      // The requests of the page between: its own, and its last
      const between = tab.out.splice(0, 2);
      if (then === 'in time') tab.record.take(between[1]!.request);
      press('add 59');
      await tab.rest();
      if (then === 'late') tab.record.take(between[0]!.request);
      assert.deepEqual(
        [tab.record.rows, tab.word.notIn],
        then === 'in time' ? [['add 1', 'add 58', 'add 59'], null] : [['add 1', 'add 59'], { mutation: 'add 58', end: notSaved('no_reason'), someIn: true }],
      );
    }
  });

  it('a page that the browser ends with its first Save given up and another behind it: the next page asks about both as one, and a lost answer leaves neither "not known"', async () => {
    const { tab, press } = await tabWith();
    // Two in one request: they wait for the first look
    tab.line.away();
    press('add 1'); press('add 2');
    await settled();
    await tab.answer();
    for (let i = 0; i < 9; i++) { await pass(LATE); await tab.answer(raced(tab)); }
    assert.deepEqual(tab.out.at(-1)!.request.asks.map(({ first, last }) => [first, last]), [[1n, 1n]]);
    Object.assign(tab.line, { leave: () => undefined });
    await tab.reload();
    assert.deepEqual(tab.out.at(-1)!.request.asks.map(({ first, last }) => [first, last]), [[1n, 2n]]);
    // Something is pressed, so the next question closes both, and its answer is lost
    press('add 3');
    await tab.answer();
    await tab.answer((request) => { tab.record.take(request); return offline(); });
    await pass(LATE);
    await tab.rest();
    assert.deepEqual([tab.word.notIn?.end, tab.record.rows], [notSaved('no_reason'), ['add 3']]);
  });

  it('pressed before the record is described, a Save has its place, goes once it is checked, and is sent, kept or said like any other', async () => {
    const pressed = async (heard: boolean) => {
      const at = await tabWith(heard);
      let check!: (refused: NotInEnd | null) => void;
      at.press('add 1', new Promise((ok) => { check = ok; }));
      at.press('add 2');
      await settled();
      return { ...at, check };
    };
    const sent = (tab: Tab): string[][] => tab.out.map(({ request }) => request.saves.map(({ mutation }) => mutation));
    // Nothing goes until it is checked, and what was pressed after it waits
    let { tab, ends, check } = await pressed(true);
    assert.deepEqual([tab.out.length, tab.word.pending], [0, true]);
    check(null);
    await settled();
    assert.deepEqual(sent(tab), [['add 1', 'add 2']]);
    await tab.rest();
    assert.deepEqual(tab.record.rows, ['add 1', 'add 2']);

    // Refused, it is told so, and the one after it goes
    ({ tab, ends, check } = await pressed(true));
    check(variant('invalid', { message: 'no such mutation' }));
    await settled();
    await tab.rest();
    assert.deepEqual([ends['add 1']?.type, ends['add 2']?.type, tab.word.notIn?.mutation, tab.record.rows], ['invalid', 'committed', 'add 1', ['add 2']]);

    // The page is left: both go in its last request
    ({ tab } = await pressed(true));
    tab.line.leave();
    assert.deepEqual([sent(tab), tab.out[0]!.leaving], [[['add 1', 'add 2']], true]);

    // And with nothing heard yet they are kept, for the next page to say
    ({ tab } = await pressed(false));
    await tab.reload();
    assert.deepEqual([tab.word.notIn?.mutation, tab.word.notIn?.end], ['add 1', notSaved('page_left')]);

    // A description that never comes holds them no longer than an answer does, and "no answer yet" is counted from the press
    ({ tab, ends } = await pressed(true));
    await pass(LATE - 1);
    assert.equal(tab.word.noAnswer, false);
    await pass(1);
    assert.equal(tab.word.noAnswer, true);
    for (let t = LATE; t < WAIT; t += LATE) {
      assert.deepEqual(ends, {});
      while (tab.out.length > 0) await tab.answer();
      await pass(LATE);
    }
    await tab.rest();
    assert.deepEqual([ends['add 1'], ends['add 2']?.type], [notSaved('no_connection'), 'committed']);
  });

  it('who may no longer open the record is told so at once, of a Save and of a question: a gateway\'s word ends neither', async () => {
    const said = variant('invalid', { message: NO_ACCESS });
    const { tab, ends, press } = await tabWith();
    press('add 1');
    await settled();
    for (let i = 0; i < 3 && tab.out.length > 0; i++) await tab.answer(() => mayNot);
    assert.deepEqual([ends, now], [{ 'add 1': said }, 0]);
    // The next asks first where the record is, and is refused by that
    tab.line.away();
    press('add 2');
    await settled();
    await tab.answer(() => mayNot);
    assert.deepEqual([ends['add 2'], now], [said, 0]);
    // One whose answer was lost before may be in
    tab.line.hear({ begun: 'b', count: 0n });
    press('add 3');
    await settled();
    await tab.answer((request) => { tab.record.take(request); return offline(); });
    await tab.answer(() => mayNot);
    assert.deepEqual([ends['add 3'], tab.record.rows], [notKnown, ['add 3']]);
    press('add 4');
    await tab.rest();
    assert.deepEqual([ends['add 4']?.type, tab.record.rows], ['committed', ['add 3', 'add 4']]);
    // A gateway says it in no words of e3's
    for (const body of ['<h1>403 Forbidden</h1>', '{"message":"Forbidden"}']) {
      const mutation = `add ${body.length}`;
      press(mutation);
      await settled();
      await tab.answer(() => parseErrorBody(body, 'forbidden', 403));
      assert.ok(!Object.keys(ends).includes(mutation));
      await pass(LATE);
      await tab.rest();
      assert.equal(ends[mutation]?.type, 'not_saved');
    }
  });

  it('access is taken away while a Save is at work, and given back: the next Save goes once the record is asked about that one, also in a page that is loaded again, and no copy of it lands over the next. Nothing more is said of it', async () => {
    for (const [loads, where] of ['in the same page', 'loaded again', 'loaded again twice'].entries()) {
      const { tab, ends, press } = await tabWith(), given = { mutation: 'add 1', args: [] };
      void tab.line.save(given, { id: 'a' }).then((end) => { ends['add 1'] = end; });
      await settled();
      const atWork = tab.out[0]!.request;
      press('add 8');
      await tab.answer(offline);
      await tab.answer(() => mayNot);
      // What waited behind it is told so at once
      assert.deepEqual([ends, tab.word.pending, tab.word.notIn?.end], [{ 'add 1': notKnown, 'add 8': variant('invalid', { message: NO_ACCESS }) }, false, notKnown], where);
      // Nobody waits for it: the record isn't asked again until somebody saves
      const asked = tab.sent.length;
      for (let i = 0; i < 12; i++) await pass(LATE);
      assert.equal(tab.sent.length, asked, where);
      for (let n = 0; n < loads; n++) {
        await tab.reload();
        assert.deepEqual([tab.word.pending, tab.word.notIn], [false, null], where);
        assert.deepEqual(await tab.line.save(given, { id: 'a', before: notKnown }), notKnown, where);
      }
      press('add 2');
      await settled();
      for (let i = 0; i < 4 && (tab.out.at(-1)?.request.asks.length ?? 0) === 0; i++) await tab.answer();
      assert.deepEqual([tab.out.at(-1)?.request.close, tab.out.at(-1)?.request.saves.length], [true, 0], where);
      await tab.rest();
      tab.record.take(atWork);
      assert.deepEqual([ends['add 2']?.type, tab.record.rows, tab.word.notIn], ['committed', ['add 2'], null], where);
    }
  });

  it('over a client, each request goes with the options as they are then, and the last one outlives its page', async () => {
    begin();
    const sent: [string, string | null, boolean][] = [];
    let options: RequestOptions = { token: 'red' };
    const fetch = (async (input: string, init: RequestInit) => {
      const saves = decodeBeast2For(MutationsRequestType)(new Uint8Array(await new Response(init.body).arrayBuffer())).saves.length;
      sent.push([`${new URL(input).pathname}${new URL(input).search} ${saves}`, new Headers(init.headers).get('authorization'), init.keepalive === true]);
      const answer: MutationsResult = { heard: { begun: 'b', count: 0n }, requestBytes: 1_000_000n, asks: [], saves: [], error: none };
      return new Response(encodeBeast2For(ResponseType(MutationsResultType))(variant('success', answer)), { headers: { 'Content-Type': BEAST2_CONTENT_TYPE } });
    }) as typeof globalThis.fetch;
    const line = workspaceRecordLine('http://e3', 'repo', 'ws', 'tools', () => ({ ...options, fetch }), { late: LATE, wait: WAIT });
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    options = { token: 'blue', verbose: true };
    void line.save({ mutation: 'add', args: [] });
    line.leave();
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    const at = '/api/repos/repo/workspaces/ws/records/tools/mutations';
    assert.deepEqual(sent, [[`${at} 0`, 'Bearer red', false], [`${at}?verbose=1 1`, 'Bearer blue', false], [`${at}?verbose=1 1`, 'Bearer blue', true]]);
  });

  it('e3 refuses to say what became of a Save: it is not known, and the next one goes at once. No copy of it lands over that one', async () => {
    const { tab, ends, press } = await tabWith();
    press('add 1');
    await settled();
    const atWork = tab.out[0]!.request;
    await tab.answer(offline);
    await tab.answer(() => refused);
    press('add 2');
    await settled();
    assert.deepEqual([ends, tab.out.at(-1)?.request.asks.length, tab.out.at(-1)?.request.saves.length], [{ 'add 1': notKnown }, 0, 1]);
    await tab.rest();
    tab.record.take(atWork);
    assert.deepEqual(tab.record.rows, ['add 2']);
  });

  it('a Save that others were first at, and that its person then may not send again, is not known: a copy of its first request may still bring it in', async () => {
    const { tab, ends, press } = await tabWith();
    press('add 1');
    await settled();
    const copy = tab.out[0]!.request;
    await tab.answer(raced(tab));
    await pass(LATE);
    await tab.answer(() => mayNot);
    await tab.answer(() => mayNot);
    assert.deepEqual(ends, { 'add 1': notKnown });
    tab.record.take(copy);
    assert.deepEqual(tab.record.rows, ['add 1']);
  });
});
