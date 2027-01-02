/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The one field a number is typed into where it is drawn (#1436, #1438): over a
 * Plan's table cell, and over a bin of an Allocation's bar. It is the common
 * number field, as the Sheet's cells use it, at the cell's column and height,
 * the brand ring its chrome, its text in the table's numerals. It draws no
 * stepper: a column holds the number and little more.
 *
 * - Enter writes it; Esc leaves the cell as it was; a blur writes it, and so
 *   does its unmounting with a number unwritten — its series hidden, its row
 *   gone — where a browser sends no blur (#1440).
 * - ↑ and ↓ step the number, as the Sheet's field steps one; Tab and
 *   Shift+Tab write it and move along the row's cells that take a number.
 * - Text that reads as no number, or a fraction where the values are whole, is
 *   refused, in words under the field and the ring in the neg tone; so is one
 *   its host refuses (`refuse`), in the host's words. A field over whole
 *   numbers takes digits and a leading minus alone, as the common integer
 *   input does.
 * - Below 480px of main it is drawn in a popover anchored to its cell, a
 *   field of its own at a row's height, its keys as above.
 *
 * Its look is the `cellField` recipe's: a surface of its own, so over a cell
 * Colour by fills it keeps its own ink (`data-item-ground`). Its ring and its refusal are plain
 * elements of their slots' classes, made once a theme (`useSlotClass`, #1780),
 * as a cell's parts are; the field is the common number input's.
 *
 * @packageDocumentation
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { NumberInput as ChakraNumberInput } from "@chakra-ui/react";
import { useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";

/** Where the input goes once it writes: back to its cell (Enter), nowhere (a blur), or along the row. */
export type CellFieldMove = "stay" | "leave" | "next" | "previous";

/**
 * The field's own format, in the viewer's language (#852): the bare edit
 * form, never grouped, to fifteen significant digits — as the Sheet's.
 */
const NUMBER_FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumSignificantDigits: 15 };
/** A field over whole numbers: every digit, none after the point. */
const INTEGER_FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 0 };

/** The keys that write the field, and where each moves it; ↑ and ↓ are the field's own, which step it. */
function moveOf(e: KeyboardEvent<HTMLInputElement>): CellFieldMove | undefined {
    switch (e.key) {
        case "Enter": return "stay";
        case "Tab": return e.shiftKey ? "previous" : "next";
        default: return undefined;
    }
}

/** What the field says of text it refuses, and the language its number is read and written in. */
export interface CellFieldWords {
    readonly locale: string;
    readonly notNumber: string;
    readonly notWhole: string;
}

/** Props of {@link CellField}. */
export interface CellFieldProps {
    words: CellFieldWords;
    /** Its host's own marks on the field's box: `data-plan-typing`. */
    marks?: Readonly<Record<`data-${string}`, string>> | undefined;
    /** Its column's left edge, as a window fraction — none inside a popover, which places it. */
    x0?: number | undefined;
    /** Its column's right edge, as a window fraction. */
    x1?: number | undefined;
    /** The text it opens on: the cell's value as its format reads it. */
    text: string;
    /** A key that opened it, typed in place of the text. */
    seed: string | undefined;
    /** The values are whole numbers: a fraction is refused. */
    whole: boolean;
    /** What ↑ and ↓ step it by: one, omitted. */
    step?: number | undefined;
    /** Why its host takes no such number, said under the field; `undefined` for one it takes. */
    refuse?: ((value: number) => string | undefined) | undefined;
    /** Its accessible name. */
    name: string;
    /** What a text reads as: a number, `undefined` for none (the cell cleared), `null` for no number. */
    read: (text: string) => number | null | undefined;
    /** It wrote a number, or cleared the cell, and moves on. */
    onWrite: (value: number | undefined, move: CellFieldMove, input: HTMLElement) => void;
    /** It closed with the cell as it was: Esc. */
    onCancel: (input: HTMLElement) => void;
    /** It is drawn in a popover anchored to its cell, which places it. */
    popover?: boolean | undefined;
    /** A refusal is said over the field, not under it: what is under is out of sight. */
    above?: boolean | undefined;
    /** A refusal's words end where the field does, and run back from there: what is after it is out of sight. */
    end?: boolean | undefined;
}

/** Stop an event at the input: its cell's click selects the row and opens the root's popover, and the field takes none. */
const stop = (e: SyntheticEvent) => e.stopPropagation();

/** The field over a cell (see the module docs). */
export function CellField({ words, marks, x0, x1, text, seed, whole, step, name, read, refuse, onWrite, onCancel, popover, above, end }: CellFieldProps) {
    const styles = useSlotStyles("cellField");
    const slot = useSlotClass();
    const [value, setValue] = useState(seed ?? text);
    const [refusal, setRefusal] = useState<string | undefined>(undefined);
    const inputRef = useRef<HTMLInputElement | null>(null);
    // Written or cancelled: the blur its unmounting sends is not the planner leaving.
    const done = useRef(false);
    // A passive effect, after the field's own: its machine has started. A digit that opened it stays, the caret after
    // it; else its text is selected, to type over.
    useEffect(() => {
        const el = inputRef.current;
        if (el === null) return;
        el.focus({ preventScroll: true });
        if (seed === undefined) el.select();
        else el.setSelectionRange(el.value.length, el.value.length);
    }, [seed]);
    /** Why a number read is not written: none was read, a fraction over whole numbers, or one the host refuses. */
    const refusalOf = (n: number | null | undefined): string | undefined => n === null ? words.notNumber
        : n === undefined ? undefined : whole && !Number.isInteger(n) ? words.notWhole : refuse?.(n);
    const write = (move: CellFieldMove): boolean => {
        const n = read(value), why = refusalOf(n);
        if (n === null || why !== undefined) { setRefusal(why); return false; }
        done.current = true;
        onWrite(n, move, inputRef.current!);
        return true;
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        // The canvas takes no key typed here.
        e.stopPropagation();
        if (e.key === "Escape") {
            e.preventDefault();
            done.current = true;
            onCancel(e.currentTarget);
            return;
        }
        const move = moveOf(e);
        if (move !== undefined) {
            e.preventDefault();
            write(move);
            return;
        }
        // Over whole numbers, digits and a leading minus, as the common integer input takes them.
        if (whole) {
            const control = e.key.length > 1 || e.metaKey || e.ctrlKey || e.altKey;
            const minus = e.key === "-" && e.currentTarget.selectionStart === 0 && !e.currentTarget.value.includes("-");
            if (!control && !minus && !/^\d$/.test(e.key)) e.preventDefault();
        }
    };
    const onBlur = () => {
        if (done.current) return;
        // Leaving with text that is refused leaves the cell as it was.
        if (!write("leave") && inputRef.current !== null) {
            done.current = true;
            onCancel(inputRef.current);
        }
    };
    // What a blur would write, as the field stands now: what its unmounting writes, below.
    const leave = useRef<(el: HTMLElement) => void>(() => undefined);
    useLayoutEffect(() => {
        leave.current = (el) => {
            if (done.current) return;
            const n = read(value);
            // Text that is refused leaves the cell as it was, as a blur does.
            if (n === null || refusalOf(n) !== undefined) return;
            done.current = true;
            onWrite(n, "leave", el);
        };
    });
    // Unmounted holding a number it has not written — its series hidden, its row gone with it — it writes the number as
    // a blur would: a browser sends no blur to a field it removes, and the number was lost (#1440). A microtask later,
    // and only if it has not mounted again: StrictMode unmounts every effect once as it mounts, which is no leaving.
    const mounted = useRef(false);
    useEffect(() => {
        const el = inputRef.current;
        mounted.current = true;
        return () => {
            mounted.current = false;
            queueMicrotask(() => { if (!mounted.current && el !== null) leave.current(el); });
        };
    }, []);
    return (
        <div {...marks} className={slot(styles.root)} data-cell-field="" data-item-ground="" data-invalid={refusal !== undefined ? "" : undefined}
            data-popover={popover === true ? "" : undefined} data-above={above === true ? "" : undefined} data-end={end === true ? "" : undefined}
            style={{ left: x0 !== undefined ? `${x0 * 100}%` : undefined, width: x0 !== undefined && x1 !== undefined ? `${(x1 - x0) * 100}%` : undefined }}
            onMouseDown={stop} onClick={stop} onDoubleClick={stop}>
            <ChakraNumberInput.Root css={styles.field} value={value} locale={words.locale} step={step ?? 1}
                formatOptions={whole ? INTEGER_FORMAT : NUMBER_FORMAT}
                inputMode={whole ? "numeric" : "decimal"}
                onValueChange={(d) => { setValue(d.value); setRefusal(undefined); }}>
                <ChakraNumberInput.Input ref={inputRef} css={styles.input} aria-label={name}
                    aria-invalid={refusal !== undefined} onKeyDown={onKeyDown} onBlur={onBlur} />
            </ChakraNumberInput.Root>
            {refusal !== undefined && <div className={slot(styles.refusal)} role="alert">{refusal}</div>}
        </div>
    );
}
