/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Button, useSlotRecipe } from "@chakra-ui/react";
import { CalendarDateTime } from "@internationalized/date";
import { DateTimeType, IntegerType, FloatType, compareFor, defaultValue, parseFor, printFor, some, variant } from "@elaraai/east";
import { Input } from "@elaraai/east-ui/internal";
import { EastChakraIntegerInput, EastChakraFloatInput } from "../../forms/input/index.js";
import { CompoundDateField, CompoundDateInput, CompoundDateSegment } from "../../forms/input/date/index.js";
import { useFormatters } from "../../format/index.js";
import { SliceChoiceGroup, SliceFieldActions } from "../choice.js";

export type SliceRangeKind = "datetime" | "integer" | "float";
/** Optional hard lower/upper limits for numeric or datetime (UTC ms) range inputs and brushes (#1985). */
export interface SliceRangeBounds {
    readonly min?: number | undefined;
    readonly max?: number | undefined;
}
const READ = { datetime: parseFor(DateTimeType), integer: parseFor(IntegerType), float: parseFor(FloatType) };
const PRINT = { datetime: printFor(DateTimeType), integer: printFor(IntegerType), float: printFor(FloatType) };
const dateEqual = compareFor(DateTimeType);
const integerEqual = compareFor(IntegerType);
const floatEqual = compareFor(FloatType);
type Period = "day" | "week" | "month" | "custom";
const PERIODS = [{ id: "day", label: "1 day" }, { id: "week", label: "1 week" }, { id: "month", label: "1 month" }, { id: "custom", label: "Custom" }] as const;
const calendarDate = (d: Date) => new CalendarDateTime(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
const hasTime = (text: string) => { const d = READ.datetime(text); return d.success && (d.value.getUTCHours() !== 0 || d.value.getUTCMinutes() !== 0); };
function periodEnd(from: string, period: Period, exclusive: boolean): string | undefined {
    const start = READ.datetime(from);
    if (!start.success || period === "custom") return undefined;
    const end = calendarDate(start.value).add(period === "month" ? { months: 1 } : { days: period === "week" ? 7 : 1 }).toDate("UTC");
    return PRINT.datetime(exclusive ? end : new Date(end.getTime() - 1));
}
function periodOf(from: string, to: string, exclusive: boolean): Period {
    return PERIODS.find(p => p.id !== "custom" && periodEnd(from, p.id, exclusive) === to)?.id ?? "custom";
}
/** The last included instant of an exclusive datetime end (`30/11 00:00` → `29/11 23:59:59.999`, #1819). */
function inclusiveEnd(to: string): string {
    const parsed = READ.datetime(to);
    return parsed.success ? PRINT.datetime(new Date(parsed.value.getTime() - 1)) : to;
}
/** Convert an edited inclusive datetime end back to its stored exclusive bound: next UTC midnight (clamped to `maxBound` when the day starts before it) in day mode, +1ms in time mode (#1819, #1985). */
function exclusiveEnd(shown: string, time: boolean, maxBound?: number): string {
    const parsed = READ.datetime(shown);
    if (!parsed.success) return shown;
    const d = parsed.value;
    if (time) return PRINT.datetime(new Date(d.getTime() + 1));
    const dayStartMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const nextMidnightMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
    const endMs = maxBound !== undefined && Number.isFinite(maxBound) && dayStartMs < maxBound && nextMidnightMs > maxBound
        ? maxBound
        : nextMidnightMs;
    return PRINT.datetime(new Date(endMs));
}

/** Typed bounds shared by local and record adapters; all text uses East's codecs. */
export interface SliceRangeEditorProps {
    kind: SliceRangeKind; from: string; to: string; label: string;
    single?: boolean; exclusive?: boolean; immediate?: boolean;
    onApply: (from: string, to: string) => void;
    onClear?: () => void;
    clearDisabled?: boolean;
    children?: ReactNode;
    proposal?: (from: string, to: string) => { hint?: string; disabled: boolean } | undefined;
    /** Suggested draft only; opening an unfiltered field never applies these bounds. */
    defaultFrom?: string;
    defaultTo?: string;
    /** Optional hard lower/upper limits for numeric or datetime (UTC ms) ranges (#1985). */
    bounds?: SliceRangeBounds | undefined;
}

/** Render a typed bound using existing numeric inputs or the shared date field. */
function BoundInput({ kind, value, label, time, bounds, exclusiveMax = false, onChange, onCompleteChange }: {
    kind: SliceRangeKind; value: string; label: string; time: boolean; bounds?: SliceRangeBounds | undefined; exclusiveMax?: boolean;
    onChange: (text: string) => void; onCompleteChange: (complete: boolean) => void;
}) {
    const dateStyles = useSlotRecipe({ key: "dateField" })({ size: "sm" });
    // Stable while a segment is incomplete: a fresh CalendarDateTime would
    // reset React Aria's draft whenever completeness changes in the parent.
    const date = useMemo(() => {
        const read = kind === "datetime" ? READ.datetime(value) : undefined;
        const d = read?.success ? read.value : undefined;
        return d === undefined ? undefined : calendarDate(d);
    }, [kind, value]);
    const minDate = useMemo(() => (
        kind === "datetime" && bounds?.min !== undefined && Number.isFinite(bounds.min)
            ? calendarDate(new Date(bounds.min))
            : undefined
    ), [kind, bounds?.min]);
    const maxDate = useMemo(() => (
        kind === "datetime" && bounds?.max !== undefined && Number.isFinite(bounds.max)
            ? calendarDate(new Date(exclusiveMax ? bounds.max - 1 : bounds.max))
            : undefined
    ), [kind, bounds?.max, exclusiveMax]);
    useEffect(() => { if (kind !== "datetime") onCompleteChange(true); }, [kind, onCompleteChange]);
    if (kind === "datetime") {
        return <Box css={dateStyles.shell}><CompoundDateField size="sm" aria-label={label}
            {...(date === undefined ? {} : { value: date })}
            {...(minDate === undefined ? {} : { minValue: minDate })}
            {...(maxDate === undefined ? {} : { maxValue: maxDate })}
            granularity={time ? "minute" : "day"} hourCycle={24} onCompleteChange={onCompleteChange}
            onChange={next => onChange(next === null ? "" : PRINT.datetime(next.toDate("UTC")))}>
            <CompoundDateInput>{({ segment }) => <CompoundDateSegment segment={segment} />}</CompoundDateInput>
        </CompoundDateField></Box>;
    }
    const draft = { text: value, label, onChange };
    const style = some({ ...defaultValue(Input.Types.Style), size: some(variant("sm", null)) });
    if (kind === "integer") {
        const min = bounds?.min !== undefined && Number.isFinite(bounds.min) ? some(BigInt(Math.ceil(bounds.min))) : defaultValue(Input.Types.Integer).min;
        const max = bounds?.max !== undefined && Number.isFinite(bounds.max) ? some(BigInt(Math.floor(bounds.max))) : defaultValue(Input.Types.Integer).max;
        return <EastChakraIntegerInput value={{ ...defaultValue(Input.Types.Integer), min, max, style }} draft={draft} clampOnBlur={false} />;
    }
    const min = bounds?.min !== undefined && Number.isFinite(bounds.min) ? some(bounds.min) : defaultValue(Input.Types.Float).min;
    const max = bounds?.max !== undefined && Number.isFinite(bounds.max) ? some(bounds.max) : defaultValue(Input.Types.Float).max;
    return <EastChakraFloatInput value={{ ...defaultValue(Input.Types.Float), min, max, style }} draft={draft} clampOnBlur={false} />;
}

/** Keep invalid/partial input local and commit only complete, ordered bounds. */
export function SliceRangeEditor({ kind, from: initialFrom, to: initialTo, label, single = false, exclusive = false,
    immediate = false, onApply, onClear, clearDisabled, children, proposal, defaultFrom, defaultTo, bounds }: SliceRangeEditorProps) {
    const styles = useSlotRecipe({ key: "sliceEdit" })();
    const words = useFormatters();
    const [today] = useState(() => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return PRINT.datetime(d); });
    const suggestedFrom = initialFrom || (kind === "datetime" ? defaultFrom ?? today : "");
    const suggestedTo = initialTo || (kind === "datetime" ? defaultTo ?? periodEnd(suggestedFrom, "week", exclusive) ?? "" : "");
    const [from, setFrom] = useState(suggestedFrom);
    const [to, setTo] = useState(suggestedTo);
    const suggestedPeriod = periodOf(suggestedFrom, suggestedTo, exclusive);
    const suggestedTime = hasTime(suggestedFrom) || (suggestedPeriod === "custom" && hasTime(suggestedTo));
    const [period, setPeriod] = useState<Period>(suggestedPeriod);
    const [time, setTime] = useState(suggestedTime);
    const edited = useRef(false);
    const external = useRef({ from: initialFrom, to: initialTo });
    const [fromComplete, setFromComplete] = useState(true);
    const [toComplete, setToComplete] = useState(true);
    const fromCompletion = useCallback((complete: boolean) => { setFromComplete(complete); if (!complete) edited.current = true; }, []);
    const toCompletion = useCallback((complete: boolean) => { setToComplete(complete); if (!complete) edited.current = true; }, []);
    useEffect(() => {
        const changed = external.current.from !== initialFrom || external.current.to !== initialTo;
        external.current = { from: initialFrom, to: initialTo };
        if (changed) edited.current = false;
        if (edited.current) return;
        setFrom(suggestedFrom); setTo(suggestedTo);
        setPeriod(suggestedPeriod); setTime(suggestedTime);
    }, [initialFrom, initialTo, suggestedFrom, suggestedTo, suggestedPeriod, suggestedTime]);
    // Exclusive datetime ranges display and accept the last included day/instant ("To 29/11", "Through …") while keeping the stored exclusive timestamp unchanged (#1819).
    const dateExclusive = exclusive && kind === "datetime";
    const exclusiveDisplay = exclusive && kind !== "datetime";
    const numOf = (value: Date | bigint | number): number => value instanceof Date ? value.getTime() : Number(value);
    const withinBounds = (value: number, strictMax = false): boolean => (
        (bounds?.min === undefined || value >= bounds.min)
        && (bounds?.max === undefined || (strictMax ? value < bounds.max : value <= bounds.max))
    );
    const valid = (a: string, b: string): boolean => {
        const l = READ[kind](a);
        if (!l.success) return false;
        if (bounds !== undefined && !withinBounds(numOf(l.value as Date | bigint | number), single && dateExclusive)) return false;
        if (single) return true;
        const r = READ[kind](b);
        if (!r.success) return false;
        if (bounds !== undefined && !withinBounds(numOf(r.value as Date | bigint | number))) return false;
        const order = kind === "datetime" ? dateEqual(l.value as Date, r.value as Date)
            : kind === "integer" ? integerEqual(l.value as bigint, r.value as bigint) : floatEqual(l.value as number, r.value as number);
        return exclusive ? order < 0 : order <= 0;
    };
    const formatBound = (value: number, upper: boolean): string => {
        if (kind !== "datetime") return words.number(value);
        const d = new Date(upper && dateExclusive ? value - 1 : value);
        if (time) return words.dateTime(d);
        if (upper && dateExclusive) return words.date(d);
        return d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 ? words.dateTime(d) : words.date(d);
    };
    const boundsLabel = bounds !== undefined
        ? (bounds.min !== undefined && bounds.max !== undefined
            ? ` within ${formatBound(bounds.min, false)} to ${formatBound(bounds.max, true)}`
            : bounds.min !== undefined ? ` at least ${formatBound(bounds.min, false)}`
                : bounds.max !== undefined ? ` at most ${formatBound(bounds.max, true)}` : "")
        : "";
    const complete = valid(from, to) && fromComplete && (single || toComplete);
    const change = (a: string, b: string, otherComplete: boolean) => { edited.current = true; setFrom(a); setTo(b); if (immediate && otherComplete && valid(a, b) && !proposal?.(a, b)?.disabled) onApply(a, b); };
    const proposed = complete ? proposal?.(from, to) : undefined;
    const shownTo = dateExclusive ? inclusiveEnd(to) : to;
    const end = kind === "datetime" ? READ.datetime(shownTo) : undefined;
    return <Box css={styles.choiceList}>
        {children}
        <Box css={styles.field}><Box as="span" css={styles.fieldLabel}>{single ? "Value" : kind === "datetime" ? "Start" : "From"}</Box>
            <BoundInput kind={kind} value={from} time={time} bounds={bounds} exclusiveMax={dateExclusive} label={`${label} ${single ? "value" : "from"}`} onChange={v => change(v, kind === "datetime" && !single ? periodEnd(v, period, exclusive) ?? to : to, single || toComplete)} onCompleteChange={fromCompletion} /></Box>
        {kind === "datetime" && !single && <Box css={styles.field}>
            <Box as="span" css={styles.fieldLabel}>Duration</Box>
            <SliceChoiceGroup choices={PERIODS.map(p => ({ ...p, active: p.id === period }))} onPick={id => {
                edited.current = true;
                const next = id as Period; setPeriod(next); const end = periodEnd(from, next, exclusive);
                if (end !== undefined) { setToComplete(true); change(from, end, fromComplete); }
            }} />
        </Box>}
        {!single && (kind !== "datetime" || period === "custom") && <Box css={styles.field}><Box as="span" css={styles.fieldLabel}>{exclusiveDisplay ? "Until (exclusive)" : "To"}</Box>
            <BoundInput kind={kind} value={shownTo} time={time} bounds={bounds} exclusiveMax={dateExclusive} label={`${label} ${exclusiveDisplay ? "until" : "to"}`} onChange={v => change(from, dateExclusive ? exclusiveEnd(v, time, bounds?.max) : v, fromComplete)} onCompleteChange={toCompletion} /></Box>}
        {kind === "datetime" && <Box css={styles.hintRow}>
            {end?.success && !single && <Box css={styles.hint}>Through {time ? words.dateTime(end.value) : words.weekdayDate(end.value)}</Box>}
            <Button size="xs" variant="ghost" aria-pressed={time} onClick={() => {
                edited.current = true; setTime(!time);
                if (time) {
                    const midnight = (text: string) => { const parsed = READ.datetime(text); if (!parsed.success) return text; parsed.value.setUTCHours(0, 0, 0, 0); return PRINT.datetime(parsed.value); };
                    const start = midnight(from);
                    const dayEnd = exclusive ? exclusiveEnd(inclusiveEnd(to), false, bounds?.max) : midnight(to);
                    change(start, single ? start : periodEnd(start, period, exclusive) ?? dayEnd, fromComplete && (single || toComplete));
                }
            }}>Include time</Button>
        </Box>}
        {proposed?.hint && <Box css={styles.hint}>{proposed.hint}</Box>}
        {!complete && <Box css={styles.hint}>Enter {single ? `a valid value${boundsLabel}` : exclusiveDisplay ? `valid bounds${boundsLabel} with From before Until` : `valid bounds${boundsLabel} with From at or before To`}.</Box>}
        <SliceFieldActions label={label} {...(onClear === undefined ? {} : { onClear })}
            {...(clearDisabled === undefined ? {} : { clearDisabled })}
            {...(immediate ? {} : { onApply: () => onApply(from, to), applyDisabled: !complete || proposed?.disabled === true })} />
    </Box>;
}
