/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Record narrowing controls on the existing Slice popover and toolbar ladder. */
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Button, Skeleton, useSlotRecipe } from "@chakra-ui/react";
import { faCalendar, faFilter, faMagnifyingGlass, faUsers } from "@fortawesome/free-solid-svg-icons";
import type { IconName, IconPrefix, IconProp } from "@fortawesome/fontawesome-svg-core";
import { DateTimeType, IntegerType, FloatType, lessFor, parseFor, printFor, none, some, variant, type ValueTypeOf, type option } from "@elaraai/east";
import { recordChoiceNeeds, recordChoiceWhere, recordSliceChosen, type RecordSliceBindType, type RecordSliceFieldType, type RecordSliceChoiceType, type RecordSlicesBindType } from "@elaraai/east-ui/internal";
import { useTrackedEvaluation } from "../../reactive/index.js";
import { SliceSearchInput } from "../search/input.js";
import { SliceChoiceGroup, SliceCountSummary, SliceFieldActions, SliceFieldChip, SliceFiltersViewContext } from "../choice.js";
import { SliceRangeEditor, type SliceRangeBounds, type SliceRangeKind } from "../range/editor.js";
import { ResolutionSeg, type ResolutionTag } from "../range/index.js";
import { useFormatters, type Formatters } from "../../format/index.js";
import { narrowedCount } from "../../collections/library/count.js";
import { useToolbarFoldedInvalidate, type ToolbarItem } from "../../toolbar/index.js";
import { enableRecordSlicePersistence } from "../../platform/slice/record.js";
import type { SlicePersistMode } from "../../platform/slice/index.js";
import { usePressWait } from "../../pointer/press-wait.js";
import { SliceEditPopover } from "../edit/index.js";
import { SliceRailHold } from "../rail/hold.js";
import { useSliceRailItems, type SliceRailDescriptor, type SliceRailExtra, type SliceRailModel } from "../rail/toolbar.js";
import { SUMMARY_RANK } from "../../toolbar/rail/index.js";
import { useSliceReactivity, useSlicesReactivity } from "../use-slice-reactivity.js";
import { useSliceDensity } from "../density.js";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { PRESETS, presetAnchor, presetWindow } from "../range/presets.js";
import { printRecordChoice, readRecordChoice, recordChoiceChipLabel, recordChoiceLabel, recordChoiceSummary, recordValueLabel } from "./value.js";

type Bind = ValueTypeOf<RecordSliceBindType>;
type Product = ValueTypeOf<RecordSlicesBindType>;
type Part = Product["parts"][number];
type Field = ValueTypeOf<RecordSliceFieldType>;
type Choice = ValueTypeOf<RecordSliceChoiceType>;
const scalarTypes = { datetime: DateTimeType, integer: IntegerType, float: FloatType };
/** How long a record search waits after the last keystroke before it reads: the rail's field search, and a paged tab's own (#1340). */
export const SEARCH_DELAY_MS = 250;

/** Optional Unset is not a String hint; only real known values replace search. */
function hasStringHints(field: Field): boolean {
    return field.kind === "string" && field.values.some(value => readRecordChoice(field, value.value) !== undefined);
}

/** Whether a field narrows through a search box: a String field the slice searches, which no known String value hints. */
function searchesField(slice: Bind, field: Field): boolean {
    return field.kind === "string" && !hasStringHints(field) && slice.config.search.includes(field.fieldId);
}

/** A failed indexed read keeps its control mounted and offers a real retry. */
export function RecordSliceFailure({ slice, message = "Could not load choices" }: { slice: Bind; message?: string }) {
    const styles = useSlotRecipe({ key: "sliceEdit" })();
    return <Box css={styles.hintRow} role="alert"><Box as="span" css={styles.hintError}>{message}</Box>
        <Button size="xs" variant="ghost" onClick={() => slice.retry()}>Retry</Button></Box>;
}

/** Exact counts use the same tracked reads as the data. Pending is never zero. */
export function RecordSliceSummary({ slice, noun = "rows" }: { slice: Bind; noun?: string }) {
    const read = useCallback(() => ({ count: slice.count(), total: slice.total() }), [slice]);
    const { result } = useTrackedEvaluation(read);
    if (!result.ok) return <RecordSliceFailure slice={slice} message="Could not load count" />;
    const { count, total } = result.value;
    return <SliceCountSummary count={count.type === "some" ? count.value : undefined}
        total={total.type === "some" ? total.value : undefined} noun={noun} />;
}

/** A source's icon on the rail (#1339): its Icon definition's, drawn from the registered solid set. */
function sourceIcon(part: Part): IconProp | undefined {
    return part.icon.type === "some" ? [part.icon.value.prefix as IconPrefix, part.icon.value.name as IconName] : undefined;
}

/** How the rail heads a source's fields (#1339): its label, else the host's noun for it, else its name. */
function sourceHeading(part: Part, nouns: Readonly<Record<string, string>> | undefined): string {
    return part.label.type === "some" ? part.label.value : nouns?.[part.source] ?? part.source;
}

/**
 * The noun a source is counted in: the host's, else its label as running text
 * writes it — in lower case unless it is written in capitals (`SKU`) — else
 * its name. The rail's summary counts in it, and a builder's footer says what
 * it reads of the source in it (#1398: `Loading work orders 8,301–8,500`).
 *
 * @param part - The source's part of the slice
 * @param nouns - The host's noun for each source, by its name
 * @param locale - The locale the label is written in
 * @returns The noun
 */
export function recordSliceNoun(part: Part, nouns: Readonly<Record<string, string>> | undefined, locale: string): string {
    const noun = nouns?.[part.source];
    if (noun !== undefined) return noun;
    if (part.label.type === "none") return part.source;
    const label = part.label.value;
    return label === label.toLocaleUpperCase(locale) ? label : label.toLocaleLowerCase(locale);
}

/** Whether a narrowed count is under its record's total: what a narrowing hides rows of. */
const lessCount = lessFor(IntegerType);

/**
 * One source's exact counts as a summary reads them — each `none` while it is
 * read — and whether a narrowing is in force over it; or that they could not
 * be read.
 */
type SourceCounts = { ok: true; count: option<bigint>; total: option<bigint>; narrowed: boolean } | { ok: false };

/**
 * The sources a narrowing hides rows of, counted on one line (#1358):
 * `2 of 30 print job events · 6 of 16 customers`, each exact; nothing while
 * none does. A source a narrowing is in force over keeps its place while its
 * count is read — a new period's, a new choice's — the count pending, never a
 * zero, so the toolbar holds its slots and never folds again as the count
 * lands (#1398, CL1); once counted, it stays only if the narrowing hides rows
 * of it. One that could not be read says so, with its source's Retry. On a
 * scoped page a source counts out of the rows its page's scope holds, and the
 * scope alone is no narrowing (#1621): nothing is said of it until a choice is
 * made. A source the host says what its count is `within` is counted in those
 * words in place of its total (`154,856 events in these dates`): a count
 * another source's narrowing beside it does not reach, which `of` its total
 * would read as reached.
 *
 * @param slices - The product's handle
 * @param nouns - The host's noun counting each source, by its name
 * @param except - Sources counted elsewhere — each in its heading in the rail's editor — and so not on this line
 * @param within - What a source's count is within, said after its noun in place of its total, by the source's name
 */
export function RecordSlicesSummary({ slices, nouns, except, within, whole = false }: {
    slices: Product; nouns?: Readonly<Record<string, string>> | undefined; except?: readonly string[] | undefined;
    within?: Readonly<Record<string, string>> | undefined;
    /** While no narrowing hides rows of any source, the first source's whole count (`3 orders`): a phone's count line
     *  (`Mobile Builder Frame Spec.md` FR2), which always says what the view holds. */
    whole?: boolean | undefined;
}) {
    const styles = useSlotRecipe({ key: "sliceEdit" })();
    const words = useFormatters();
    const { locale } = words;
    // Where it is drawn: in the Filters editor its line wraps within the panel; in the toolbar it is one line, whole.
    const density = useSliceDensity();
    // The sources it counts, kept while the product and the sources skipped are the same: `except` is keyed by its names.
    const skipped = except?.join("\u0000") ?? "";
    const parts = useMemo(() => {
        const skip = new Set(skipped === "" ? [] : skipped.split("\u0000"));
        return slices.parts.filter(part => !skip.has(part.source));
    }, [slices.parts, skipped]);
    // Each source read on its own: one failing leaves the others counted. A narrowing is in force over one while a choice
    // of the viewer's narrows it (`recordSliceChosen`): its page's scope is none (#1621).
    const read = useCallback(() => parts.map((part): SourceCounts => {
        try { return { ok: true, count: part.slice.count(), total: part.slice.total(), narrowed: recordSliceChosen(part.slice) }; } catch { return { ok: false }; }
    }), [parts]);
    const { result } = useTrackedEvaluation(read);
    const named: ({ part: Part; failed: true } | { part: Part; failed: false; count: bigint | undefined; total: bigint | undefined })[] = [];
    if (result.ok) {
        parts.forEach((part, i) => {
            const counts = result.value[i]!;
            if (!counts.ok) named.push({ part, failed: true });
            else if (counts.count.type === "some" && counts.total.type === "some") {
                if (lessCount(counts.count.value, counts.total.value)) named.push({ part, failed: false, count: counts.count.value, total: counts.total.value });
            } else if (counts.narrowed) {
                named.push({ part, failed: false, count: counts.count.type === "some" ? counts.count.value : undefined, total: counts.total.type === "some" ? counts.total.value : undefined });
            }
        });
    }
    if (named.length === 0) {
        const first = result.ok ? result.value[0] : undefined;
        const part = parts[0];
        if (!whole || part === undefined || first === undefined || !first.ok) return null;
        const total = first.total.type === "some" ? first.total.value : undefined;
        return <Box as="span" css={styles.choiceCounts} data-record-slices-summary="" data-density={density}>
            <Box as="span" role="status" aria-busy={total === undefined}>
                <span>{total === undefined ? "…" : words.number(total)}</span>{" "}<span>{recordSliceNoun(part, nouns, locale)}</span>
            </Box>
        </Box>;
    }
    return <Box as="span" css={styles.choiceCounts} data-record-slices-summary="" data-density={density}>
        {named.map((shown, i) => <Fragment key={shown.part.source}>
            {i > 0 && <Box as="span" css={styles.choiceCountsGap} aria-hidden="true">·</Box>}
            <span data-record-slice-source={shown.part.source}>{shown.failed
                ? <RecordSliceFailure slice={shown.part.slice} message="Could not load count" />
                : <SliceCountSummary count={shown.count} total={shown.total} noun={recordSliceNoun(shown.part, nouns, locale)}
                    within={within?.[shown.part.source]} />}</span>
        </Fragment>)}
    </Box>;
}

/**
 * A source's count at its heading in the rail's editor (#1358), as a Library
 * tab counts it: the total while nothing narrows the source, `2 of 30` while
 * its narrowing is in force; a skeleton while a count it needs is read, and
 * its source's Retry when one could not be. On a scoped page the total is the
 * rows its page's scope holds, and only a choice of the viewer's narrows
 * (#1621).
 */
function RecordSourceCount({ slice }: { slice: Bind }) {
    useSliceReactivity(slice.key);
    const styles = useSlotRecipe({ key: "sliceEdit" })();
    const words = useFormatters();
    const read = useCallback(() => ({ count: slice.count(), total: slice.total() }), [slice]);
    const { result } = useTrackedEvaluation(read);
    if (!result.ok) return <RecordSliceFailure slice={slice} message="Could not load count" />;
    const narrowing = recordSliceChosen(slice);
    const { count, total } = result.value;
    const shown = narrowing ? count : total;
    if (total.type === "none" || shown.type === "none") {
        return <Box as="span" role="status" aria-busy="true"><Skeleton as="span" css={styles.choicePending} aria-label="Count loading" /></Box>;
    }
    const said = narrowedCount(words, Number(shown.value), Number(total.value), narrowing);
    return <Box as="span" role="status" aria-busy="false">{typeof said === "number" ? words.number(said) : said}</Box>;
}

/** What a choice the narrowing as it stands cannot take says, while one chosen first would let it: the fields to choose. */
const CHOOSE_FIRST = "Choose a preceding field first.";

/**
 * What a choice would do: replace other fields' choices (its hint), or nothing while it is off — named by the fields to
 * choose first (`Choose Kiln group first.`), or `never` where no index takes that kind of choice on the field at all,
 * whatever is chosen first (a prefix of a field only an interval index leads), which the editor then does not offer.
 */
function proposalFor(slice: Bind, field: Field, choice: Choice, words: ReturnType<typeof useFormatters>): { hint?: string; disabled: boolean; never?: true } {
    const state = slice.read();
    const next = recordChoiceWhere(slice.config, state.where, field.fieldId, choice);
    if (next === null) {
        const offered = new Set(slice.config.fields.map(f => f.fieldId));
        const needs = recordChoiceNeeds(slice.config, state.where, field.fieldId, choice.type, offered);
        if (needs === null) return { disabled: true, never: true };
        const labels = needs.map(name => slice.config.fields.find(f => f.fieldId === name)?.label ?? name);
        const named = labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)!}`;
        return { hint: labels.length === 0 ? CHOOSE_FIRST : `Choose ${named} first.`, disabled: true };
    }
    const replaced = slice.config.fields.filter(f => state.where.has(f.fieldId) && !next.has(f.fieldId));
    return { disabled: false, ...(replaced.length === 0 ? {} : { hint: `Replaces ${replaced.map(f => recordChoiceLabel(f, state.where.get(f.fieldId), words)).join("; ")}` }) };
}

function KnownValues({ slice, field, run }: { slice: Bind; field: Field; run: (action: () => unknown) => void }) {
    const words = useFormatters();
    // In a phone's Filters view, its values are 44px rows (`Mobile Filters Spec.md` SL7).
    const rows = useContext(SliceFiltersViewContext);
    const read = useCallback(() => slice.values(field.fieldId), [slice, field.fieldId]);
    const { result } = useTrackedEvaluation(read);
    if (!result.ok) return <RecordSliceFailure slice={slice} />;
    const nextValues = (value: string) => {
        const current = slice.read().where.get(field.fieldId);
        const chosen = current?.type === "values" ? current.value : [];
        return chosen.includes(value) ? chosen.filter(v => v !== value) : field.multiple ? [...chosen, value] : [value];
    };
    return <SliceChoiceGroup choices={result.value.map(value => {
        const values = nextValues(value.value);
        const proposal = values.length === 0 ? { disabled: false } : proposalFor(slice, field, variant("values", values), words);
        return { id: value.value, label: recordValueLabel(field, value.value, words), active: value.selected,
            ...(!proposal.disabled ? { count: value.count.type === "some" ? value.count.value : null } : {}),
            ...(value.error.type === "some" && !proposal.disabled ? { error: `Could not count ${value.label}` } : {}),
            ...proposal };
    })} onPick={value => run(() => slice.choose(field.fieldId, nextValues(value)))} onRetry={() => slice.retry()} rows={rows} />;
}

function StringSearch({ slice, field, run }: { slice: Bind; field: Field; run: (action: () => unknown) => void }) {
    const choice = slice.read().where.get(field.fieldId);
    const chosen = choice?.type === "values" ? choice.value : [];
    const external = choice?.type === "prefix" ? choice.value : choice?.type === "values" && choice.value[0] !== undefined
        ? readRecordChoice(field, choice.value[0]) as string | undefined ?? "" : "";
    const [text, setText] = useState(external);
    const [query, setQuery] = useState(external);
    useEffect(() => { setText(external); setQuery(external); }, [external]);
    useEffect(() => { const timer = setTimeout(() => setQuery(text), SEARCH_DELAY_MS); return () => clearTimeout(timer); }, [text]);
    const words = useFormatters();
    const styles = useSlotRecipe({ key: "sliceEdit" })();
    // In a phone's Filters view, its values are 44px rows (`Mobile Filters Spec.md` SL7).
    const rows = useContext(SliceFiltersViewContext);
    // An exact value the narrowing cannot take yet: what to choose first, which the box says in place of its matches.
    const exact = proposalFor(slice, field, variant("values", [printRecordChoice(field, query)]), words);
    const blocked = exact.disabled;
    const chooseFirst = exact.hint ?? CHOOSE_FIRST;
    const read = useCallback(() => blocked ? some([]) : slice.suggest(field.fieldId, query), [slice, field.fieldId, query, blocked]);
    const { result } = useTrackedEvaluation(read);
    const pending = !blocked && (text !== query || (result.ok && result.value.type === "none"));
    const suggestions = !pending && result.ok && result.value.type === "some" ? result.value.value : [];
    const countFailed = suggestions.some(value => value.error.type === "some");
    // Everything starting with the text, where an index takes a prefix of the field: none where none ever does.
    const starting = !field.set && text !== "" ? proposalFor(slice, field, variant("prefix", text), words) : undefined;
    const prefix = starting?.never === true ? undefined : starting;
    const items = [
        ...suggestions.map(value => ({ value: `value:${value.value}`, label: value.label,
            meta: value.error.type === "some" ? "Count unavailable" : value.count.type === "some" ? words.number(value.count.value)
                : <Skeleton as="span" css={styles.choicePending} aria-label="Count loading" />,
            ...proposalFor(slice, field, variant("values", [value.value]), words) })),
        ...(prefix === undefined ? [] : [{ value: "prefix", label: `All starting with “${text}”`, ...prefix }]),
    ];
    // Values already shown by KnownValues (e.g. optional Unset) are not repeated in the initial suggestion list.
    const known = new Set(field.values.map(v => v.value));
    const listed = suggestions.filter(value => !known.has(value.value));
    const choose = (id: string) => run(() => {
        if (!items.some(item => item.value === id && !item.disabled)) return;
        if (id === "prefix") slice.prefix(field.fieldId, text);
        else if (id.startsWith("value:")) {
            const literal = id.slice(6);
            setText(readRecordChoice(field, literal) as string);
            slice.choose(field.fieldId, [literal]);
        }
    });
    const pickListed = (literal: string) => run(() => {
        const current = slice.read().where.get(field.fieldId);
        const currentChosen = current?.type === "values" ? current.value : [];
        if (currentChosen.includes(literal)) {
            const rest = currentChosen.filter(v => v !== literal);
            if (rest.length === 0) {
                setText("");
                setQuery("");
                slice.clear(field.fieldId);
            } else {
                setText(readRecordChoice(field, rest[0]!) as string);
                slice.choose(field.fieldId, rest);
            }
            return;
        }
        setText(readRecordChoice(field, literal) as string);
        slice.choose(field.fieldId, [literal]);
    });
    return <>
        <SliceSearchInput text={text} placeholder={`Search ${field.label.toLocaleLowerCase(words.locale)}…`}
            busy={pending} emptyText={pending ? "Searching…" : blocked ? chooseFirst : "No matching values"}
            items={items}
            onInput={next => { setText(next); if (next === "") queueMicrotask(() => run(() => slice.clear(field.fieldId))); }}
            onSelect={id => queueMicrotask(() => choose(id))}
            {...(prefix !== undefined && !prefix.disabled ? { onSubmit: () => queueMicrotask(() => choose("prefix")) } : {})} />
        {listed.length > 0 && <SliceChoiceGroup choices={listed.map(value => {
            const active = value.selected || chosen.includes(value.value);
            const next = active ? chosen.filter(v => v !== value.value) : [value.value];
            const proposal = next.length === 0 ? { disabled: false } : proposalFor(slice, field, variant("values", next), words);
            return { id: value.value, label: value.label, active,
                ...(value.error.type === "none" && !proposal.disabled ? { count: value.count.type === "some" ? value.count.value : null } : {}),
                ...proposal };
        })} onPick={pickListed} rows={rows} />}
        {(prefix?.hint || blocked) && <Box css={styles.hint}>{prefix?.hint ?? chooseFirst}</Box>}
        {!result.ok && <RecordSliceFailure slice={slice} />}
        {countFailed && <RecordSliceFailure slice={slice} message="Could not load suggestion counts" />}
    </>;
}

/** Boundary seeks anchor presets to this index path, never to loaded rows. */
function DatePresets({ slice, field, run, domain, bounds }: {
    slice: Bind; field: Field; run: (action: () => unknown) => void;
    domain: { min: number; max: number } | undefined; bounds?: SliceRangeBounds | undefined;
}) {
    const words = useFormatters();
    const { anchor, clamped } = presetAnchor(domain);
    const current = slice.read().where.get(field.fieldId);
    const choices = PRESETS.map(p => {
        const window = presetWindow(p.tag, anchor, true);
        let lo = window.from.getTime();
        let hi = window.to.getTime();
        if (bounds !== undefined) {
            if (bounds.min !== undefined) lo = Math.max(bounds.min, lo);
            if (bounds.max !== undefined) hi = Math.min(bounds.max, hi);
        }
        const valid = domain !== undefined && Number.isFinite(lo) && Number.isFinite(hi) && hi > lo;
        const choice = valid ? variant("range", { from: printRecordChoice(field, new Date(lo)), to: printRecordChoice(field, new Date(hi)) }) : undefined;
        return { id: p.tag, label: p.tag === "today" && clamped ? "Last day" : p.label,
            active: choice !== undefined && current?.type === "range" && current.value.from === choice.value.from && current.value.to === choice.value.to,
            ...(choice === undefined ? { disabled: true } : proposalFor(slice, field, choice, words)), choice };
    });
    return <SliceChoiceGroup choices={choices} onPick={id => run(() => {
        const chosen = choices.find(p => p.id === id);
        if (chosen?.choice !== undefined && !chosen.disabled) slice.range(field.fieldId, chosen.choice.value.from, chosen.choice.value.to);
    })} />;
}

function clampScalarRange(kind: SliceRangeKind, rawFrom: string, rawTo: string, bounds: SliceRangeBounds): readonly [Date | number | bigint, Date | number | bigint] | undefined {
    const read = parseFor(scalarTypes[kind]);
    const a = read(rawFrom);
    const b = read(rawTo);
    if (!a.success || !b.success) return undefined;
    let lo = kind === "datetime" ? (a.value as Date).getTime() : Number(a.value as number | bigint);
    let hi = kind === "datetime" ? (b.value as Date).getTime() : Number(b.value as number | bigint);
    if (bounds.min !== undefined) {
        lo = Math.max(bounds.min, lo);
        hi = Math.max(bounds.min, hi);
    }
    if (bounds.max !== undefined) {
        lo = Math.min(bounds.max, lo);
        hi = Math.min(bounds.max, hi);
    }
    if (kind === "datetime") {
        lo = Math.ceil(lo);
        hi = Math.floor(hi);
        if (hi <= lo) return undefined;
        return [new Date(lo), new Date(hi)];
    }
    if (kind === "integer") {
        lo = Math.ceil(lo);
        hi = Math.floor(hi);
        if (hi <= lo) return undefined;
        return [BigInt(lo), BigInt(hi)];
    }
    if (!(hi > lo)) return undefined;
    return [lo, hi];
}

function ScalarRange({ slice, field, choice, run, bounds }: {
    slice: Bind; field: Field; choice: Choice | undefined; run: (action: () => unknown) => void; bounds?: SliceRangeBounds | undefined;
}) {
    const words = useFormatters();
    const kind = field.kind as SliceRangeKind;
    const domainRead = useCallback(() => kind === "datetime" ? slice.domain(field.fieldId) : none, [slice, field.fieldId, kind]);
    const { result } = useTrackedEvaluation(domainRead);
    const rawDomain = result.ok && result.value.type === "some" ? {
        min: (readRecordChoice(field, result.value.value.from) as Date).getTime(),
        max: (readRecordChoice(field, result.value.value.to) as Date).getTime(),
    } : undefined;
    const domain = (() => {
        if (kind !== "datetime" || bounds === undefined) return rawDomain;
        const maxBound = bounds.max !== undefined ? bounds.max - 1 : undefined;
        if (rawDomain !== undefined) {
            const lo = bounds.min !== undefined ? Math.max(rawDomain.min, bounds.min) : rawDomain.min;
            const hi = maxBound !== undefined ? Math.min(rawDomain.max, maxBound) : rawDomain.max;
            if (hi >= lo) return { min: lo, max: hi };
        }
        if (bounds.min !== undefined && maxBound !== undefined && maxBound >= bounds.min) return { min: bounds.min, max: maxBound };
        return rawDomain;
    })();
    const start = presetAnchor(domain).anchor;
    start.setUTCHours(0, 0, 0, 0);
    const type = scalarTypes[kind];
    const read = parseFor(type); const print = printFor(type);
    const initial = choice?.type === "range" ? choice.value : { from: choice?.type === "values" ? choice.value[0] ?? "" : "", to: "" };
    const input = (text: string) => { const value = text === "" ? undefined : readRecordChoice(field, text); return value === undefined ? "" : print(value as ValueTypeOf<typeof type>); };
    const literal = (text: string) => { const parsed = read(text); if (!parsed.success) throw new Error(`Enter a valid ${field.label}`); return printRecordChoice(field, parsed.value); };
    return <SliceRangeEditor kind={kind} label={field.label} from={input(initial.from)} to={input(initial.to)} single={field.set} exclusive
        bounds={bounds}
        onClear={() => run(() => slice.clear(field.fieldId))} clearDisabled={choice === undefined}
        {...(kind === "datetime" ? { defaultFrom: printFor(DateTimeType)(start) } : {})}
        proposal={(from, to) => {
            if (!read(from).success || (!field.set && !read(to).success)) return undefined;
            return proposalFor(slice, field, field.set ? variant("values", [literal(from)]) : variant("range", { from: literal(from), to: literal(to) }), words);
        }}
        onApply={(from, to) => run(() => {
            if (field.set) { slice.choose(field.fieldId, [literal(from)]); return; }
            if (bounds !== undefined) {
                const clamped = clampScalarRange(kind, from, to, bounds);
                if (clamped === undefined) throw new Error(`Enter a valid ${field.label} within the allowed bounds`);
                slice.range(field.fieldId, printRecordChoice(field, clamped[0]), printRecordChoice(field, clamped[1]));
                return;
            }
            slice.range(field.fieldId, literal(from), literal(to));
        })}>
        {kind === "datetime" && !result.ok && <RecordSliceFailure slice={slice} message="Could not load date span" />}
        {kind === "datetime" && !field.set && <DatePresets slice={slice} field={field} run={run} domain={domain} bounds={bounds} />}
    </SliceRangeEditor>;
}

/**
 * The same typed field editor inside a host-owned navigator or the Slice rail. A field's Clear is the row at its foot,
 * but for a search field (ruled 23 Nov 2026): the × in its box clears it, and a value beside the box a second press, so
 * no row stands under the box for its suggestions to open over.
 */
export function RecordSliceFieldEditor({ slice, field, source, bounds }: {
    slice: Bind; field: Field; source?: string | undefined; bounds?: SliceRangeBounds | undefined;
}) {
    useSliceReactivity(slice.key);
    const styles = useSlotRecipe({ key: "sliceEdit" })();
    const [error, setError] = useState<string>();
    const state = slice.read();
    const choice = state.where.get(field.fieldId);
    const scalar = ["datetime", "integer", "float"].includes(field.kind);
    const search = searchesField(slice, field);
    const run = (action: () => unknown) => {
        try { action(); setError(undefined); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not apply this choice"); }
    };
    return <Box css={styles.choiceList} data-record-slice-editor={field.fieldId} data-record-slice-source={source}>
            {field.set && <Box css={styles.hint}>Includes one value</Box>}
            {field.values.length > 0 && <KnownValues slice={slice} field={field} run={run} />}
            {search && <StringSearch slice={slice} field={field} run={run} />}
            {scalar && <ScalarRange slice={slice} field={field} choice={choice} run={run} bounds={bounds} />}
        {error !== undefined && <Box css={styles.hintError} role="alert">{error}</Box>}
        {!scalar && !search && <SliceFieldActions label={field.label} onClear={() => run(() => slice.clear(field.fieldId))} clearDisabled={choice === undefined} />}
    </Box>;
}

function FieldChip({ slice, field, source, bounds }: {
    slice: Bind; field: Field; source?: string | undefined; bounds?: SliceRangeBounds | undefined;
}) {
    useSliceReactivity(slice.key);
    const [open, setOpen] = useState(false);
    const words = useFormatters();
    const choice = slice.read().where.get(field.fieldId);
    const live = {
        label: recordChoiceChipLabel(field, choice, words),
        title: recordChoiceLabel(field, choice, words),
        active: choice !== undefined,
    };
    // Hold the rail and freeze the chip's displayed words while its popover is open so picking values never resizes or shifts the open dialog (#1673, #1819).
    const holdRail = useContext(SliceRailHold);
    const holding = useRef(holdRail);
    const holds = useRef(false);
    const letGo = useRef<() => void>(() => undefined);
    const afterPress = usePressWait();
    const [frozen, setFrozen] = useState<typeof live | null>(null);
    useLayoutEffect(() => { holding.current = holdRail; });
    useLayoutEffect(() => {
        if (open) {
            letGo.current();
            if (!holds.current) {
                holds.current = true;
                holding.current(true);
            }
            setFrozen((was) => was ?? live);
            return;
        }
        if (!holds.current) return;
        letGo.current = afterPress(() => {
            holds.current = false;
            setFrozen(null);
            holding.current(false);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- freeze the chip as it stood when the popover opened, not as edits change it
    }, [open]);
    useLayoutEffect(() => () => {
        letGo.current();
        if (holds.current) holding.current(false);
    }, []);
    const shown = frozen ?? live;
    return <SliceEditPopover open={open} onOpenChange={setOpen} label={field.label} trigger={
        <SliceFieldChip label={shown.label} title={shown.title} aria-label={shown.title} active={shown.active} caret
            data-chip-cut={shown.active ? "" : undefined} data-record-slice-field={field.fieldId} data-record-slice-source={source} />
    }>{open && <RecordSliceFieldEditor slice={slice} field={field} source={source} bounds={bounds} />}</SliceEditPopover>;
}

function Presets({ slice }: { slice: Bind }) {
    useSliceReactivity(slice.key);
    const state = slice.read();
    return <SliceChoiceGroup choices={slice.config.presets.map(p => ({ id: p.id, label: p.name,
        active: state.preset.type === "some" && state.preset.value === p.id }))} onPick={id => slice.togglePreset(id)} />;
}

/** A record field's rail descriptor: its words, icon and fold rank, the same in every host. */
function fieldDescriptor(slice: Bind, field: Field, kind: string, words: Formatters, attributes?: Readonly<Record<string, string>>): SliceRailDescriptor {
    const choice = slice.read().where.get(field.fieldId);
    const range = !field.set && ["datetime", "integer", "float"].includes(field.kind);
    const search = searchesField(slice, field);
    return { kind, label: field.label, icon: range ? faCalendar : search ? faMagnifyingGlass : faFilter,
        text: recordChoiceLabel(field, choice, words), active: choice !== undefined, rank: range ? 2 : search ? 1 : 3,
        ...(choice === undefined ? {} : { chipLabel: recordChoiceChipLabel(field, choice, words), choice: recordChoiceSummary(field, choice, words) }),
        ...(attributes === undefined ? {} : { attributes }) };
}

/** The fields a record Slice offers under the host's affordances. */
function offeredFields(slice: Bind, affordances: readonly string[], exclude?: readonly string[]): Field[] {
    return slice.config.fields.filter(field => !exclude?.includes(field.fieldId)).filter(field => affordances.includes("fields")
        || (affordances.includes("search") && slice.config.search.includes(field.fieldId))
        || (affordances.includes("range") && slice.config.range.type === "some" && slice.config.range.value === field.fieldId));
}

/** A list of words as one key: what a host's new array of the same words keeps a memo by. */
function wordsKey(list: readonly string[] | undefined): string {
    return list === undefined ? "" : list.join("\u0000");
}

/** A host's words for its sources — their nouns, what their counts are within — by source, as one key, in source order. */
function nounsKey(nouns: Readonly<Record<string, string>> | undefined): string {
    return nouns === undefined ? "" : Object.keys(nouns).sort().map(source => `${source}\u0001${nouns[source]}`).join("\u0000");
}

/**
 * Leaf watcher mounted via `record-summary`'s `keep` slot inside `Toolbar` so async count arrivals, retries,
 * and record mutations invalidate a folded `record-summary`'s cached width without subscribing or re-rendering
 * the host frame (#1343, #1344, #1398 CL9).
 */
function RecordSliceSummaryFoldWatcher({ slice }: { slice: Bind }) {
    const invalidateIfFolded = useToolbarFoldedInvalidate();
    const read = useCallback(() => {
        try {
            const count = slice.count();
            const total = slice.total();
            return `${count.type === "some" ? count.value : "?"}/${total.type === "some" ? total.value : "?"}`;
        } catch {
            return "err";
        }
    }, [slice]);
    const { result } = useTrackedEvaluation(read);
    const sig = result.ok ? `${slice.key}\u0001${result.value}` : `${slice.key}\u0001err`;
    const prev = useRef(sig);
    useLayoutEffect(() => {
        if (prev.current === sig) return;
        prev.current = sig;
        invalidateIfFolded?.("record-summary");
    }, [sig, invalidateIfFolded]);
    return null;
}

/**
 * Leaf watcher mounted via `record-summary`'s `keep` slot for multi-source `Slice.bindRecords` so async count
 * arrivals, retries, and record mutations invalidate a folded `record-summary` without re-rendering the host frame.
 */
function RecordSlicesSummaryFoldWatcher({ slices }: { slices: Product }) {
    const invalidateIfFolded = useToolbarFoldedInvalidate();
    const read = useCallback(() => slices.parts.map(part => {
        try {
            const count = part.slice.count();
            const total = part.slice.total();
            return `${part.slice.key}:${count.type === "some" ? count.value : "?"}/${total.type === "some" ? total.value : "?"}`;
        } catch {
            return `${part.slice.key}:err`;
        }
    }).join("\u0001"), [slices]);
    const { result } = useTrackedEvaluation(read);
    const sig = result.ok ? result.value : "err";
    const prev = useRef(sig);
    useLayoutEffect(() => {
        if (prev.current === sig) return;
        prev.current = sig;
        invalidateIfFolded?.("record-summary");
    }, [sig, invalidateIfFolded]);
    return null;
}

/**
 * Shared toolbar items used by every host of a record Slice. They are made
 * again only as the slice's state, its words or the host's options move
 * (#1398, CL9): a host drawn again with nothing of its rail moved hands its
 * toolbar the same items.
 */
export function useRecordSliceToolbarItems(slice: Bind | undefined, options: { persist?: SlicePersistMode; noun?: string; affordances?: readonly string[]; excludeFields?: readonly string[]; resolutions?: readonly ResolutionTag[] } = {}): ToolbarItem[] {
    const version = useSliceReactivity(slice?.key);
    const words = useFormatters();
    const persist = options.persist;
    useEffect(() => { if (slice !== undefined && persist !== undefined) enableRecordSlicePersistence(slice, persist); }, [slice, persist]);
    const noun = options.noun;
    const affordancesAt = wordsKey(options.affordances);
    const excludeAt = wordsKey(options.excludeFields);
    const resolutionsAt = wordsKey(options.resolutions);
    // What the rail is drawn from, made again as the slice's state moves (its version) or the host's options do.
    const made = useMemo(() => {
        const state = slice?.read();
        const affordances = options.affordances ?? ["fields", "presets", "summary"];
        const fields = slice === undefined ? [] : offeredFields(slice, affordances, options.excludeFields);
        const presets = affordances.includes("presets") && (slice?.config.presets.length ?? 0) > 0;
        const resolution = affordances.includes("resolution") && slice?.config.range.type === "some"
            && slice.config.fields.some(field => field.fieldId === slice.config.range.value && field.kind === "datetime" && !field.set);
        const resolutions = options.resolutions ?? ["auto", "hour", "day", "week", "month", "quarter", "year"];
        const byKind = new Map(fields.map(field => [`field:${field.fieldId}`, field]));
        const kinds = [...byKind.keys(), ...(presets ? ["presets"] : []), ...(resolution && resolutions.length > 0 ? ["resolution"] : [])];
        const summary = slice !== undefined && affordances.includes("summary") ? <RecordSliceSummary slice={slice} {...(noun === undefined ? {} : { noun })} /> : undefined;
        const model = slice === undefined || state === undefined ? undefined : {
            // The rail's own choices: each field it offers that holds one — never a field it leaves out, a window among them.
            version, activeCount: fields.filter(field => state.where.has(field.fieldId)).length, clear: () => { slice.clearAll(); },
            status: summary,
            footStatus: summary,
            describe: (kind: string): SliceRailDescriptor => {
                if (kind === "resolution") return { kind, label: "Resolution", icon: faCalendar, text: state.resolution.type === "some" ? `Resolution: ${state.resolution.value.type}` : "Auto", active: state.resolution.type === "some", rank: 2 };
                const field = byKind.get(kind);
                if (field === undefined) {
                    const selected = state.preset.type === "some" ? slice.config.presets.find(p => p.id === state.preset.value) : undefined;
                    return { kind, label: "Presets", icon: faUsers, text: selected === undefined ? "Presets" : `Presets: ${selected.name}`, active: selected !== undefined, rank: 3,
                        ...(selected === undefined ? {} : { choice: selected.name }) };
                }
                return fieldDescriptor(slice, field, kind, words);
            },
            renderEditor: (kind: string) => {
                if (kind === "resolution") return <ResolutionSeg options={resolutions} active={state.resolution.type === "some" ? state.resolution.value.type : undefined}
                    onPick={tag => slice.setResolution(some(variant(tag, null)))} />;
                const field = byKind.get(kind);
                return field === undefined ? <Presets slice={slice} /> : <RecordSliceFieldEditor slice={slice} field={field} />;
            },
            render: (kind: string) => {
                if (kind === "resolution") return <ResolutionSeg options={resolutions} active={state.resolution.type === "some" ? state.resolution.value.type : undefined}
                    onPick={tag => slice.setResolution(some(variant(tag, null)))} />;
                const field = byKind.get(kind);
                return field === undefined ? <Presets slice={slice} /> : <FieldChip slice={slice} field={field} />;
            },
        };
        return { model, clusters: [{ key: "record-slice", kinds }], summary };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the slice's state is its version; the options are read by what they hold
    }, [slice, version, words, noun, affordancesAt, excludeAt, resolutionsAt]);
    const items = useSliceRailItems(made.model, made.clusters);
    const phoneStyles = useSlotStyles("toolbarPhone");
    // The summary folds after every step of the rail, whose editor keeps it, and before the host's own items; a phone's
    // row draws it as its count line, after the views (`Mobile Builder Frame Spec.md` FR2).
    return useMemo(() => (made.summary === undefined || slice === undefined ? items
        : [...items, { key: "record-summary", side: "end" as const, rank: SUMMARY_RANK, forms: [made.summary, null],
            version: `${slice.key}\u0000${version}\u0000${words.locale}\u0000${noun ?? ""}`,
            keep: <RecordSliceSummaryFoldWatcher slice={slice} />,
            phone: { form: <Box as="span" css={phoneStyles.count} data-toolbar-count="">{made.summary}</Box>, shrink: true } }]),
    [items, made.summary, slice, version, words.locale, noun, phoneStyles]);
}

/** A preset over several records: selected when every part holds it; a pick is the product's own toggle. */
function ProductPresets({ slices }: { slices: Product }) {
    useSlicesReactivity(slices.parts.map(part => part.slice.key));
    return <SliceChoiceGroup choices={slices.presets.map(p => ({ id: p.id, label: p.name, active: productPreset(slices) === p.id }))}
        onPick={id => slices.togglePreset(id)} />;
}

/** The preset every part holds, if one does. */
function productPreset(slices: Product): string | undefined {
    const [first, ...rest] = slices.parts.map(part => part.slice.read().preset);
    return first?.type === "some" && rest.every(preset => preset.type === "some" && preset.value === first.value) ? first.value : undefined;
}

/** No chip of a host's in the rail. */
const NO_EXTRAS: readonly SliceRailExtra[] = [];

/**
 * Toolbar items for a narrowing over several records (`Slice.bindRecords`):
 * one rail, each source's field chips in source order, the presets over
 * them, one Clear all, and one summary naming the sources a narrowing hides
 * rows of (#1358). A source's icon marks its fields' chips; folded, with
 * fields from more than one source, the editor heads each source's fields
 * with its name, its icon and its count — the total, or `N of M` while
 * narrowed — then the presets with `Presets` (#1339, #1358); a line under the
 * fields names what no heading counts that a narrowing hides rows of. A
 * host's chips that ride in the rail (`extras`, east-workspace#1844: the
 * Record's hidden columns) come after the presets and fold with them, each one
 * line of the editor; with no slice, the rail is those chips alone.
 *
 * @param slices - The product's handle; undefined mounts nothing of a narrowing
 * @param options - Persistence for every part, the noun counting and, without a label of its own, heading each source (by its name), the affordances, fields to leave out (as `source.field`), what a source's count is said to be within in place of its total (by its name), and the host's chips in the rail — the same array while what they show holds
 * @returns Items for the host's one Toolbar
 */
export function useRecordSlicesToolbarItems(slices: Product | undefined, options: {
    persist?: SlicePersistMode; nouns?: Readonly<Record<string, string>>; affordances?: readonly string[]; excludeFields?: readonly string[];
    within?: Readonly<Record<string, string>> | undefined; extras?: readonly SliceRailExtra[] | undefined;
    rangeBounds?: Readonly<Record<string, SliceRangeBounds>> | undefined;
} = {}): ToolbarItem[] {
    const version = useSlicesReactivity(slices?.parts.map(part => part.slice.key) ?? []);
    const words = useFormatters();
    const persist = options.persist;
    useEffect(() => {
        if (slices === undefined || persist === undefined) return;
        for (const part of slices.parts) enableRecordSlicePersistence(part.slice, persist);
    }, [slices, persist]);
    const nounsAt = nounsKey(options.nouns);
    const withinAt = nounsKey(options.within);
    const affordancesAt = wordsKey(options.affordances);
    const excludeAt = wordsKey(options.excludeFields);
    const rangeBounds = options.rangeBounds;
    const boundsAt = rangeBounds === undefined ? "" : Object.entries(rangeBounds)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, b]) => `${k}:${b.min ?? ""}..${b.max ?? ""}`)
        .join("\u0000");
    const extras = options.extras ?? NO_EXTRAS;
    // What the rail is drawn from, made again as a source's state moves (the version) or the host's options do (#1398,
    // CL9): a host drawn again at each window landing hands its toolbar the same items.
    const made = useMemo(() => {
        const nouns = options.nouns;
        const within = options.within;
        const affordances = options.affordances ?? ["fields", "presets", "summary"];
        const entries = slices?.parts.flatMap(part => offeredFields(part.slice, affordances,
            options.excludeFields?.filter(name => name.startsWith(`${part.source}.`)).map(name => name.slice(part.source.length + 1)))
            .map(field => ({ kind: `field:${part.source}.${field.fieldId}`, part, field }))) ?? [];
        const byKind = new Map(entries.map(entry => [entry.kind, entry]));
        const presets = slices !== undefined && affordances.includes("presets") && slices.presets.length > 0 ? slices : undefined;
        // The host's chips, after the presets: each by its kind (A6-9).
        const byExtra = new Map(extras.map(extra => [extra.descriptor.kind, extra]));
        const kinds = [...byKind.keys(), ...(presets !== undefined ? ["presets"] : []), ...byExtra.keys()];
        // Fields from more than one source are headed by their source; the presets, over them all, by their own.
        const headings = [...new Set(entries.map(entry => entry.part.source))];
        const headed = headings.length > 1;
        // Counted as the summary affordance asks (#1358): in the editor, each headed source in its heading, and what no
        // heading counts on a line under the fields; on the toolbar, every source a narrowing hides rows of.
        const counted = slices !== undefined && affordances.includes("summary");
        const summary = counted ? <RecordSlicesSummary slices={slices} nouns={nouns} within={within} /> : undefined;
        const phoneSummary = counted ? <RecordSlicesSummary slices={slices} nouns={nouns} within={within} whole /> : undefined;
        const status = counted ? <RecordSlicesSummary slices={slices} nouns={nouns} within={within} except={headed ? headings : []} /> : undefined;
        // A version the host's chips' words move too, so the toolbar measures the rail's forms again as they change.
        const extrasAt = extras.map(extra => `${extra.descriptor.kind}\u0001${extra.descriptor.text}`).join("\u0000");
        const model: SliceRailModel | undefined = slices === undefined && extras.length === 0 ? undefined : {
            version: extras.length === 0 ? version : `${version}\u0000${extrasAt}`,
            // The rail's own choices: each field it lists that holds one — never a source's window, which the host's
            // navigation writes and the rail leaves out (`excludeFields`), nor any other field it does not offer, nor a
            // host's chip, which narrows nothing.
            activeCount: entries.filter(entry => entry.part.slice.read().where.has(entry.field.fieldId)).length,
            ...(slices === undefined ? {} : { clear: () => { slices.clearAll(); } }),
            status,
            footStatus: phoneSummary,
            describe: (kind: string): SliceRailDescriptor => {
                const extra = byExtra.get(kind);
                if (extra !== undefined) return extra.descriptor;
                const entry = byKind.get(kind);
                if (entry === undefined) {
                    const id = presets === undefined ? undefined : productPreset(presets);
                    const selected = id === undefined ? undefined : presets?.presets.find(p => p.id === id);
                    return { kind, label: "Presets", icon: faUsers, text: selected === undefined ? "Presets" : `Presets: ${selected.name}`, active: selected !== undefined, rank: 3,
                        ...(selected === undefined ? {} : { choice: selected.name }),
                        ...(headed ? { group: { key: "presets", label: "Presets" } } : {}) };
                }
                const field = fieldDescriptor(entry.part.slice, entry.field, kind, words,
                    { "data-record-slice-source": entry.part.source, "data-record-slice-field": entry.field.fieldId });
                const icon = sourceIcon(entry.part);
                return { ...field, ...(icon === undefined ? {} : { icon }),
                    ...(headed ? { group: { key: `source:${entry.part.source}`, label: sourceHeading(entry.part, nouns), icon,
                        ...(counted ? { count: <RecordSourceCount slice={entry.part.slice} /> } : {}) } } : {}) };
            },
            renderEditor: (kind: string) => {
                const entry = byKind.get(kind);
                if (entry !== undefined) return <RecordSliceFieldEditor slice={entry.part.slice} field={entry.field} source={entry.part.source} bounds={rangeBounds?.[`${entry.part.source}.${entry.field.fieldId}`]} />;
                return presets === undefined ? null : <ProductPresets slices={presets} />;
            },
            renderLine: (kind: string, close: () => void) => byExtra.get(kind)?.chip(close),
            render: (kind: string) => {
                const extra = byExtra.get(kind);
                if (extra !== undefined) return extra.chip(undefined);
                const entry = byKind.get(kind);
                if (entry !== undefined) return <FieldChip slice={entry.part.slice} field={entry.field} source={entry.part.source} bounds={rangeBounds?.[`${entry.part.source}.${entry.field.fieldId}`]} />;
                return presets === undefined ? null : <ProductPresets slices={presets} />;
            },
        };
        return { model, clusters: [{ key: "record-slices", kinds }], summary, phoneSummary };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the sources' state is the version; the options are read by what they hold
    }, [slices, version, words, nounsAt, withinAt, affordancesAt, excludeAt, boundsAt, extras]);
    const items = useSliceRailItems(made.model, made.clusters);
    const phoneStyles = useSlotStyles("toolbarPhone");
    const partKeys = slices?.parts.map(part => part.slice.key).join("\u0001") ?? "";
    // As one record's: after every step of the rail, before the host's own items; a phone's row's count line.
    return useMemo(() => (made.summary === undefined || slices === undefined ? items
        : [...items, { key: "record-summary", side: "end" as const, rank: SUMMARY_RANK, forms: [made.summary, null],
            version: `${partKeys}\u0000${version}\u0000${words.locale}\u0000${nounsAt}\u0000${withinAt}`,
            keep: <RecordSlicesSummaryFoldWatcher slices={slices} />,
            phone: { form: <Box as="span" css={phoneStyles.count} data-toolbar-count="">{made.phoneSummary}</Box>, shrink: true } }]),
    [items, made.summary, made.phoneSummary, slices, partKeys, version, words.locale, nounsAt, withinAt, phoneStyles]);
}
