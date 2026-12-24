/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The hidden pick: what every builder does with a row the rail's narrowing
 * hides that its Search Records lists, or an issue names (#1376, #1398) —
 * which of a source's choices hide the row, asked of e3 through the record's
 * indexes, never worked out in the browser; its line naming them as the rail's
 * `Replaces …` names the choices a pick drops; and a pick of it clearing just
 * them. A builder supplies only what is its own: how its rows are found, which
 * of its sources hide a row in the layout it shows — the Sheet's `rows`
 * source, the Roster's people's, each of the Calendar's event kinds' and,
 * where a view lays resources out, its resource kinds', the Allocation's lanes',
 * requests' and resources', the Schematic's kinds' — what its line names, and
 * how it selects and reveals a row once drawn (`hidden-pick.tsx`' pick).
 *
 * - **A choice alone.** For each choice the index rules let stand alone
 *   (`recordChoiceWhere` from no narrowing), whether the narrowing of that
 *   choice alone holds the row: the record Slice's membership read
 *   (`recordSliceWithin`) over the row's maintained keys. A choice they do not
 *   let stand alone — a trailing field of an index no other index leads, which
 *   the rail offers only once the fields before it are chosen — is asked as the
 *   rail holds it: with the choices before it, the narrowing's leading path
 *   through it. Its own answer is known once every other choice in its
 *   question holds the row; while one of them hides it, it goes with that one.
 * - **What a pick clears.** The choices that hide the row, each cleared as the
 *   rail clears a choice (`recordChoiceWhere` with none), which drops any
 *   choice that cannot stand without one it clears — named beside them — and a
 *   choice that could not be told apart from them. Every other choice stays,
 *   and the narrowing left holds the row: every choice in it holds it. While
 *   e3 has not said, a pick clears every choice of the source; a window a
 *   builder's navigation writes into the source is kept ({@link clearHidden}).
 * - **A row that is not on the page** (#1621). A source's page's scope is no
 *   choice of the viewer's. A row it does not hold — the crew member of
 *   another press's that a run stands on, a draft that left the scope — is
 *   hidden by no choice, and none brings it ({@link hiddenByScope}): its line
 *   says what the row stands on is not on this page, naming no filter, and a
 *   pick clears nothing of that source. A row the builder knows the source
 *   leaves out is such a row at once where the viewer has chosen nothing of
 *   the source, as nothing else can hide it; beside a choice of theirs nothing
 *   is said of it, and a pick clears nothing for it, until e3 has said which
 *   hides it — no filter is named, or cleared, for a row none may hide.
 * - **What it reads.** Only the rows it is asked of — a listing's, by the page
 *   the listing read them from (`askListed`), or rows by their ids, a
 *   source at a time ({@link askHiding}) — each question's membership of all of
 *   them in one request, kept by the source, the record's revision and the
 *   narrowing: a row asked of again reads nothing.
 * - **What hides a row** ({@link hiddenOf}): each source the builder reads as
 *   hiding it but one e3 says holds it, with what e3 said hides it there — and
 *   a box lists its lines again as answers land, or a source's narrowing, or
 *   what else its lines read, moves ({@link useRelist}).
 * - **How it says so** ({@link hiddenLine}): `hidden by the filters` until e3
 *   has said for each source that hides the row; then each choice as the rail
 *   words it (`Status: Ready`, {@link hidingWords}), every source's in the order
 *   given, in the sentence the builder's message table makes of them
 *   ({@link HiddenWords}) — in English, {@link hiddenByText}.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { SortedMap, StringType, compareFor, equalFor, none, printFor, some, type EastTypeValue, type option, type ValueTypeOf } from "@elaraai/east";
import {
    RecordSliceWhereType, recordChoiceWhere, recordPlanIndex, recordSliceBase, recordSliceChoicesOf, recordSliceScoped,
    type RecordSliceBindType, type RecordSliceChoiceType, type RecordSliceEntry, type RecordSliceFieldType, type RecordSliceIndexType, type RecordSlicePaths,
} from "@elaraai/east-ui/internal";
import { useSliceReactivity, useTrackedEvaluation, type Formatters } from "@elaraai/east-ui-components";
import { awaitTracked, recordChoiceLabel, recordSliceBasePage, recordSliceRevision, recordSliceRows, recordSliceWithin } from "@elaraai/east-ui-components/internal";
import { STRING_KEYS, kindKeys, type KindKeys } from "./kind-keys.js";
import { notOnPageText, type HiddenWords } from "./words.js";

type Where = ValueTypeOf<typeof RecordSliceWhereType>;
type Index = ValueTypeOf<RecordSliceIndexType>;
type Bind = ValueTypeOf<RecordSliceBindType>;
type Field = ValueTypeOf<RecordSliceFieldType>;

const printWhere = printFor(RecordSliceWhereType);
const stringEqual = equalFor(StringType);
const compareString = compareFor(StringType);

/**
 * A narrowing without one field's choice: a source's choices but the window a builder's navigation writes into it.
 *
 * @param where - The narrowing
 * @param field - The field left out
 * @returns The narrowing without it
 */
function without(where: Where, field: string): Where {
    return new SortedMap<string, ValueTypeOf<RecordSliceChoiceType>>([...where].filter(([at]) => !stringEqual(at, field)), compareString);
}

/** No narrowing: the record's own rows, in its order. */
const WHOLE_RECORD: Where = new Map();

/** One question the hidden pick asks of a row: whether a narrowing standing for one of the choices holds it. */
export interface HidingQuestion {
    /** The choice it asks of, by its field. */
    readonly field: string;
    /** The narrowing asked: the choice alone, or — one the rail lets stand only after the choices before it — with them. */
    readonly where: Where;
}

/**
 * A narrowing's choices in its index's order: the order the rail holds them
 * in, each after the ones it stands on.
 *
 * @param indexes - The record's indexes, as its source lists them
 * @param where - The narrowing
 * @returns Its fields, in that order
 */
function narrowingOrder(indexes: readonly Index[], where: Where): string[] {
    const index = recordPlanIndex(indexes, where);
    const order = index === undefined ? [] : index.fields.filter((field) => where.has(field));
    for (const field of where.keys()) if (!order.some((f) => stringEqual(f, field))) order.push(field);
    return order;
}

/**
 * The questions that tell which of a narrowing's choices hide a row (see the
 * module docs): each choice alone where the index rules let it stand alone,
 * else with the choices before it, as the rail holds it.
 *
 * @param paths - The record's indexes, as its source lists them, and its page's scope (#1621)
 * @param where - The narrowing
 * @returns One question for each choice, in the narrowing's order
 */
export function hidingQuestions(paths: RecordSlicePaths, where: Where): HidingQuestion[] {
    const order = narrowingOrder(paths.indexes, where);
    return order.map((field, at) => {
        const alone = recordChoiceWhere(paths, WHOLE_RECORD, field, where.get(field)!);
        if (alone !== null) return { field, where: alone };
        // As the rail holds it: after the choices before it — and, where those are no path an index answers, the ones
        // after it too, until they are one.
        for (let end = at + 1; end <= order.length; end++) {
            const path: Where = new Map(order.slice(0, end).map((f) => [f, where.get(f)!] as const));
            if (recordPlanIndex(paths.indexes, path) !== undefined) return { field, where: path };
        }
        return { field, where };
    });
}

/** Which choices hide a row, by their fields, as its questions' answers say. */
export interface HidingVerdict {
    /** The choices that hide it, in the narrowing's order. */
    readonly by: readonly string[];
    /** The choices whose own answer is not known: each asked only beside one that hides the row. */
    readonly unknown: readonly string[];
}

/**
 * Which choices hide a row, from whether each question holds it (see the
 * module docs). A question that holds the row holds it by every choice in it,
 * a narrowing being all of its choices at once; one that does not, asked of a
 * choice alone, says that choice hides it, and asked of a choice with others,
 * says so once every other choice in it holds the row.
 *
 * @param questions - The questions, as {@link hidingQuestions} asks them
 * @param holds - Whether each holds the row, in their order
 * @returns The choices that hide it, and those that cannot be told apart from them; `undefined` when the answers say
 *   nothing hides it, which a row the narrowing hides cannot be: they were read at another revision
 */
export function hidingOf(questions: readonly HidingQuestion[], holds: readonly boolean[]): HidingVerdict | undefined {
    const known = new Map<string, boolean>();
    questions.forEach((q, i) => { if (holds[i]) for (const field of q.where.keys()) known.set(field, true); });
    questions.forEach((q, i) => { if (!holds[i] && q.where.size === 1) known.set(q.field, false); });
    const heldBy = (field: string) => known.get(field) ?? false;
    for (let moved = true; moved;) {
        moved = false;
        questions.forEach((q, i) => {
            if (known.has(q.field) || holds[i]) return;
            if ([...q.where.keys()].every((field) => stringEqual(field, q.field) || heldBy(field))) {
                known.set(q.field, false);
                moved = true;
            }
        });
    }
    const by = questions.filter((q) => known.has(q.field) && !heldBy(q.field)).map((q) => q.field);
    const unknown = questions.filter((q) => !known.has(q.field)).map((q) => q.field);
    // None told apart from the others: each might hide it, so each is named.
    if (by.length === 0) return unknown.length === 0 ? undefined : { by: unknown, unknown: [] };
    return { by, unknown };
}

/** What e3 said hides a row the narrowing hides, and what a pick of it clears (the hidden pick). */
export interface HiddenAnswer {
    /** The choices that hide it, by their fields, in the narrowing's order. */
    readonly by: readonly string[];
    /**
     * The choices a pick clears beside them, by their fields: each one the rail clears with one of them, as it cannot
     * stand without it, or one that could not be told apart from them.
     */
    readonly also: readonly string[];
    /** The narrowing a pick leaves: every other choice. */
    readonly where: Where;
}

/**
 * What a pick of a row clears: the choices that hide it, each cleared as the
 * rail clears a choice — dropping one that cannot stand without it — and any
 * that could not be told apart from them still standing.
 *
 * @param paths - The record's indexes, as its source lists them, and its page's scope (#1621)
 * @param where - The narrowing
 * @param verdict - Which choices hide the row
 * @returns The answer: what hides it, what a pick clears besides, and the narrowing it leaves
 */
export function clearingOf(paths: RecordSlicePaths, where: Where, verdict: HidingVerdict): HiddenAnswer {
    let next: Where = where;
    for (const field of verdict.by) next = recordChoiceWhere(paths, next, field, undefined) ?? next;
    for (const field of verdict.unknown) if (next.has(field)) next = recordChoiceWhere(paths, next, field, undefined) ?? next;
    const left = next;
    const also = narrowingOrder(paths.indexes, where).filter((field) => !verdict.by.some((f) => stringEqual(f, field)) && !left.has(field));
    return { by: verdict.by, also, where: left };
}

/** The choices that hide a row and those a pick clears with them, each as the rail words it — `Status: Ready`. */
export interface HidingWords {
    /** The choices that hide it. */
    readonly filters: readonly string[];
    /** The choices a pick clears with them. */
    readonly also: readonly string[];
}

/**
 * What e3 said hides a row, each choice as the rail words it: its field's
 * label and the choice the narrowing holds of it (`recordChoiceLabel`).
 *
 * @param fields - The source's fields, as its part of the slice lists them
 * @param where - The narrowing the answer was asked of
 * @param answer - What e3 said hides the row
 * @param words - The app's formatters, which word a date or a number of a choice
 * @returns The choices that hide it, and those a pick clears with them
 */
export function hidingWords(fields: readonly Field[], where: Where, answer: HiddenAnswer, words: Formatters): HidingWords {
    const label = (fieldId: string): string => {
        const field = fields.find((f) => stringEqual(f.fieldId, fieldId));
        return field === undefined ? fieldId : recordChoiceLabel(field, where.get(fieldId), words);
    };
    return { filters: answer.by.map(label), also: answer.also.map(label) };
}

// A builder's words for a row the rail's narrowing hides, and their English: pure, in `words.ts`, so a message table
// that says them loads with no DOM.
export { hiddenByText, type HiddenWords } from "./words.js";

/**
 * Whether what hides a row is its page's scope (#1621): the scope's own
 * clause is among what its questions say hides it. No choice of the viewer's
 * hides such a row and none brings it: it is no row of this page, so nothing is
 * named as a filter of it, and a pick clears nothing.
 *
 * @param paths - The record's indexes, as its source lists them, and its page's scope
 * @param verdict - Which of the narrowing's fields hide the row ({@link hidingOf})
 * @returns Whether the page's scope does not hold the row
 */
export function hiddenByScope(paths: RecordSlicePaths, verdict: HidingVerdict): boolean {
    return verdict.by.some((field) => paths.scope.has(field));
}

/** What the narrowing holds of a row it was asked of, and — of one it hides — what e3 said hides it, once it has. */
export type HiddenState =
    /** The narrowing holds it, or the record holds no row by its key: nothing hides it. */
    | { readonly hidden: false }
    /**
     * The narrowing hides it: what does, `undefined` until e3 has said — or where it could not — and whether it is the
     * page's scope that does not hold it (#1621), when no choice hides it and `answer` stays `undefined`.
     */
    | { readonly hidden: true; readonly answer: HiddenAnswer | undefined; readonly offPage: boolean };

const SHOWN: HiddenState = { hidden: false };
const HIDDEN: HiddenState = { hidden: true, answer: undefined, offPage: false };
const OFF_PAGE: HiddenState = { hidden: true, answer: undefined, offPage: true };

/** What the hidden pick has asked and been told, at one source, revision and narrowing. */
interface Asked {
    /** The source, the revision and the narrowing, as one key. */
    readonly key: string;
    /** Each row's state, by its id. */
    readonly states: Map<string, HiddenState>;
    /** The rows asked of, by their ids: each asked once. */
    readonly asked: Set<string>;
}

/** What {@link useHiddenRows} asks e3 through. */
export interface HiddenRowsInput {
    /** Who asks, as its console names it when a read fails: `Sheet`, `Allocation`. */
    readonly name: string;
    /** The source's part of the slice; `undefined` while nothing narrows its rows. */
    readonly part: Bind | undefined;
    /** Its narrowing. */
    readonly where: Where | undefined;
    /** The record's revision the builder reads at: what the answers are kept by, with the source and the narrowing. */
    readonly revision: string | undefined;
    /** Its rows' keys (#1549): a row's id is its key's text, read back at the record's key type — an id no key prints as names none. */
    readonly keys: KindKeys;
}

/** The hidden pick's reads, and what they have been told. */
export interface HiddenRows {
    /**
     * Asks which choices hide the rows a listing of the rows the page holds of the record — the record's own, or its
     * scope's (#1621) — holds from its row `from` that the narrowing hides: the key search's lines. Their rows are those
     * the listing read, so nothing is read again for them.
     *
     * @param from - The listing's first row, among the page's rows
     * @param ids - Each listed row's id, in order
     * @param held - Whether the narrowing holds each, as the listing read it
     */
    askListed(from: number, ids: readonly string[], held: readonly boolean[]): void;
    /**
     * Asks of some rows by their ids — an issue's, or the rows the key search's lines stand on — whether the narrowing
     * hides them, and which choices hide those it does: their rows read by their keys in one request, which the narrowing
     * holds in one more — none more where the builder knows already that it hides them all, as the source's shown keys
     * have said.
     *
     * @param ids - The rows' ids
     * @param hidden - Whether the narrowing is known to hide every one of them
     */
    askIds(ids: readonly string[], hidden?: boolean): void;
    /**
     * What is known of a row at the revision and the narrowing now.
     *
     * @param id - The row's id
     * @returns Its state; `undefined` while it has not been asked of, or is being asked whether the narrowing hides it
     */
    stateOf(id: string): HiddenState | undefined;
    /** Moves as answers land. */
    readonly version: number;
}

/**
 * Reads which of a source's choices hide the rows its narrowing hides, for
 * the rows a builder is asked to say so of — see the module docs.
 *
 * @param input - Who asks, the source's part, its narrowing, the record's revision, and its rows' keys
 * @returns The reads and what they have been told
 */
export function useHiddenRows(input: HiddenRowsInput): HiddenRows {
    const [version, setVersion] = useState(0);
    const latest = useRef(input);
    latest.current = input;
    const held = useRef<Asked>({ key: "", states: new Map(), asked: new Set() });

    /**
     * What is asked and known at the source, the revision and the narrowing now — none kept from another, a source in
     * this one's place among them — or `undefined` while any is not known.
     */
    const now = useCallback((): Asked | undefined => {
        const { part, where, revision } = latest.current;
        if (part === undefined || where === undefined || revision === undefined) return undefined;
        const key = `${part.key}\u0000${revision}\u0000${printWhere(where)}`;
        if (!stringEqual(held.current.key, key)) held.current = { key, states: new Map(), asked: new Set() };
        return held.current;
    }, []);

    /**
     * Asks every question of some rows the narrowing hides, each one request holding all of them, and keeps what each
     * row's answers say hides it — at the revision and the narrowing asked at, while they stand.
     */
    const answer = useCallback((at: Asked, ids: readonly string[], rows: readonly { key: unknown; row: unknown }[]) => {
        const { part, where, name } = latest.current;
        if (part === undefined || where === undefined) return;
        const paths = part.config;
        const questions = hidingQuestions(paths, where);
        void awaitTracked(() => {
            // Every question asked in one turn, so its reads go together.
            const asked = questions.map((q) => recordSliceWithin(part, q.where, rows));
            const answers: boolean[][] = [];
            for (const a of asked) {
                if (a.type === "none") return none;
                answers.push(a.value);
            }
            return some(answers);
        }).then((answers) => {
            if (!Object.is(now(), at)) return;
            ids.forEach((id, j) => {
                const verdict = hidingOf(questions, answers.map((a) => a[j]!));
                // A row its page's scope does not hold is no row of this page: no choice hides it, and a pick clears none.
                at.states.set(id, verdict !== undefined && hiddenByScope(paths, verdict) ? OFF_PAGE
                    : { hidden: true, answer: verdict === undefined ? undefined : clearingOf(paths, where, verdict), offPage: false });
            });
            setVersion((v) => v + 1);
        }, (error: unknown) => {
            // Not told: each line goes on saying the filters hide the row, and a pick of it clears every one.
            console.error(`[${name}] could not read which filters hide a row:`, error);
        });
    }, [now]);

    const askListed = useCallback((from: number, ids: readonly string[], holds: readonly boolean[]) => {
        const at = now();
        const { part, keys, name } = latest.current;
        if (at === undefined || part === undefined) return;
        const asking: number[] = [];
        ids.forEach((id, i) => {
            if (holds[i]) { if (!at.states.has(id)) at.states.set(id, SHOWN); return; }
            if (!at.states.has(id)) at.states.set(id, HIDDEN);
            if (at.asked.has(id)) return;
            at.asked.add(id);
            asking.push(i);
        });
        if (asking.length === 0) return;
        // Their rows as the record holds them: the page of the page's rows the listing read them from, held already.
        void awaitTracked(() => recordSliceBasePage(part, BigInt(from), BigInt(ids.length))).then((page) => {
            if (!Object.is(now(), at)) return;
            const entries = page as readonly RecordSliceEntry[];
            const rows = asking.map((i) => {
                const entry = entries[i];
                if (entry === undefined || entry.row?.type !== "some" || !stringEqual(keys.textOf(entry.key), ids[i]!)) {
                    throw new Error("The record's rows moved while they were listed");
                }
                return { key: entry.key, row: entry.row.value };
            });
            answer(at, asking.map((i) => ids[i]!), rows);
        }).catch((error: unknown) => {
            console.error(`[${name}] could not read the listed rows the filters hide:`, error);
        });
    }, [now, answer]);

    const askIds = useCallback((ids: readonly string[], hidden = false) => {
        const at = now();
        const { part, where, keys, name } = latest.current;
        if (at === undefined || part === undefined || where === undefined) return;
        // On a scoped page (#1621) a row the narrowing hides may be one the page does not hold: with no choice of the
        // viewer's it is — nothing else can hide it — and beside one, nothing is said of it until e3 has said which.
        const scoped = recordSliceScoped(part), chosen = recordSliceChoicesOf(part, where).size > 0;
        const hiddenState = (): HiddenState | undefined => (!scoped ? HIDDEN : chosen ? undefined : OFF_PAGE);
        const asking: { id: string; key: unknown }[] = [];
        for (const id of ids) {
            // Known hidden, a row says so at once — `hidden by the filters` — while e3 is asked which choices hide it.
            const known = hidden && !at.states.has(id) ? hiddenState() : undefined;
            if (known !== undefined) at.states.set(id, known);
            if (at.asked.has(id)) continue;
            at.asked.add(id);
            const key = keys.keyOf(id);
            if (key !== undefined) asking.push({ id, key });
        }
        if (asking.length === 0) return;
        void awaitTracked(() => {
            // Their rows as the record holds them, by their keys in one request, and which of them the narrowing holds in
            // one more — unless it is known to hide them all.
            const rows = recordSliceRows(part, asking.map(({ key }) => key));
            if (rows.type === "none") return none;
            const stored = asking.flatMap(({ id, key }, i) => {
                const row = rows.value[i]!;
                return row.type === "some" ? [{ id, key, row: row.value }] : [];
            });
            if (hidden) return some({ stored, inside: stored.map(() => false) });
            const inside = stored.length === 0 ? some<boolean[]>([]) : recordSliceWithin(part, where, stored.map(({ key, row }) => ({ key, row })));
            return inside.type === "none" ? none : some({ stored, inside: inside.value });
        }).then(({ stored, inside }) => {
            if (!Object.is(now(), at)) return;
            // A key the record holds no row by is a new row's: the builder draws it among the rows, and nothing hides it.
            for (const { id } of asking) at.states.set(id, SHOWN);
            const hidden = stored.filter((_row, i) => !inside[i]);
            for (const { id } of hidden) {
                const state = hiddenState();
                if (state === undefined) at.states.delete(id); else at.states.set(id, state);
            }
            setVersion((v) => v + 1);
            // Which choices hide them, where one may: a row off a page whose viewer has chosen nothing is said so already.
            if (hidden.length > 0 && hiddenState() !== OFF_PAGE) answer(at, hidden.map(({ id }) => id), hidden.map(({ key, row }) => ({ key, row })));
        }, (error: unknown) => {
            console.error(`[${name}] could not read whether the filters hide the rows asked of:`, error);
        });
    }, [now, answer]);

    const stateOf = useCallback((id: string): HiddenState | undefined => now()?.states.get(id), [now]);
    return useMemo(() => ({ askListed, askIds, stateOf, version }), [askListed, askIds, stateOf, version]);
}

/**
 * The revision a source's record is read at, tracked: what a builder that
 * reads the record through its part — not through a lens of its own — keeps
 * its hidden pick's answers by.
 *
 * @param part - The source's part of the slice; `undefined` with none
 * @returns Its revision; `undefined` while it is not known, or with no part
 */
export function usePartRevision(part: Bind | undefined): string | undefined {
    const read = useCallback((): option<string> => (part === undefined ? none : recordSliceRevision(part)), [part]);
    const { result } = useTrackedEvaluation(read);
    return result.ok && result.value.type === "some" ? result.value.value : undefined;
}

/** The hidden pick over one source: what it asks and is told, the source's part, its narrowing and the window it keeps. */
export interface SourceHidden {
    /** The pick's reads, and what they have been told. */
    readonly rows: HiddenRows;
    /** The source's part of the slice; `undefined` with none. */
    readonly part: Bind | undefined;
    /** Its narrowing now — but the window a builder's navigation writes into it; `undefined` with no part. */
    readonly where: Where | undefined;
    /**
     * The field of its narrowing a builder's navigation writes — the Calendar's event kinds' range, their window — which
     * hides no row: left out of what is asked, and kept as a pick clears ({@link clearHidden}); `undefined` with none.
     */
    readonly window: string | undefined;
    /**
     * Whether it can ask e3 now — its part, its narrowing and its record's revision known. The pick is another object once
     * it can, so what asks of it as it renders asks again then.
     */
    readonly ready: boolean;
}

/** What {@link useHidden} reads a source's rows through: {@link useHiddenRows}' input, and the window the builder keeps. */
export interface SourceHiddenInput extends HiddenRowsInput {
    /** The field of the source's narrowing the builder's own navigation writes, which hides no row; none by default. */
    readonly window?: string | undefined;
}

/**
 * The hidden pick over one source, as the builder reads the source's rows —
 * the Sheet's `rows` source through its lens, at the lens's revision, its rows
 * keyed by its record's key type ({@link useSourceHidden} for a source read
 * through its part).
 *
 * @param input - Who asks, the source's part, its narrowing, the record's revision, its rows' keys and its window
 * @returns The pick, the same object while what it has been told, its narrowing and its readiness hold
 */
export function useHidden(input: SourceHiddenInput): SourceHidden {
    const rows = useHiddenRows(input);
    const { part, where, revision, window } = input;
    const ready = part !== undefined && where !== undefined && revision !== undefined;
    return useMemo(() => ({ rows, part, where, window, ready }), [rows, part, where, window, ready]);
}

/**
 * The hidden pick over one source of a builder's `Slice.bindRecords`, read
 * through its part — never through a lens of its own, as the Sheet's is — its
 * rows by their ids, each its key's text (#1549): by String, a row's id its
 * key, as `recordSources` binds every source but the Flowchart's and the
 * Schematic's, whose records may be keyed by any type, each id read back at it.
 * Its narrowing followed as a choice moves it, the same object while its
 * choices hold, its answers kept by its record's revision: the Allocation's
 * lanes, resources and requests, the Roster's people, each of the Calendar's
 * event and resource kinds, and the Flowchart's and the Schematic's kinds
 * (`hidden-pick.tsx`' `HideSources`).
 *
 * @param name - Who asks, as its console names it when a read fails
 * @param part - The source's part of the slice; `undefined` with none
 * @param window - The field of its narrowing the builder's own navigation writes — the Calendar's event kinds' range,
 *   their window — which hides no row: left out of what is asked, and kept as a pick clears ({@link clearHidden})
 * @param keyType - Its record's key type, which a row's id is read back at; String by default
 * @returns The pick
 */
export function useSourceHidden(name: string, part: Bind | undefined, window?: string, keyType?: EastTypeValue): SourceHidden {
    const keys = keyType === undefined ? STRING_KEYS : kindKeys(keyType);
    // Its narrowing, read again as a choice moves it.
    const moved = useSliceReactivity(part?.key);
    const read = useMemo(() => {
        const where = part?.read().where;
        return where === undefined || window === undefined ? where : without(where, window);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- a choice moves `moved`, which the part's `read()` follows
    }, [part, moved, window]);
    // The same narrowing while its choices hold: a step of the window alone moves none of it.
    const text = read === undefined ? undefined : printWhere(read);
    const kept = useRef<{ readonly text: string | undefined; readonly where: Where | undefined } | undefined>(undefined);
    const was = kept.current?.text;
    const holds = kept.current !== undefined && (was === undefined || text === undefined ? was === text : stringEqual(was, text));
    if (!holds) kept.current = { text, where: read };
    const where = kept.current!.where;
    return useHidden({ name, part, where, revision: usePartRevision(part), keys, window });
}

/**
 * Clears the choices that hide a row, as the rail clears a choice: those e3
 * named — and what goes with them — else, while it has not said, every choice
 * of the source; the source's narrowing written once, a write of the rail like
 * a chip's. A window the builder's navigation writes into the source is kept.
 *
 * @param part - The source's part of the slice
 * @param answer - What e3 said hides the row; `undefined` while it has not
 * @param window - The field of the narrowing that holds the builder's window ({@link useSourceHidden}): kept as it is
 */
export function clearHiding(part: Bind, answer: HiddenAnswer | undefined, window?: string): void {
    const state = part.read();
    const held = window === undefined ? undefined : state.where.get(window);
    if (window === undefined || held === undefined) {
        part.write({ ...state, where: answer?.where ?? WHOLE_RECORD, preset: none });
        return;
    }
    const left = new SortedMap<string, ValueTypeOf<RecordSliceChoiceType>>([...(answer?.where ?? WHOLE_RECORD)], compareString);
    left.set(window, held);
    part.write({ ...state, where: left, preset: none });
}

/**
 * A source a builder reads as hiding a row — as the layout it shows draws the row: the source's hidden pick, and the
 * source's row the row stands on, by its id — the row itself, or the lane a booking stands in, the resource an event is drawn
 * on.
 */
export interface RowHiding {
    /** The source's hidden pick. */
    readonly pick: SourceHidden;
    /** The source's row the row stands on, by its id. */
    readonly id: string;
    /**
     * What the row stands on there, as running text names it — a resource kind's name, a lane — said where the source's
     * page does not hold it (#1621): `its crew is not on this page`; none for the row itself.
     */
    readonly what?: string | undefined;
    /**
     * Whether the builder knows the source's page does not hold the row (#1621) — a draft that left its page's scope,
     * whose stored row the source's reads say it holds: said so, and nothing of the source cleared, whatever its pick
     * has been told of the stored row.
     */
    readonly offPage?: boolean | undefined;
}

/** A source that hides a row, as a pick clears it: its hidden pick, and what e3 said hides the row there. */
export interface SourceHiding {
    /** The source's hidden pick. */
    readonly pick: SourceHidden;
    /** What e3 said hides the source's row; `undefined` until it has — or where it could not — when a pick clears every choice of the source. */
    readonly answer: HiddenAnswer | undefined;
    /**
     * Whether it is the source's page's scope that does not hold its row (#1621): no choice hides it, so a pick clears
     * nothing of the source, and its line says the row is not on this page.
     */
    readonly offPage?: boolean | undefined;
    /** What the row stands on there, as its line names it ({@link RowHiding.what}). */
    readonly what?: string | undefined;
}

/** A source that hides a row: the source's row the row stands on, and what e3 said hides that. */
export interface RowHidden extends RowHiding, SourceHiding {}

/**
 * What hides a row, as far as e3 has said: each source the builder reads as hiding it — but one e3 says holds the
 * source's row, the builder's reading of what the source shows catching up — with what e3 said hides it there.
 *
 * @param hidings - The sources the builder reads as hiding the row, in the order its line names them
 * @returns Those that hide it; `undefined` where none does
 */
export function hiddenOf(hidings: readonly RowHiding[]): readonly RowHidden[] | undefined {
    const hidden = hidings.flatMap((hiding): RowHidden[] => {
        // Known off the page — a draft that left the scope (#1621) — whatever the pick was told of its stored row.
        if (hiding.offPage === true) return [{ ...hiding, answer: undefined, offPage: true }];
        const state = hiding.pick.rows.stateOf(hiding.id);
        if (state !== undefined && !state.hidden) return [];
        // On a scoped page (#1621) a row not told of yet may be one the page does not hold: nothing is said of it, nor
        // cleared, until e3 has said which hides it ({@link HiddenRows.askIds}).
        if (state === undefined && hiding.pick.part !== undefined && recordSliceScoped(hiding.pick.part)) return [];
        return [{ ...hiding, answer: state?.hidden === true ? state.answer : undefined, offPage: state?.hidden === true && state.offPage }];
    });
    return hidden.length === 0 ? undefined : hidden;
}

/** Why a row a builder names is not shown (#1621): its source's page's scope does not hold it, or a choice of the viewer's hides it. */
export type HiddenWhy = "page" | "filters";

/**
 * Why a row a builder names on its own — a focus, a fit it ranks — is not shown, as far as e3 has said ({@link hiddenOf}):
 * `page` where its source's page's scope does not hold it, which no filter hides and none brings; `filters` where a
 * choice of the viewer's hides it. Nothing is said of a row its source shows, nor, on a scoped page, of one not told of
 * yet ({@link askHiding}), which may be either.
 *
 * @param hiding - The row's source's hidden pick, and the row by its id
 * @returns Why; `undefined` for a row shown, or one of which nothing is known yet
 */
export function hiddenWhy(hiding: RowHiding): HiddenWhy | undefined {
    const hidden = hiddenOf([hiding]);
    if (hidden === undefined) return undefined;
    return hidden.some((source) => source.offPage === true) ? "page" : "filters";
}

/** A row a builder lists, as {@link draftsOffPage} asks of it: its source's hidden pick, its id, and its row as drafted. */
export interface DraftedRow {
    /** Its source's hidden pick; none for a source with none, whose rows nothing hides. */
    readonly pick: SourceHidden | undefined;
    /** Its id: its key's text. */
    readonly id: string;
    /** Its row with its draft in place — beast2 of its record's row type; `undefined` for a row with no draft. */
    readonly drafted: Uint8Array | undefined;
}

/**
 * Which of some rows a draft took off their source's page (#1621): each drafted row of a source whose page holds a
 * scope, its row as drafted asked of the scope (the source's `containsRow`, one read each) — a draft that leaves the
 * scope stays and saves, and is no row of the page meanwhile, whatever the reads of its stored row say. A source with
 * no scope, and a row with no draft, ask nothing.
 *
 * @param rows - The rows, in order
 * @returns For each row, its source as hiding it off the page ({@link RowHiding.offPage}), or nothing
 */
export async function draftsOffPage(rows: readonly DraftedRow[]): Promise<RowHiding[][]> {
    return Promise.all(rows.map(async ({ pick, id, drafted }): Promise<RowHiding[]> => {
        const part = pick?.part;
        if (pick === undefined || part === undefined || drafted === undefined || !recordSliceScoped(part)) return [];
        const held = await awaitTracked(() => part.containsRow(recordSliceBase(part), id, drafted));
        return held ? [] : [{ pick, id, offPage: true }];
    }));
}

/**
 * Asks e3 which choices hide some rows the narrowing hides — the rows a list shows, or an issue names — a source at a
 * time: each source's rows the hidings stand on, each once, in one ask of the source (`askIds`). Nothing a source has
 * been asked at its revision and narrowing is asked again.
 *
 * @param hidings - The sources the builder reads as hiding the rows, each with the source's row a row stands on
 * @param known - Whether the builder knows already that each source hides its rows — as the source's shown keys, or its
 *   rows' membership, have said — so each row's line says so at once, while e3 is asked which choices hide it
 */
export function askHiding(hidings: readonly RowHiding[], known: boolean): void {
    const asked = new Map<HiddenRows, Set<string>>();
    for (const { pick, id } of hidings) {
        const ids = asked.get(pick.rows) ?? new Set<string>();
        ids.add(id);
        asked.set(pick.rows, ids);
    }
    for (const [rows, ids] of asked) rows.askIds([...ids], known);
}

/**
 * Clears what hides a row, as the rail clears a choice — each source's choices e3 named and what goes with them, else,
 * while it has not said, every choice of the source; each source's window kept — one write of the rail a source. A
 * source whose narrowing holds no choice of the viewer's — its page's scope is none (#1621) — hides nothing: nothing of
 * it is written. Nor is anything of a source whose page's scope does not hold the row: no choice of the viewer's hides
 * it there, and none brings it.
 *
 * @param hidden - Each source that hides the row, and what e3 said hides it there
 * @throws {Error} Where a source's narrowing could not be written: the sources before it are cleared
 */
export function clearHidden(hidden: readonly SourceHiding[]): void {
    for (const { pick, answer, offPage } of hidden) {
        if (offPage === true || pick.part === undefined || pick.where === undefined || recordSliceChoicesOf(pick.part, pick.where).size === 0) continue;
        clearHiding(pick.part, answer, pick.window);
    }
}

/**
 * What a row's line says of what hides it: that the filters do, until e3 has said for each source that hides it; then
 * the choices that do, every source's in the order given, each as the rail words it, in the builder's words. A source
 * whose page's scope does not hold the row (#1621) names no filter: the line says what the row stands on there is not on
 * this page, after what the viewer's choices hide of it elsewhere.
 *
 * @param hidden - Each source that hides the row, and what e3 said hides it there: one at least
 * @param formatters - The app's formatters, which word a date or a number of a choice
 * @param words - The builder's words for it
 * @returns The words
 */
export function hiddenLine(hidden: readonly SourceHiding[], formatters: Formatters, words: HiddenWords): string {
    const off = hidden.filter((source) => source.offPage === true);
    const by = hidden.filter((source) => source.offPage !== true);
    const chosen = by.length === 0 ? undefined : hiddenByChoices(by, formatters, words);
    if (off.length === 0) return chosen ?? words.hiddenByFilters();
    // What it stands on that the page does not hold, each named once, in the order given.
    const what = off.flatMap((source) => (source.what === undefined ? [] : [source.what])).filter((name, i, all) => all.findIndex((other) => stringEqual(other, name)) === i);
    return words.notOnPage === undefined ? notOnPageText(what, chosen) : words.notOnPage({ what, hidden: chosen });
}

/** What a row's line says of the sources whose choices hide it ({@link hiddenLine}). */
function hiddenByChoices(hidden: readonly SourceHiding[], formatters: Formatters, words: HiddenWords): string {
    const said: HidingWords[] = [];
    for (const { pick, answer } of hidden) {
        if (answer === undefined || pick.part === undefined) return words.hiddenByFilters();
        said.push(hidingWords(pick.part.config.fields, pick.where ?? WHOLE_RECORD, answer, formatters));
    }
    return words.hiddenBy({ filters: said.flatMap((w) => w.filters), also: said.flatMap((w) => w.also) });
}

/** Nothing else a box's lines read. */
const NOTHING_ELSE: readonly unknown[] = [];

/**
 * A count that moves each time one of some values is another object than it was, or their number moves.
 *
 * @param values - The values
 * @returns The count: 0 at first
 */
export function useMoves(values: readonly unknown[]): number {
    const seen = useRef<{ readonly values: readonly unknown[]; readonly moves: number } | undefined>(undefined);
    const was = seen.current;
    if (was === undefined) seen.current = { values, moves: 0 };
    else if (was.values.length !== values.length || was.values.some((value, i) => !Object.is(value, values[i]))) seen.current = { values, moves: was.moves + 1 };
    return seen.current!.moves;
}

/**
 * What a key search's box lists its lines again by (`relist`): it moves as what the lines say of a row could — e3
 * saying which choices hide a row, a source's narrowing, a source coming to ask — each pick another object then — and as
 * whatever else the builder's lines read moves: what a source shows, the layout.
 *
 * @param picks - The hidden picks the lines read
 * @param also - What else they read, each another object as it moves
 * @returns The count
 */
export function useRelist(picks: readonly SourceHidden[], also: readonly unknown[] = NOTHING_ELSE): number {
    return useMoves([...picks, ...also]);
}
