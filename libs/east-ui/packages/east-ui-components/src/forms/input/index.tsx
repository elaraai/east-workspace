/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { memo, useMemo, useCallback, useState, useRef, useEffect, type ChangeEvent, type FocusEvent, type KeyboardEvent } from "react";
import { Input as ChakraInput, NumberInput as ChakraNumberInput, type InputProps, type NumberInputRootProps, type SystemStyleObject, Box, useFieldContext, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faChevronUp } from "@fortawesome/free-solid-svg-icons";
import { equalFor, equivalentFor, parseFor, printFor, FloatType, IntegerType, type ValueTypeOf } from "@elaraai/east";
import { Input } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";
import { useFieldNaming } from "../../hooks/useFieldNaming";
import { useValueSync } from "../../hooks/useValueSync";
import { CalendarDate, Time, type DateValue } from "@internationalized/date";
import {
    CompoundDateField,
    CompoundDateInput,
    CompoundDateSegment,
    TimeField,
    TimeInput,
    TimeSegment,
} from "./date";

/** East's own printers and parsers for the numbers the inputs edit: a value
 *  shows as East prints it, and an entry becomes an East value only when East
 *  reads it — an Integer in 64-bit range, a Float in East's grammar. */
const printInteger = printFor(IntegerType);
const readInteger = parseFor(IntegerType);
const printFloat = printFor(FloatType);
const readFloat = parseFor(FloatType);
const integerEqual = equalFor(IntegerType);
const floatEqual = equalFor(FloatType);

/**
 * A number input's props after its value's data changed: the new value's —
 * but the box's text kept as typed when it already reads the new number, the
 * host writing back the number just typed (#1211). Rewritten mid-entry
 * (`3` → `3.00`, `03` → `3`), the box's caret would no longer follow the
 * text, and the next key would be lost. Any other number replaces the text.
 */
function keepTyped<T>(prev: NumberInputRootProps, next: NumberInputRootProps, number: T, read: (text: string) => { success: true; value: T } | { success: false }, equal: (a: T, b: T) => boolean): NumberInputRootProps {
    const held = read(prev.value ?? "");
    return held.success && equal(held.value, number) ? { ...next, value: prev.value } : next;
}

const stringInputEqual = equivalentFor(Input.Types.String);
const stringInputDataEqual = equalFor(Input.Types.String);
/** East StringInput value type */
export type StringInputValue = ValueTypeOf<typeof Input.Types.String>;

/** Map an Input value's `style` sub-struct to Chakra `<Input>` props. */
function inputStyleProps(styleOpt: StringInputValue["style"]): Partial<InputProps> {
    const style = getSomeorUndefined(styleOpt);
    if (!style) return {};
    const variantTag = getSomeorUndefined(style.variant)?.type;
    const sizeTag = getSomeorUndefined(style.size)?.type;
    const colour = getSomeorUndefined(style.color);
    const background = getSomeorUndefined(style.background);
    const borderColor = getSomeorUndefined(style.borderColor);
    const focusBorderColor = getSomeorUndefined(style.focusBorderColor);
    const autoFocus = getSomeorUndefined(style.autoFocus);
    const out: Partial<InputProps> = {};
    if (variantTag) out.variant = variantTag;
    if (sizeTag) out.size = sizeTag;
    if (colour) out.color = colour;
    if (background) out.bg = background;
    if (borderColor) out.borderColor = borderColor;
    if (focusBorderColor) out._focus = { borderColor: focusBorderColor, boxShadow: `0 0 0 1px ${focusBorderColor}` };
    if (autoFocus) out.autoFocus = autoFocus;
    return out;
}

/**
 * Converts an East UI StringInput value to Chakra UI Input props.
 */
export function toChakraStringInput(value: StringInputValue): InputProps {
    return {
        value: value.value,
        placeholder: getSomeorUndefined(value.placeholder),
        ...inputStyleProps(value.style),
        maxLength: getSomeorUndefined(value.maxLength) !== undefined ? Number(getSomeorUndefined(value.maxLength)) : undefined,
        pattern: getSomeorUndefined(value.pattern),
        disabled: getSomeorUndefined(value.disabled),
    };
}


export interface EastChakraStringInputProps {
    value: StringInputValue;
}

/**
 * Renders an East UI StringInput value using Chakra UI Input component.
 */
export const EastChakraStringInput = memo(function EastChakraStringInput({ value }: EastChakraStringInputProps) {
    const [props, setProps] = useState(toChakraStringInput(value));
    const onChangeFn = useMemo(() => getSomeorUndefined(value.onChange), [value.onChange]);
    const onBlurFn = useMemo(() => getSomeorUndefined(value.onBlur), [value.onBlur]);
    const onFocusFn = useMemo(() => getSomeorUndefined(value.onFocus), [value.onFocus]);

    useValueSync(value, stringInputDataEqual, () => setProps(toChakraStringInput(value)));

    const handleChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
        const next = e.target.value;
        setProps(prev => ({ ...prev, value: next }));
        if (onChangeFn) {
            queueMicrotask(() => onChangeFn(next));
        }
    }, [onChangeFn]);

    const handleBlur = useCallback((_e: FocusEvent<HTMLInputElement>) => {
        if (onBlurFn) {
            queueMicrotask(() => onBlurFn());
        }
    }, [onBlurFn]);

    const handleFocus = useCallback((_e: FocusEvent<HTMLInputElement>) => {
        if (onFocusFn) {
            queueMicrotask(() => onFocusFn());
        }
    }, [onFocusFn]);


    return <ChakraInput
        {...props}
        onChange={handleChange}
        onBlur={handleBlur}
        onFocus={handleFocus}
    />
}, (prev, next) => stringInputEqual(prev.value, next.value));

const integerInputEqual = equivalentFor(Input.Types.Integer);
const integerInputDataEqual = equalFor(Input.Types.Integer);

/** East IntegerInput value type */
export type IntegerInputValue = ValueTypeOf<typeof Input.Types.Integer>;


/** Map an Input value's `style` sub-struct to `NumberInput.Root` props. The
 *  numeric figure treatment lives in the `numberInput` recipe; only the
 *  `dirty` variant and the colour escape hatches pass through. */
function numberStyleProps(styleOpt: StringInputValue["style"]): Partial<NumberInputRootProps> {
    const style = getSomeorUndefined(styleOpt);
    if (!style) return {};
    const sizeTag = getSomeorUndefined(style.size)?.type;
    const colour = getSomeorUndefined(style.color);
    const background = getSomeorUndefined(style.background);
    const borderColor = getSomeorUndefined(style.borderColor);
    const focusBorderColor = getSomeorUndefined(style.focusBorderColor);
    const out: Partial<NumberInputRootProps> = {};
    if (sizeTag) out.size = sizeTag as NumberInputRootProps["size"];
    if (colour) out.color = colour;
    if (background) out.bg = background;
    if (borderColor) out.borderColor = borderColor;
    if (focusBorderColor) out._focusWithin = { borderColor: focusBorderColor, boxShadow: `0 0 0 1px ${focusBorderColor}` };
    return out;
}

/**
 * Converts an East UI IntegerInput value to Chakra UI NumberInput.Root props.
 */
export function toChakraIntegerInput(value: IntegerInputValue): NumberInputRootProps {
    return {
        value: printInteger(value.value),
        min: getSomeorUndefined(value.min) !== undefined ? Number(getSomeorUndefined(value.min)) : undefined,
        max: getSomeorUndefined(value.max) !== undefined ? Number(getSomeorUndefined(value.max)) : undefined,
        step: getSomeorUndefined(value.step) !== undefined ? Number(getSomeorUndefined(value.step)) : 1,
        ...numberStyleProps(value.style),
        disabled: getSomeorUndefined(value.disabled),
    };
}

/** Raw edit state lets a form retain empty/invalid text without committing a stale number. */
export interface NumericInputDraft { text: string; label: string; onChange: (text: string) => void }
export interface EastChakraIntegerInputProps {
    value: IntegerInputValue;
    draft?: NumericInputDraft;
    /** Told the box's text as each change lands — an empty or a partial one among them, which the value's `onChange` never hears. */
    onText?: ((text: string) => void) | undefined;
    /**
     * Whether a number its bounds don't hold is clamped to them as the keyboard leaves the box — the input's own way,
     * by default — or kept as it is, for a host that says it is out of range itself. Its steps keep to them either way.
     */
    clampOnBlur?: boolean | undefined;
    /** Whether the input holds no value yet (renders blank `""` instead of `value.value`, directly typeable). */
    empty?: boolean | undefined;
}


/**
 * Renders an East UI IntegerInput value using Chakra UI Input component.
 */
export const EastChakraIntegerInput = memo(function EastChakraIntegerInput({ value, draft, onText, clampOnBlur, empty = false }: EastChakraIntegerInputProps) {
    const [props, setProps] = useState(() => ({ ...toChakraIntegerInput(value), ...(empty ? { value: "" } : {}) }));
    const draftStyles = useSlotRecipe({ key: "numberInput" })({ size: props.size ?? "md" });
    const onChangeFn = useMemo(() => getSomeorUndefined(value.onChange), [value.onChange]);
    const onBlurFn = useMemo(() => getSomeorUndefined(value.onBlur), [value.onBlur]);
    const onFocusFn = useMemo(() => getSomeorUndefined(value.onFocus), [value.onFocus]);

    useValueSync(value, integerInputDataEqual, () => setProps((prev) => (
        empty
            ? { ...toChakraIntegerInput(value), value: readInteger(prev.value ?? "").success ? "" : (prev.value ?? "") }
            : keepTyped(prev, toChakraIntegerInput(value), value.value, readInteger, integerEqual)
    )));
    const prevEmptyRef = useRef(empty);
    useEffect(() => {
        if (prevEmptyRef.current === empty) return;
        prevEmptyRef.current = empty;
        setProps((prev) => (
            empty
                ? { ...toChakraIntegerInput(value), value: readInteger(prev.value ?? "").success ? "" : (prev.value ?? "") }
                : keepTyped(prev, toChakraIntegerInput(value), value.value, readInteger, integerEqual)
        ));
    }, [empty, value]);

    // Prevent invalid characters for integers (only digits, minus, and control keys)
    const handleKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>) => {
        // Allow: backspace, delete, tab, escape, enter, arrows
        if (["Backspace", "Delete", "Tab", "Escape", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
            return;
        }
        // Allow: Ctrl+A, Ctrl+C, Ctrl+V, Ctrl+X
        if ((e.ctrlKey || e.metaKey) && ["a", "c", "v", "x"].includes(e.key.toLowerCase())) {
            return;
        }
        // Allow: minus at start only
        if (e.key === "-" && e.currentTarget.selectionStart === 0 && !e.currentTarget.value.includes("-")) {
            return;
        }
        // Allow: digits 0-9
        if (/^\d$/.test(e.key)) {
            return;
        }
        // Block everything else (including ".", "e", etc.)
        e.preventDefault();
    }, []);

    const handleValueChange = useCallback((details: { value: string }) => {
        const raw = details.value;
        // Always update local state so partial inputs ("-", "") render while typing
        setProps(prev => ({ ...prev, value: raw }));
        onText?.(raw);
        if (onChangeFn) {
            // Only an entry East reads as an Integer fires the callback — a
            // partial one ("", "-") or one past 64 bits waits.
            const read = readInteger(raw);
            if (read.success) queueMicrotask(() => onChangeFn(read.value));
        }
    }, [onChangeFn, onText]);

    const handleBlur = useCallback((_e: FocusEvent<HTMLInputElement>) => {
        if (onBlurFn) {
            queueMicrotask(() => onBlurFn());
        }
    }, [onBlurFn]);

    const handleFocus = useCallback((_e: FocusEvent<HTMLInputElement>) => {
        if (onFocusFn) {
            queueMicrotask(() => onFocusFn());
        }
    }, [onFocusFn]);

    if (draft !== undefined) return <Box css={draftStyles.root}><ChakraInput css={draftStyles.input}
        aria-label={draft.label} value={draft.text} inputMode="numeric" onKeyDown={handleKeyDown}
        onChange={event => draft.onChange(event.target.value)} /></Box>;

    return (
        <ChakraNumberInput.Root {...props} {...(clampOnBlur === undefined ? {} : { clampValueOnBlur: clampOnBlur })} onValueChange={handleValueChange}>
            {/* Mobile keyboards (#348): digits-only layout for integers. */}
            <ChakraNumberInput.Input
                inputMode="numeric"
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                onFocus={handleFocus}
            />
            <ChakraNumberInput.Control>
                <ChakraNumberInput.IncrementTrigger><FontAwesomeIcon icon={faChevronUp} /></ChakraNumberInput.IncrementTrigger>
                <ChakraNumberInput.DecrementTrigger><FontAwesomeIcon icon={faChevronDown} /></ChakraNumberInput.DecrementTrigger>
            </ChakraNumberInput.Control>
        </ChakraNumberInput.Root>
    );
}, (prev, next) => integerInputEqual(prev.value, next.value) && prev.draft === next.draft && prev.onText === next.onText && prev.clampOnBlur === next.clampOnBlur && prev.empty === next.empty);


const floatInputEqual = equivalentFor(Input.Types.Float);
const floatInputDataEqual = equalFor(Input.Types.Float);

/** East FloatInput value type */
export type FloatInputValue = ValueTypeOf<typeof Input.Types.Float>;


/**
 * Converts an East UI FloatInput value to Chakra UI NumberInput.Root props.
 * A precision is the box's number format too: shown when the box rests, at
 * that many decimal places (#1211).
 */
export function toChakraFloatInput(value: FloatInputValue): NumberInputRootProps {
    const precision = getSomeorUndefined(value.precision);
    const displayValue = precision !== undefined
        ? value.value.toFixed(Number(precision))
        : printFloat(value.value);

    return {
        value: displayValue,
        ...(precision !== undefined ? { formatOptions: { minimumFractionDigits: Number(precision), maximumFractionDigits: Number(precision) } } : {}),
        min: getSomeorUndefined(value.min),
        max: getSomeorUndefined(value.max),
        step: getSomeorUndefined(value.step),
        ...numberStyleProps(value.style),
        disabled: getSomeorUndefined(value.disabled),
    };
}

export interface EastChakraFloatInputProps {
    value: FloatInputValue;
    draft?: NumericInputDraft;
    /** Told the box's text as each change lands — an empty or a partial one among them, which the value's `onChange` never hears. */
    onText?: ((text: string) => void) | undefined;
    /**
     * Whether a number its bounds don't hold is clamped to them as the keyboard leaves the box — the input's own way,
     * by default — or kept as it is, for a host that says it is out of range itself. Its steps keep to them either way.
     */
    clampOnBlur?: boolean | undefined;
    /** Whether the input holds no value yet (renders blank `""` instead of `value.value`, directly typeable). */
    empty?: boolean | undefined;
}


/**
 * Renders an East UI FloatInput value using Chakra UI Input component.
 */
export const EastChakraFloatInput = memo(function EastChakraFloatInput({ value, draft, onText, clampOnBlur, empty = false }: EastChakraFloatInputProps) {
    const [props, setProps] = useState(() => ({ ...toChakraFloatInput(value), ...(empty ? { value: "" } : {}) }));
    const draftStyles = useSlotRecipe({ key: "numberInput" })({ size: props.size ?? "md" });
    const onChangeFn = useMemo(() => getSomeorUndefined(value.onChange), [value.onChange]);
    const onBlurFn = useMemo(() => getSomeorUndefined(value.onBlur), [value.onBlur]);
    const onFocusFn = useMemo(() => getSomeorUndefined(value.onFocus), [value.onFocus]);

    useValueSync(value, floatInputDataEqual, () => setProps((prev) => (
        empty
            ? { ...toChakraFloatInput(value), value: readFloat(prev.value ?? "").success ? "" : (prev.value ?? "") }
            : keepTyped(prev, toChakraFloatInput(value), value.value, readFloat, floatEqual)
    )));
    const prevEmptyRef = useRef(empty);
    useEffect(() => {
        if (prevEmptyRef.current === empty) return;
        prevEmptyRef.current = empty;
        setProps((prev) => (
            empty
                ? { ...toChakraFloatInput(value), value: readFloat(prev.value ?? "").success ? "" : (prev.value ?? "") }
                : keepTyped(prev, toChakraFloatInput(value), value.value, readFloat, floatEqual)
        ));
    }, [empty, value]);

    const handleValueChange = useCallback((details: { value: string }) => {
        const raw = details.value;
        // Always update local state so partial inputs ("-", ".", "-.") render while typing
        setProps(prev => ({ ...prev, value: raw }));
        onText?.(raw);
        if (onChangeFn) {
            // Only an entry East reads as a Float fires the callback — a
            // partial one ("", "-", ".", "1e") waits.
            const read = readFloat(raw);
            if (read.success) queueMicrotask(() => onChangeFn(read.value));
        }
    }, [onChangeFn, onText]);

    const handleBlur = useCallback((_e: FocusEvent<HTMLInputElement>) => {
        if (onBlurFn) {
            queueMicrotask(() => onBlurFn());
        }
    }, [onBlurFn]);

    const handleFocus = useCallback((_e: FocusEvent<HTMLInputElement>) => {
        if (onFocusFn) {
            queueMicrotask(() => onFocusFn());
        }
    }, [onFocusFn]);

    if (draft !== undefined) return <Box css={draftStyles.root}><ChakraInput css={draftStyles.input}
        aria-label={draft.label} value={draft.text} inputMode="decimal"
        onChange={event => draft.onChange(event.target.value)} /></Box>;

    return (
        <ChakraNumberInput.Root {...props} {...(clampOnBlur === undefined ? {} : { clampValueOnBlur: clampOnBlur })} onValueChange={handleValueChange}>
            {/* Mobile keyboards (#348): decimal layout for floats. */}
            <ChakraNumberInput.Input
                inputMode="decimal"
                onBlur={handleBlur}
                onFocus={handleFocus}
            />
            <ChakraNumberInput.Control>
                <ChakraNumberInput.IncrementTrigger><FontAwesomeIcon icon={faChevronUp} /></ChakraNumberInput.IncrementTrigger>
                <ChakraNumberInput.DecrementTrigger><FontAwesomeIcon icon={faChevronDown} /></ChakraNumberInput.DecrementTrigger>
            </ChakraNumberInput.Control>
        </ChakraNumberInput.Root>
    );
}, (prev, next) => floatInputEqual(prev.value, next.value) && prev.draft === next.draft && prev.onText === next.onText && prev.clampOnBlur === next.clampOnBlur && prev.empty === next.empty);


// Pre-define equality functions at module level
const dateTimeInputEqual = equivalentFor(Input.Types.DateTime);
const dateTimeInputDataEqual = equalFor(Input.Types.DateTime);

/** East DateTimeInput value type */
export type DateTimeInputValue = ValueTypeOf<typeof Input.Types.DateTime>;

/**
 * Converts a JS Date (UTC) to a CalendarDate for the date field components.
 * East dates are UTC, so we use UTC methods. Shared with every renderer that
 * mounts the date field over an East date (the Sheet's date cells).
 */
export function dateToCalendarDate(date: Date): CalendarDate {
    return new CalendarDate(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1, // CalendarDate months are 1-indexed
        date.getUTCDate()
    );
}

/**
 * Converts a JS Date (UTC) to a Time for the time field components.
 * East dates are UTC, so we use UTC methods.
 */
function dateToTime(date: Date): Time {
    return new Time(
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds()
    );
}

/**
 * Converts a DateValue and optional Time back to a JS Date (UTC).
 * East dates are UTC, so we create a UTC date.
 */
export function dateValueToDate(dateValue: DateValue, time?: Time): Date {
    return new Date(Date.UTC(
        dateValue.year,
        dateValue.month - 1, // JS Date months are 0-indexed
        dateValue.day,
        time?.hour ?? 0,
        time?.minute ?? 0,
        time?.second ?? 0
    ));
}

/** Props returned by toChakraDateTimeInput for memoization */
export interface ChakraDateTimeInputProps {
    calendarDate: CalendarDate;
    timeValue: Time;
    precision: "date" | "time" | "datetime";
    disabled: boolean;
    /** The input's size: the line its bordered box takes, as a text input of that size does (#1220). */
    size: "xs" | "sm" | "md" | "lg";
}

/**
 * Converts an East UI DateTimeInput value to props for the compound date field components.
 * Use with useMemo for performance optimization.
 */
export function toChakraDateTimeInput(value: DateTimeInputValue): ChakraDateTimeInputProps {
    const dateValue = value.value;
    const style = getSomeorUndefined(value.style);
    return {
        calendarDate: dateToCalendarDate(dateValue),
        timeValue: dateToTime(dateValue),
        precision: (getSomeorUndefined(value.precision)?.type as "date" | "time" | "datetime") ?? "datetime",
        disabled: getSomeorUndefined(value.disabled) ?? false,
        size: (style === undefined ? undefined : getSomeorUndefined(style.size)?.type) ?? "md",
    };
}

export interface EastChakraDateTimeInputProps {
    value: DateTimeInputValue;
}

/**
 * Renders an East UI DateTimeInput value using compound date field components.
 * Supports date-only, time-only, and datetime modes based on the precision property.
 * The bordered box around them is the `dateField` recipe's `shell`, at the
 * input's size.
 */
export const EastChakraDateTimeInput = memo(function EastChakraDateTimeInput({ value }: EastChakraDateTimeInputProps) {
    const [props, setProps] = useState(toChakraDateTimeInput(value));
    const shell = (useSlotRecipe({ key: "dateField" })({ size: props.size }) as Record<string, SystemStyleObject>).shell;
    const onChangeFn = useMemo(() => getSomeorUndefined(value.onChange), [value.onChange]);

    // Mirror the latest local props so handlers can read the cross-field
    // component (date for time-handler, time for date-handler) without
    // a stale closure on the handler's render-time props.
    const propsRef = useRef(props);
    propsRef.current = props;

    useValueSync(value, dateTimeInputDataEqual, () => setProps(toChakraDateTimeInput(value)));

    // Inside a Field, as the field's Ark inputs are: its label names the date
    // and the time, its help describes them, and its read-only holds them
    // (#1147). Outside one, the input is as its value says.
    const field = useFieldContext();
    const labelled = useFieldNaming();
    const readOnly = props.disabled || field?.readOnly === true;

    // Handle date change
    const handleDateChange = useCallback((newDate: DateValue | null) => {
        if (!newDate) return;
        const current = propsRef.current;
        const nextCalendar = newDate as CalendarDate;
        const currentTime = current.precision === "date" ? undefined : current.timeValue;
        const out = dateValueToDate(newDate, currentTime);
        setProps(prev => ({ ...prev, calendarDate: nextCalendar }));
        if (onChangeFn) {
            queueMicrotask(() => onChangeFn(out));
        }
    }, [onChangeFn]);

    // Handle time change
    const handleTimeChange = useCallback((newTime: Time | null) => {
        if (!newTime) return;
        const current = propsRef.current;
        const out = dateValueToDate(current.calendarDate, newTime);
        setProps(prev => ({ ...prev, timeValue: newTime }));
        if (onChangeFn) {
            queueMicrotask(() => onChangeFn(out));
        }
    }, [onChangeFn]);

    // Render based on precision
    if (props.precision === "time") {
        return (
            <Box css={shell}>
                <TimeField value={props.timeValue} onChange={handleTimeChange} isReadOnly={readOnly} {...labelled}>
                    <TimeInput>
                        {({ segment }) => <TimeSegment segment={segment} />}
                    </TimeInput>
                </TimeField>
            </Box>
        );
    }

    if (props.precision === "date") {
        return (
            <Box css={shell}>
                <CompoundDateField size={props.size} value={props.calendarDate} onChange={handleDateChange} isReadOnly={readOnly} {...labelled}>
                    <CompoundDateInput>
                        {({ segment }) => <CompoundDateSegment segment={segment} />}
                    </CompoundDateInput>
                </CompoundDateField>
            </Box>
        );
    }

    // Default: datetime (both date and time)
    return (
        <Box css={shell}>
            <CompoundDateField size={props.size} value={props.calendarDate} onChange={handleDateChange} isReadOnly={readOnly} {...labelled}>
                <CompoundDateInput>
                    {({ segment }) => <CompoundDateSegment segment={segment} />}
                </CompoundDateInput>
            </CompoundDateField>
            <TimeField value={props.timeValue} onChange={handleTimeChange} isReadOnly={readOnly} {...labelled}>
                <TimeInput>
                    {({ segment }) => <TimeSegment segment={segment} />}
                </TimeInput>
            </TimeField>
        </Box>
    );
}, (prev, next) => dateTimeInputEqual(prev.value, next.value));
