/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How a conflict reads to a person — the conflicts popover's words for one
 * (merge.ts): which entry, where in it, and each side's value there, in plain
 * words. Yes or No; a number or a date in the reader's locale, a date with its
 * time of day where it has one; text as it is; a choice by its name, then its
 * details; a list or a map by its size; absence said in words. Where two of
 * the three — Yours, Theirs and what both began from — would read the same —
 * numbers alike to the digits shown — all three are written in full, so they
 * read apart. A function has no fuller form than its type, so two of them
 * read alike. A range with a time of day in any of the three is written with
 * it in all: its date once where it falls in one day, and a moment, its two
 * ends the same, once.
 *
 * A list of more than three parts reads the first three, then how many more
 * there are; whole, as Show all opens it, every one.
 *
 * A collection may have words of its own for a value ({@link
 * ConflictValueWords}) — a date as its column writes it, a lane by its label.
 * They are asked over the value itself, at its place in the entry's draft, and
 * never of a field its draft holds no value for; and what is written in full
 * is written as the card reads it, a collection's words having no fuller form
 * to tell two values apart.
 *
 * A conflict of a whole entry — one side removed it while the other changed
 * it, or both added it — reads as what was changed, never the entry's first
 * fields: the side that holds the entry, each field it changed (`Hours: 450`,
 * the first three, then how many more) against `Removed`, with what
 * those fields began as; both added, the fields the two hold otherwise. A
 * field whose two readings are alike is written in full in both.
 *
 * @packageDocumentation
 */
import { DateTimeType, StringType, equalFor, none, parseFor, printFor, toEastTypeValue, unchangedFor, type EastType, type PatchPath, type PatchPathSegment, type option, type variant } from "@elaraai/east";
import { isDraftField } from "./merge.js";
import { sentenceOf, type EditingWords } from "./messages.js";
import type { ConflictRange, ConflictTogether } from "./session.js";

const textEqual = equalFor(StringType);
const instantEqual = equalFor(DateTimeType);

/** Whether any two of the texts read the same. */
function anyAlike(texts: readonly string[]): boolean {
    return texts.some((text, i) => texts.slice(i + 1).some((other) => textEqual(text, other)));
}

/** Whether an instant has a time of day: one at midnight is its day, as a board of days holds one. */
const hasTime = (at: Date): boolean => at.getTime() % 86_400_000 !== 0;

/** Two instants as a range written in full: a moment once, and the date once where both fall in one day — `Oct 1, 2026, 11:15 – 16:15`. */
function fullRange(from: Date, to: Date, words: EditingWords): string {
    if (instantEqual(from, to)) return words.dateTime(from);
    return textEqual(words.date(from), words.date(to)) ? `${words.dateTime(from)} – ${words.time(to)}` : `${words.dateTime(from)} – ${words.dateTime(to)}`;
}

/**
 * How a value reads in its row: numbers, dates and ids in mono, tabular;
 * text in the body face, two lines then Show all; absence — removed, cleared,
 * empty — in words, in the absent style.
 */
export type ValueForm = "mono" | "text" | "absent";

/** One conflict, as a person reads it. */
export interface ConflictView {
    /** The entry, by its key in words, else its id: its name where the collection gives none. */
    readonly name: string;
    /** The steps from the entry down to the part's own label, in words — `Crew 1`: what follows the entry's name. A field a key or an item names goes, the key or the item saying which. */
    readonly path: readonly string[];
    /** The part's own label, a step at a time — `Hours`, then `Nov 9, 2026`: its field and every step under it; none for the entry itself. */
    readonly label: readonly string[];
    /** The draft's value there. */
    readonly yours: string;
    /** The source's value there. */
    readonly theirs: string;
    /** How the draft's value reads ({@link ValueForm}). */
    readonly yoursForm: ValueForm;
    /** How the source's value reads. */
    readonly theirsForm: ValueForm;
    /** What both began from there; `undefined` where neither held the part. */
    readonly was: string | undefined;
}

/**
 * A collection's own words for the value at a part — a lane's label where a
 * step holds the lane's key, a date as its column writes it — or `undefined`
 * to read it as a card does by default. `at` is the value's place in the
 * entry's draft — a field's own value is under its draft's `value` case — and
 * `type` the type the value has there. A key of a map that is part of a value
 * of several fields ({@link valueViewOf}) is asked for at the map's place.
 */
export type ConflictValueWords = (at: PatchPath, value: unknown, type: EastType | undefined) => string | undefined;

/** A conflict's three values, each the whole entry's draft — present or absent — and where it is. */
export interface ConflictValues {
    /** The entry's id. */
    readonly id: string;
    /** A keyed source's key; `undefined` for an Array source's entry. */
    readonly key: unknown;
    /** A keyed source's key type; `undefined` for an Array source. */
    readonly keyType: EastType | undefined;
    /** The steps from the entry to the part (`ConflictPoint.at`). */
    readonly at: PatchPath;
    /** What both began from. */
    readonly was: option<unknown>;
    /** The draft. */
    readonly draft: option<unknown>;
    /** The source's value. */
    readonly source: option<unknown>;
}

/** How many of a value's parts a side reads before it says how many more there are. */
const MOST_READ = 3;

/** Some texts, every one (`all`) or the first few, then how many more there are — `K-101 6 · K-102 6 · K-109 6 · … and 1 more`. */
function listOf(texts: readonly string[], words: EditingWords, all: boolean): string {
    const more = all ? 0 : texts.length - MOST_READ;
    return more <= 0 ? texts.join(" · ") : [...texts.slice(0, MOST_READ), words.m.conflictMore({ count: words.number(more) })].join(" · ");
}

/** A step down to a part, in words: a field's, an item's or a key's, or a choice's. */
interface Step { readonly kind: "field" | "item" | "choice"; readonly words: string }

/** Whether a type is an option: none, or some value — a wrapper of its value, no step a person reads. */
function isOption(type: EastType): boolean {
    return type.type === "Variant" && Object.keys(type.cases).length === 2 && "none" in type.cases && "some" in type.cases;
}

/** A part of a draft: its type there, and its value — `undefined` for none. */
interface Part { readonly type: EastType | undefined; readonly value: { readonly held: unknown } | undefined }

/** Whether two sides hold the same at a part, a function by its program and what it captured. */
function samePart(a: Part, b: Part): boolean {
    if (a.value === undefined || b.value === undefined || a.type === undefined) return a.value === undefined && b.value === undefined;
    return Object.is(a.type, b.type) && unchangedFor(toEastTypeValue(a.type))(a.value.held, b.value.held);
}

/**
 * The part of an entry's draft a conflict is at, walking its steps with the
 * draft's type; each step in words beside it.
 *
 * @param draftType - The entry's draft type
 * @param value - The entry's draft, present or absent
 * @param at - The steps
 * @param words - The words
 * @returns The part, and the steps in words
 */
function walk(draftType: EastType, value: option<unknown>, at: PatchPath, words: EditingWords): { part: Part; steps: Step[] } {
    let type: EastType | undefined = draftType;
    let held: { held: unknown } | undefined = value.type === "some" ? { held: value.value } : undefined;
    const steps: Step[] = [];
    for (const segment of at) {
        switch (segment.kind) {
            case "field": {
                steps.push({ kind: "field", words: words.m.conflictField({ field: segment.name }) });
                const next: EastType | undefined = type?.type === "Struct" ? type.fields[segment.name] : undefined;
                held = held === undefined || next === undefined ? undefined : { held: (held.held as Record<string, unknown>)[segment.name] };
                type = next;
                break;
            }
            case "index": {
                steps.push({ kind: "item", words: words.m.conflictItem({ n: Number(segment.index) + 1, count: words.number(Number(segment.index) + 1) }) });
                const items = type?.type === "Array" && held !== undefined ? held.held as readonly unknown[] : undefined;
                const index = Number(segment.index);
                held = items !== undefined && index < items.length ? { held: items[index] } : undefined;
                type = type?.type === "Array" ? type.value : undefined;
                break;
            }
            case "key": {
                const keyType: EastType | undefined = type?.type === "Dict" ? type.key : undefined;
                const read = keyType === undefined ? undefined : parseFor(toEastTypeValue(keyType))(segment.key);
                const key = read !== undefined && read.success ? read.value : undefined;
                steps.push({ kind: "item", words: key === undefined || keyType === undefined ? segment.key : describe(keyType, { held: key }, words, false) });
                let found: { held: unknown } | undefined;
                if (held !== undefined && keyType !== undefined && key !== undefined) {
                    // A key read back from its printing is found by East's own equality, as the map holds it.
                    const same = equalFor(toEastTypeValue(keyType));
                    for (const [k, v] of held.held as ReadonlyMap<unknown, unknown>) if (same(k, key)) { found = { held: v }; break; }
                }
                held = found;
                type = type?.type === "Dict" ? type.value : undefined;
                break;
            }
            case "variant": {
                if (type !== undefined && (isDraftField(type) || isOption(type))) {
                    // The draft's own field, or an option's value: no step of the entry's.
                    const cell = held?.held as variant<string, unknown> | undefined;
                    const inside = cell !== undefined && textEqual(cell.type, segment.tag);
                    held = inside ? { held: cell.value } : held;
                    type = inside && type.type === "Variant" ? type.cases[segment.tag] : type;
                    break;
                }
                steps.push({ kind: "choice", words: sentenceOf(segment.tag) });
                const choice = held?.held as variant<string, unknown> | undefined;
                held = choice !== undefined && textEqual(choice.type, segment.tag) ? { held: choice.value } : undefined;
                type = type?.type === "Variant" ? type.cases[segment.tag] : undefined;
                break;
            }
        }
    }
    return { part: { type, value: held }, steps };
}

/**
 * A value in words — see the module docs.
 *
 * @param type - Its type, where known
 * @param value - The value; `undefined` for none
 * @param words - The words
 * @param full - Every digit, and the time beside every date: what tells two values apart that read alike
 * @param all - Every field of a block, never the first few alone
 * @returns The words
 */
function describe(type: EastType | undefined, value: { readonly held: unknown } | undefined, words: EditingWords, full: boolean, all = false): string {
    const { m } = words;
    if (value === undefined) return m.conflictCleared();
    const held = value.held;
    if (type === undefined) return m.conflictNone();
    switch (type.type) {
        case "Null": return m.conflictNone();
        case "Boolean": return held === true ? m.conflictYes() : m.conflictNo();
        case "Integer": return full ? words.bare(held as bigint) : words.number(held as bigint);
        case "Float": return full ? words.float(held as number) : words.number(held as number);
        case "String": return (held as string).length === 0 ? m.conflictEmpty() : held as string;
        case "DateTime": return full || hasTime(held as Date) ? words.dateTime(held as Date) : words.date(held as Date);
        case "Blob": return m.conflictFile({ size: words.number((held as Uint8Array).length) });
        case "Ref": return describe(type.value, { held: (held as { value: unknown }).value }, words, full, all);
        case "Array": { const n = (held as readonly unknown[]).length; return m.conflictItems({ n, count: words.number(n) }); }
        case "Set": case "Dict": { const n = (held as ReadonlySet<unknown> | ReadonlyMap<unknown, unknown>).size; return m.conflictEntries({ n, count: words.number(n) }); }
        case "Vector": { const n = (held as ArrayLike<unknown>).length; return m.conflictNumbers({ n, count: words.number(n) }); }
        case "Matrix": { const grid = held as { rows: number; cols: number }; return m.conflictGrid({ rows: words.number(grid.rows), cols: words.number(grid.cols) }); }
        case "Recursive": return m.conflictTree();
        case "Struct": {
            // A block reads as its first fields.
            const fields = Object.entries(type.fields).map(([name, field]) => `${m.conflictField({ field: name })}: ${describe(field, { held: (held as Record<string, unknown>)[name] }, words, full, all)}`);
            return listOf(fields, words, all);
        }
        case "Variant": {
            const choice = held as variant<string, unknown>;
            const cases = type.cases as Record<string, EastType>;
            // A draft's own field reads as its value; missing reads cleared, and text that could not be read as typed.
            if (isDraftField(type)) {
                if (choice.type === "missing") return m.conflictCleared();
                if (choice.type === "invalid") return choice.value as string;
                return describe(cases.value, { held: choice.value }, words, full, all);
            }
            // An option reads as its value, or cleared.
            if (Object.keys(cases).length === 2 && "none" in cases && "some" in cases) {
                return choice.type === "none" ? m.conflictCleared() : describe(cases.some, { held: choice.value }, words, full, all);
            }
            const payload = cases[choice.type];
            return payload === undefined || payload.type === "Null" ? sentenceOf(choice.type) : `${sentenceOf(choice.type)} · ${describe(payload, { held: choice.value }, words, full, all)}`;
        }
        default: return printFor(toEastTypeValue(type))(held);
    }
}

/**
 * How a part's value reads: absent where it holds none — removed, cleared,
 * missing, empty text — mono for a number, a date or a key, else text.
 *
 * @param part - The part
 * @returns Its form
 */
function formOf(part: Part): ValueForm {
    if (part.value === undefined) return "absent";
    let type = part.type;
    let held = part.value.held;
    // Through the draft's own field and an option to what it holds.
    while (type?.type === "Variant") {
        const cell = held as variant<string, unknown>;
        const cases = type.cases as Record<string, EastType>;
        const option = Object.keys(cases).length === 2 && "none" in cases && "some" in cases;
        if (isDraftField(type)) {
            if (textEqual(cell.type, "missing")) return "absent";
            if (!textEqual(cell.type, "value")) return "text";
        } else if (option) {
            if (textEqual(cell.type, "none")) return "absent";
        } else {
            return "text";
        }
        held = cell.value;
        type = cases[cell.type];
    }
    switch (type?.type) {
        case "Integer": case "Float": case "DateTime": return "mono";
        case "String": return (held as string).length === 0 ? "absent" : "text";
        default: return "text";
    }
}

/**
 * The steps down to a part, split where the part's own label begins: at its
 * last field, else at its last step. Above it, a field a key or an item
 * follows goes — `Crews / Crew 1` reads `Crew 1`.
 *
 * @param steps - The steps
 * @returns The path above the label, and the label
 */
function splitSteps(steps: readonly Step[]): { path: string[]; label: string[] } {
    let at = Math.max(steps.length - 1, 0);
    for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i]!.kind === "field") { at = i; break; }
    }
    const above = steps.slice(0, at);
    return {
        path: above.filter((step, i) => !(step.kind === "field" && above[i + 1]?.kind === "item")).map((step) => step.words),
        label: steps.slice(at).map((step) => step.words),
    };
}

/** An entry's fields as one side holds them: their types, their values, and the steps from the entry down to them. */
interface EntryFields {
    readonly at: PatchPath;
    readonly types: Readonly<Record<string, EastType>>;
    readonly held: Readonly<Record<string, unknown>>;
}

/**
 * An entry's fields, where a side holds the entry and its draft is a struct
 * of them — under its draft's own case, where the entry is drafted whole.
 *
 * @param draftType - The entry's draft type
 * @param value - The entry's draft on that side, present or absent
 * @returns Its fields; `undefined` for a side that holds no entry, or whose draft is no struct of fields
 */
function entryFields(draftType: EastType, value: option<unknown>): EntryFields | undefined {
    if (value.type !== "some") return undefined;
    let type: EastType | undefined = draftType;
    let held: unknown = value.value;
    let at: PatchPath = [];
    if (isDraftField(type)) {
        const cell = held as variant<string, unknown>;
        if (!textEqual(cell.type, "value")) return undefined;
        at = [{ kind: "variant", tag: "value" }];
        type = type.type === "Variant" ? (type.cases as Record<string, EastType>)["value"] : undefined;
        held = cell.value;
    }
    return type?.type === "Struct" ? { at, types: type.fields as Record<string, EastType>, held: held as Record<string, unknown> } : undefined;
}

/**
 * One of an entry's fields as a side holds it, in words: its collection's own
 * words for its value, asked at the place a conflict of the field alone is at
 * — over the field's own value and type, through its draft's own case — else
 * as the card reads it. A field its draft holds no value for — cleared, or
 * text that could not be read — is never asked of; nor is one written in
 * full.
 *
 * @param side - The entry's fields on that side
 * @param name - The field
 * @param words - The words
 * @param valueWords - The collection's own words for a value
 * @param full - Every digit, and the time beside every date
 * @param all - Every field of a block
 * @returns The field's value in words
 */
function fieldWords(side: EntryFields, name: string, words: EditingWords, valueWords: ConflictValueWords | undefined, full: boolean, all: boolean): string {
    const type = side.types[name];
    const held = side.held[name];
    if (full || valueWords === undefined) return describe(type, { held }, words, full, all);
    const at: PatchPath = [...side.at, { kind: "field", name }];
    if (type?.type === "Variant" && isDraftField(type)) {
        const cell = held as variant<string, unknown>;
        const said = textEqual(cell.type, "value") ? valueWords([...at, { kind: "variant", tag: "value" }], cell.value, (type.cases as Record<string, EastType>)["value"]) : undefined;
        return said ?? describe(type, { held }, words, false, all);
    }
    return valueWords(at, held, type) ?? describe(type, { held }, words, false, all);
}

/**
 * A whole entry's conflict as what its sides changed — see the module docs.
 * The side that holds the entry is read against what both began from, where
 * the other side removed it; each side against the other, where both added
 * it. A field whose two readings are alike in short is written in full in
 * both.
 *
 * @param draftType - The entry's draft type
 * @param conflict - Its three values
 * @param words - The words
 * @param valueWords - The collection's own words for a value, asked at each field's place
 * @param all - Every field changed, never the first few alone
 * @returns Each side as it reads; `undefined` for a conflict of another kind, sides that hold the same fields, or drafts
 *   that are no struct of fields — read whole then, as any part is
 */
function entryView(draftType: EastType, conflict: ConflictValues, words: EditingWords, valueWords: ConflictValueWords | undefined, all: boolean): Pick<ConflictView, "yours" | "theirs" | "yoursForm" | "theirsForm" | "was"> | undefined {
    const [began, mine, theirs] = [conflict.was.type === "some", conflict.draft.type === "some", conflict.source.type === "some"];
    const removedThere = began && mine && !theirs, removedHere = began && !mine && theirs, addedByBoth = !began && mine && theirs;
    const [a, b] = removedThere ? [entryFields(draftType, conflict.draft), entryFields(draftType, conflict.was)]
        : removedHere ? [entryFields(draftType, conflict.source), entryFields(draftType, conflict.was)]
            : addedByBoth ? [entryFields(draftType, conflict.draft), entryFields(draftType, conflict.source)] : [undefined, undefined];
    if (a === undefined || b === undefined) return undefined;
    const changed = Object.keys(a.types).filter((name) => !(name in b.types) || !unchangedFor(toEastTypeValue(a.types[name]!))(a.held[name], b.held[name]));
    if (changed.length === 0) return undefined;
    // Each field read on both sides: one whose two readings are alike is written in full in both, so they read apart.
    const read = changed.map((name) => {
        const full = textEqual(fieldWords(a, name, words, valueWords, false, all), fieldWords(b, name, words, valueWords, false, all));
        const label = words.m.conflictField({ field: name });
        return [`${label}: ${fieldWords(a, name, words, valueWords, full, all)}`, `${label}: ${fieldWords(b, name, words, valueWords, full, all)}`] as const;
    });
    const list = (side: 0 | 1): string => listOf(read.map((pair) => pair[side]), words, all);
    const [first, second] = [list(0), list(1)];
    const removed = words.m.conflictRemoved();
    if (removedThere) return { yours: first, theirs: removed, yoursForm: "text", theirsForm: "absent", was: second };
    if (removedHere) return { yours: removed, theirs: first, yoursForm: "absent", theirsForm: "text", was: second };
    return { yours: first, theirs: second, yoursForm: "text", theirsForm: "text", was: undefined };
}

/**
 * A conflict in words — see the module docs.
 *
 * @param draftType - The entry's draft type
 * @param conflict - Its three values, and where it is
 * @param words - The words
 * @param valueWords - The collection's own words for a value, where it has them
 * @param all - Every part of a list, as Show all opens it; the first few by default
 * @param read - How a value is read, where it has no words of the collection's: as the card reads one by default
 * @returns The conflict as a person reads it
 */
export function conflictViewOf(draftType: EastType, conflict: ConflictValues, words: EditingWords, valueWords?: ConflictValueWords, all = false, read = describe): ConflictView {
    // A whole entry's conflict reads as what its sides changed, where its drafts are fields to read.
    if (conflict.at.length === 0) {
        const whole = entryView(draftType, conflict, words, valueWords, all);
        if (whole !== undefined) {
            const named = conflict.keyType !== undefined && conflict.key !== undefined ? describe(conflict.keyType, { held: conflict.key }, words, false) : conflict.id;
            return { name: named, path: [], label: [], ...whole };
        }
    }
    const yoursAt = walk(draftType, conflict.draft, conflict.at, words);
    const theirsAt = walk(draftType, conflict.source, conflict.at, words);
    const wasAt = walk(draftType, conflict.was, conflict.at, words);
    // A value in the collection's words where it has them, else as the card reads it — and in full as the card reads
    // it: a collection's words have no fuller form to tell two values apart.
    const said = (type: EastType | undefined, value: { readonly held: unknown }, full: boolean): string =>
        (full ? undefined : valueWords?.(conflict.at, value.held, type)) ?? read(type, value, words, full, all);
    // A part one side does not hold is removed there: the entry, an item or a key of it.
    const side = (at: { part: Part }, full: boolean): string =>
        at.part.value === undefined ? words.m.conflictRemoved() : said(at.part.type, at.part.value, full);
    const wasOf = (full: boolean): string | undefined => (wasAt.part.value !== undefined ? said(wasAt.part.type, wasAt.part.value, full)
        : conflict.was.type === "some" ? words.m.conflictEmpty() : undefined);
    // Any two of the three that read alike — Yours, Theirs, what both began from — and all three are written in full:
    // but where a side left the part as it was, as it may one of several fields that are one value.
    const began = [yoursAt, theirsAt].some((at) => samePart(at.part, wasAt.part)) ? undefined : wasOf(false);
    const alike = anyAlike([side(yoursAt, false), side(theirsAt, false), ...(began === undefined ? [] : [began])]);
    const { path, label } = splitSteps(yoursAt.steps);
    const { keyType, key } = conflict;
    return {
        name: keyType !== undefined && key !== undefined ? describe(keyType, { held: key }, words, false) : conflict.id,
        path,
        label,
        yours: side(yoursAt, alike),
        theirs: side(theirsAt, alike),
        yoursForm: formOf(yoursAt.part),
        theirsForm: formOf(theirsAt.part),
        was: wasOf(alike),
    };
}

/** A field's place beside a conflict's, down to the value it holds: through its draft's own case, and an option's. */
function fieldAt(draftType: EastType, beside: PatchPath, name: string, words: EditingWords): PatchPath {
    const at: PatchPathSegment[] = [...beside.slice(0, -1), { kind: "field", name }];
    let type = walk(draftType, none, at, words).part.type;
    if (type?.type === "Variant" && isDraftField(type)) {
        at.push({ kind: "variant", tag: "value" });
        type = (type.cases as Record<string, EastType>)["value"];
    }
    if (type !== undefined && isOption(type)) at.push({ kind: "variant", tag: "some" });
    return at;
}

/**
 * One end of a range on one side: the field's part of the entry's draft, and
 * the date it holds, where it holds one; `undefined` for an entry the side
 * does not hold.
 */
function endOf(draftType: EastType, value: option<unknown>, at: PatchPath, words: EditingWords): { part: Part; date: Date | undefined } | undefined {
    if (value.type !== "some") return undefined;
    const { part } = walk(draftType, value, at, words);
    return { part, date: part.type?.type === "DateTime" && part.value !== undefined ? part.value.held as Date : undefined };
}

/**
 * A range's conflict in words — an item's start and end as one value, its
 * dates: `Nov 16 – 20, 2026` on each side, written in full where an end of any
 * of them has a time of day — the date once within one day, a moment once. A
 * side that does not hold the entry reads removed.
 *
 * @param draftType - The entry's draft type
 * @param range - The range's two fields
 * @param conflict - Its three values, and where its start is
 * @param words - The words
 * @returns The conflict as a person reads it
 */
export function rangeViewOf(draftType: EastType, range: ConflictRange, conflict: ConflictValues, words: EditingWords): ConflictView {
    const { m } = words;
    const places = [range.start, range.end].map((name) => fieldAt(draftType, conflict.at, name, words));
    const ends = (value: option<unknown>) => places.map((at) => endOf(draftType, value, at, words));
    const side = (value: option<unknown>, full: boolean): string | undefined => {
        const [start, end] = ends(value);
        if (start === undefined || end === undefined) return undefined;
        if (start.date !== undefined && end.date !== undefined) {
            return full ? fullRange(start.date, end.date, words) : words.range(start.date, end.date);
        }
        // An end with no date reads as its value does — cleared, say — and two that read alike, once.
        const from = describe(start.part.type, start.part.value, words, full), to = describe(end.part.type, end.part.value, words, full);
        return from === to ? from : `${from} – ${to}`;
    };
    // (A side that left the dates as they were, and changed another field of their value, reads as they were.)
    const left = (value: option<unknown>) => places.every((at) => samePart(walk(draftType, value, at, words).part, walk(draftType, conflict.was, at, words).part));
    const began = left(conflict.draft) || left(conflict.source) ? undefined : side(conflict.was, false);
    const alike = [conflict.draft, conflict.source, conflict.was].some((value) => ends(value).some((end) => end?.date !== undefined && hasTime(end.date)))
        || anyAlike([side(conflict.draft, false) ?? m.conflictRemoved(), side(conflict.source, false) ?? m.conflictRemoved(), ...(began === undefined ? [] : [began])]);
    // A side's range reads in mono where both its ends hold a date, absent where it holds no entry or no date at all.
    const rangeForm = (value: option<unknown>): ValueForm => {
        const [start, end] = ends(value);
        if (start === undefined || end === undefined) return "absent";
        if (start.date !== undefined && end.date !== undefined) return "mono";
        return formOf(start.part) === "absent" && formOf(end.part) === "absent" ? "absent" : "text";
    };
    const { keyType, key } = conflict;
    return {
        name: keyType !== undefined && key !== undefined ? describe(keyType, { held: key }, words, false) : conflict.id,
        path: [],
        label: [m.conflictDates()],
        yours: side(conflict.draft, alike) ?? m.conflictRemoved(),
        theirs: side(conflict.source, alike) ?? m.conflictRemoved(),
        yoursForm: rangeForm(conflict.draft),
        theirsForm: rangeForm(conflict.source),
        was: side(conflict.was, alike),
    };
}

/**
 * A conflict of several fields that are one value, in words: all a choice
 * takes. Each field the two sides hold otherwise reads as it does alone, the
 * first under its own label — `Nov 16 – 20, 2026 · Bay: B` — and a map by its
 * entries — `24 · K-110 24` — but after its name too where a side holds none:
 * `Bay 1 · Lands: None`.
 *
 * @param draftType - The entry's draft type
 * @param conflict - Its three values, and where the value's first field is
 * @param value - The value's fields
 * @param words - The words
 * @param valueWords - The collection's own words for a value, where it has them
 * @param all - Every part of a list, as Show all opens it; the first few by default
 * @returns The conflict as a person reads it
 */
export function valueViewOf(draftType: EastType, conflict: ConflictValues, value: ConflictRange | ConflictTogether, words: EditingWords, valueWords?: ConflictValueWords, all = false): ConflictView {
    const isRange = "start" in value;
    const sides = (name: string): readonly [Part, Part] => {
        const at = fieldAt(draftType, conflict.at, name, words);
        return [walk(draftType, conflict.draft, at, words).part, walk(draftType, conflict.source, at, words).part];
    };
    const differs = (name: string): boolean => !samePart(...sides(name));
    const views = isRange && [value.start, value.end].some(differs) ? [rangeViewOf(draftType, value, conflict, words)] : [];
    for (const name of (isRange ? value.with ?? [] : [value.lead, ...value.with]).filter(differs)) {
        const held = sides(name), at = fieldAt(draftType, conflict.at, name, words);
        // A key of the map in the collection's words for the row it names, but in full.
        const keyWords: KeyWords = (type, key, full) => (full ? undefined : valueWords?.(at, key, type)) ?? describe(type, { held: key }, words, full);
        const view = conflictViewOf(draftType, { ...conflict, at }, words, valueWords, all, (type, part, to, full) => entriesOf(type, part, held, to, full, all, keyWords));
        const label = !isRange && value.label !== undefined && textEqual(name, value.lead) ? [value.label] : view.label;
        // A map's entries say what it is, where each side has some, and it began with some.
        const said = [...held, ...(conflict.was.type === "some" ? [walk(draftType, conflict.was, at, words).part] : [])].every((side) => (mapOf(side)?.size ?? 0) > 0);
        const named = (text: string): string => (views.length === 0 || said ? text : `${[...view.path, ...label].join(" ")}: ${text}`);
        views.push({ ...view, label, yours: named(view.yours), theirs: named(view.theirs), was: view.was === undefined ? undefined : named(view.was) });
    }
    const [first] = views;
    if (first === undefined || views.length === 1) return first ?? conflictViewOf(draftType, conflict, words, valueWords, all);
    const joined = (of: "yours" | "theirs" | "was"): string => views.flatMap((view) => view[of] ?? []).join(" · ");
    return { ...first, yours: joined("yours"), theirs: joined("theirs"), yoursForm: "text", theirsForm: "text", was: first.was === undefined ? undefined : joined("was") };
}

/** A map's key in words, given its type: written in full, or as the collection names it. */
type KeyWords = (type: EastType, key: unknown, full: boolean) => string;

/** The map a part holds, if it holds one. */
const mapOf = ({ type, value }: Part): ReadonlyMap<unknown, unknown> | undefined => (type?.type === "Dict" ? value?.held as ReadonlyMap<unknown, unknown> | undefined : undefined);

/** A map by its entries: in its own order, or, where the first few alone are read, those the two sides hold otherwise first. Any other value as a card reads it. */
function entriesOf(type: EastType | undefined, value: { readonly held: unknown } | undefined, sides: readonly [Part, Part], words: EditingWords, full: boolean, all: boolean, keyWords: KeyWords): string {
    if (type?.type !== "Dict" || value === undefined) return describe(type, value, words, full, all);
    const entry = (side: Part, key: unknown): Part => ({ type: type.value, value: mapOf(side)?.has(key) === true ? { held: mapOf(side)!.get(key) } : undefined });
    const [other, alike]: [string[], string[]] = [[], []];
    for (const [key, held] of value.held as ReadonlyMap<unknown, unknown>) {
        (!all && samePart(entry(sides[0], key), entry(sides[1], key)) ? alike : other).push(`${keyWords(type.key, key, full)} ${describe(type.value, { held }, words, full, all)}`);
    }
    return other.length + alike.length === 0 ? words.m.conflictNone() : listOf([...other, ...alike], words, all);
}

/** A run of a text's words: whether it differs from the other version's. */
export interface TextRun {
    readonly text: string;
    readonly differs: boolean;
}

/**
 * Two versions of a text, word by word: each split into runs, those the other
 * version does not hold marked — what a long text opened in place marks in
 * each. Two texts too long to compare word by word come back whole, unmarked.
 *
 * @param a - One version
 * @param b - The other
 * @returns Each version's runs
 */
export function wordRuns(a: string, b: string): { readonly a: readonly TextRun[]; readonly b: readonly TextRun[] } {
    const split = (text: string) => text.split(/(\s+)/).filter((part) => part.length > 0);
    const x = split(a), y = split(b);
    if (x.length * y.length > 40_000) return { a: [{ text: a, differs: false }], b: [{ text: b, differs: false }] };
    // The longest common subsequence of the words, spaces included.
    const lcs: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) {
        for (let j = y.length - 1; j >= 0; j--) {
            lcs[i]![j] = textEqual(x[i]!, y[j]!) ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
        }
    }
    const marksA: boolean[] = new Array<boolean>(x.length).fill(true), marksB: boolean[] = new Array<boolean>(y.length).fill(true);
    for (let i = 0, j = 0; i < x.length && j < y.length;) {
        if (textEqual(x[i]!, y[j]!)) { marksA[i] = false; marksB[j] = false; i++; j++; }
        else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
        else j++;
    }
    // Runs of the words alike or apart; a space between two marked words is marked with them.
    const runs = (parts: readonly string[], marks: readonly boolean[]): TextRun[] => {
        const out: TextRun[] = [];
        parts.forEach((part, i) => {
            const space = part.trim().length === 0;
            const differs = space ? (marks[i - 1] ?? false) && (marks[i + 1] ?? false) : marks[i]!;
            const last = out[out.length - 1];
            if (last !== undefined && last.differs === differs) out[out.length - 1] = { text: last.text + part, differs };
            else out.push({ text: part, differs });
        });
        return out;
    };
    return { a: runs(x, marksA), b: runs(y, marksB) };
}
