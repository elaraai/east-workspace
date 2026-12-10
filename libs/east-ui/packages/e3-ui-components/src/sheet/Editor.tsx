/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The overlay editor (B§4.4 / B§6): the cell's field at inset −1 with the
 * 2 px brand ring, and the neg ring when the last commit was unrecognised.
 * The ring IS the field chrome — every field inside it is borderless.
 *
 * Which field depends on the column kind:
 *
 * - a **date** column mounts the common date field (the segmented
 *   `dd / mm / yyyy` control the `Input` renderer uses) — digits fill the
 *   segments, ↑ / ↓ step one, ← / → move between them, ⇥ leaves the last
 *   segment for the next cell; the buffer the machine holds is the date's
 *   edit form, so the commit parses exactly what the field shows;
 * - a **quantity** / **integer** column mounts the common number field
 *   (the stepper column on its right edge, ↑ / ↓ step), which takes what the
 *   quantity grammar reads — digits, the decimal separator, a `k` or `m`;
 * - a **text** / **custom** column mounts the common text input;
 * - the **register kinds** (lookup · reference) keep the typed buffer — one
 *   mono input with the inline ghost drawn in a mirror behind the caret, a
 *   `→ replacement` preview and a `k/n` badge — because their candidates
 *   live in the docked strip, never in a popover (B§9);
 * - an **enum** column — and a Record's **person** column, the menu of its
 *   register's people — mounts the common combobox the way a
 *   date column mounts the common date field: the Chakra combobox parts
 *   over the machine's own buffer and candidates (`options`, best first),
 *   each option its member in the words its cell shows, the list open while
 *   the editor is, the armed candidate highlighted, a click on an option
 *   committing that member. The machine keeps every key — ⏎ ⇥ esc ↑ ↓ are
 *   captured before the combobox sees them;
 * - a **link** / **set** column draws BOTH halves on the cell's own grid:
 *   the active half carries a 1.5 px brand underline and the only input;
 *   the other half's chips are clickable to move the caret. Existing content
 *   is chips; the buffer resolves to chips on `,` / ⏎ / a hop; ⇧← / ⇧→ select
 *   whole chips. Focus moving between the two halves is not leaving the cell.
 *   A member leaves whole (east-workspace#1741): its chip's × removes it, and
 *   Backspace with nothing typed picks the half's last chip, a second removing
 *   it. A half keeps to its one line, scrolling sideways so what is typed — or
 *   a picked chip — stays in view.
 *
 * The editor stops keyboard propagation: the sheet owns every other key.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent, type ChangeEvent, type FocusEvent, type InputEvent, type MouseEvent, type ReactNode } from "react";
import { Box, Combobox as ChakraCombobox, Input as ChakraInput, NumberInput as ChakraNumberInput, Portal, chakra, createListCollection, useCombobox } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRightLong, faChevronDown, faChevronUp, faMinus, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { DateValue } from "@internationalized/date";
import { CompoundDateField, CompoundDateInput, CompoundDateSegment, commitTypedText, dateToCalendarDate, dateValueToDate, useDensity } from "@elaraai/east-ui-components/internal";
import { memberIsDashed, memberLabel, type SheetKind } from "./model.js";
import { formatDateEdit, splitTimeToken, type WhenLevel } from "./parse/date.js";
import { formatNumberBare, typedQuantity } from "./parse/quantity.js";
import type { LinkVocabulary } from "./link/grammar.js";
import type { LinkHalves } from "./link/sides.js";
import type { LinkGroups } from "./sheet-state.js";
import type { SheetMemberValue } from "./values.js";
import { useSheetWords } from "./words.js";

type Styles = Record<string, Record<string, unknown>>;

/** A focus request — bumped by the machine's `focus.editor` effect. */
export interface EditorFocusRequest {
    seq: number;
    selectAll: boolean;
}

/** The link editor's view. */
export interface LinkEditorView {
    side: 0 | 1;
    halves: LinkHalves;
    groups: LinkGroups;
    /** The flat chip range under the selection. */
    chipSel: { lo: number; hi: number } | null;
    /** The predicted members per half (P4). */
    predicted: [readonly SheetMemberValue[], readonly SheetMemberValue[]];
    vocab: LinkVocabulary | undefined;
    /** Bumps on a hop — the new half's input takes focus. */
    hop: number;
    /** A `set` column — one half, no arrow. */
    single: boolean;
}

/** One option of a combobox column's menu: a register member, best first — its key, and the words its cell shows. */
export interface EditorOption {
    key: string;
    label: string;
    meta?: string | undefined;
    tone?: string | undefined;
}

/** The keys the machine sees from the editor. */
export interface EditorKey {
    key: string;
    shift: boolean;
    meta: boolean;
    alt: boolean;
    atEnd: boolean;
}

export interface SheetEditorProps {
    styles: Styles;
    /** The column kind — which field the ring holds. */
    kind: SheetKind;
    value: string;
    /** A date column's buffer as a date (`undefined` while the buffer is empty or incomplete). */
    date: Date | undefined;
    /** The printable key that opened the editor, if one did — the date field types it into its first segment. */
    seed: string | undefined;
    /** The inline ghost (the top prefix candidate's suffix). */
    ghost: string;
    /** A non-prefix match, previewed as a replacement. */
    resolve: string;
    /** `k/n` over the candidates. */
    badge: string;
    /** The neg ring. */
    error: boolean;
    focus: EditorFocusRequest;
    ariaLabel: string;
    /** The link editor, on a link / set column. */
    link: LinkEditorView | undefined;
    /** An enum column's options (the machine's candidates), best first. */
    options?: readonly EditorOption[] | undefined;
    /** The armed option's index (`-1` = none armed). */
    highlighted?: number | undefined;
    /** Browsing: the buffer is a whole option (or empty), so ↑ ↓ step the buffer through the options here instead of the machine's candidates. */
    browse?: boolean | undefined;
    /** A click on an option: the sheet writes its member and moves on. */
    onPick?: ((option: EditorOption) => void) | undefined;
    /** ↑ ↓ while browsing reach an option: the buffer holds its member — the one of two who share its words. */
    onBrowse?: ((option: EditorOption) => void) | undefined;
    /** A date column's level for this row (#844): at `time` the field grows a time box. */
    whenLevel?: WhenLevel | undefined;
    /** Render only the inner typed field control (no outer `[data-slot="editor"]` overlay chrome), used when embedded inside `VariantEditor`. */
    bare?: boolean | undefined;
    onChange: (val: string) => void;
    onKey: (e: EditorKey) => boolean;
    onBlur: () => void;
    onHalfDown: (side: 0 | 1) => void;
    /** A chip's × (east-workspace#1741): its member out of the cell, by its place in the flat list, From then To. */
    onChipRemove: (i: number) => void;
}

const NO_OPTIONS: readonly EditorOption[] = [];
/** The keys the machine owns on the combobox — captured before the combobox's own handlers. */
const COMBOBOX_MACHINE_KEYS = new Set(["Enter", "Escape", "Tab", "ArrowUp", "ArrowDown"]);

/**
 * The number field's own format, in the viewer's language (#852): the bare
 * edit form, never grouped — `1234,5` in German. Without format options the
 * field reads with `parseFloat` and prints with `String` whatever its locale,
 * so `1234,5` would open as `1234`. Fifteen significant digits: a float prints
 * as it was written up to there (it carries about sixteen). The field shows
 * the bare form; what it TAKES as it is typed is the grammar's to say, never
 * this format's ({@link SheetEditor}'s number field). On ⏎ and on a blur
 * the field rewrites its value in this format, but its handlers run after
 * the editor's (Zag merges the given handlers first), so a commit always
 * reads the buffer, never that rewrite.
 */
const NUMBER_FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumSignificantDigits: 15 };
/** An integer column's number field: whole numbers, every digit. */
const INTEGER_FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 0 };

/** The window after a hop in which a blur is the OLD input going away, not the planner leaving. */
const HOP_GRACE_MS = 300;

/** The register kinds — the typed buffer with the ghost mirror (B§3.1); an enum or a person column mounts the combobox instead. */
function isRegisterKind(kind: SheetKind): boolean {
    return kind === "lookup" || kind === "reference" || kind === "enum" || kind === "person";
}

/**
 * Whether a column's editor is the combobox: its register's members in a menu.
 *
 * @param kind - The column kind
 * @returns Whether it is an enum or a person column
 */
export function isComboboxKind(kind: SheetKind): boolean {
    return kind === "enum" || kind === "person";
}

/** The keys a field hands the machine — the rest are the field's own. */
function forwards(kind: SheetKind, key: string): boolean {
    if (kind === "quantity" || kind === "integer") return key !== "ArrowUp" && key !== "ArrowDown" && key !== "Home" && key !== "End";
    return true;
}

/**
 * Scrolls a half of a link editor sideways by the least it must for an element in it to show whole — its end, where it
 * is wider than the half: what is typed ends at the caret.
 */
function showInHalf(half: HTMLElement, el: HTMLElement): void {
    const end = el.offsetLeft + el.offsetWidth;
    if (end > half.scrollLeft + half.clientWidth) half.scrollLeft = end - half.clientWidth;
    else if (el.offsetLeft < half.scrollLeft) half.scrollLeft = el.offsetLeft;
}

/** The date field's editable segments, in order. */
function segmentsOf(root: HTMLElement | null): HTMLElement[] {
    return root === null ? [] : [...root.querySelectorAll<HTMLElement>('[role="spinbutton"]')];
}

/** Renders the overlay editor. */
export const SheetEditor = memo(function SheetEditor({ styles, kind, value, date, seed, ghost, resolve, badge, error, focus, ariaLabel, link, options, highlighted, browse, onPick, onBrowse, whenLevel, bare, onChange, onKey, onBlur, onHalfDown, onChipRemove }: SheetEditorProps) {
    const density = useDensity();
    const controlSize = density === "comfortable" ? "md" : density === "condensed" ? "xs" : "sm";
    // The number field reads and steps the buffer in the viewer's language — the one the cells print and the grammar reads (#852) — and the editor speaks the sheet's words (#861).
    const words = useSheetWords();
    const { locale, m } = words;
    const rootRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const lastFocus = useRef("");
    const hopAt = useRef(0);
    const seeded = useRef(false);
    // Each half of a link editor, From and To: what keeps its one line in view.
    const halfRefs = useRef<[HTMLElement | null, HTMLElement | null]>([null, null]);
    const isDate = link === undefined && kind === "date";
    const isCombobox = link === undefined && isComboboxKind(kind);
    // The combobox over the machine's candidates: the list is
    // open while the editor is, the input is the buffer, the highlight is the
    // armed candidate, and a selection (a click) is a pick.
    const items = options ?? NO_OPTIONS;
    const collection = useMemo(() => createListCollection<EditorOption>({ items: items as EditorOption[], itemToValue: (o) => o.key, itemToString: (o) => o.label }), [items]);
    const armed = highlighted !== undefined && highlighted >= 0 ? items[highlighted]?.key ?? null : null;
    const combobox = useCombobox<EditorOption>({
        collection,
        open: isCombobox,
        inputValue: value,
        value: [],
        highlightedValue: armed,
        inputBehavior: "none",
        selectionBehavior: "preserve",
        allowCustomValue: true,
        loopFocus: false,
        openOnClick: true,
        closeOnSelect: false,
        // No dismissable layer: the sheet owns esc and the outside press (the layer would take esc at the document before the machine hears it).
        disableLayer: true,
        positioning: { placement: "bottom-start", gutter: 4, sameWidth: false },
        // The buffer committed at once: Zag writes the input from it after the render, and a later key must not land
        // before it (`commitTypedText`, east-workspace#1779).
        onInputValueChange: (d) => { if (d.inputValue !== value) commitTypedText(() => onChange(d.inputValue)); },
        onValueChange: (d) => { const o = items.find((x) => x.key === d.value[0]); if (o !== undefined) onPick?.(o); },
    });
    const focusKey = `${focus.seq}:${link?.hop ?? 0}:${link?.side ?? -1}`;
    // A PASSIVE effect, after the fields' own: the number field's machine
    // starts, and the date field attaches its segment listeners, in their
    // effects — a focus fired from a layout effect would reach a machine that
    // has not started and a segment with no listener, and be dropped.
    useEffect(() => {
        if (lastFocus.current === focusKey) return;
        lastFocus.current = focusKey;
        hopAt.current = Date.now();
        if (isDate) {
            // The first segment takes focus; a printable key that opened the
            // editor is typed into it, the way the field takes any digit.
            const first = segmentsOf(rootRef.current)[0];
            if (first === undefined) return;
            first.focus({ preventScroll: true });
            if (seed !== undefined && !seeded.current && typeof InputEvent !== "undefined") {
                seeded.current = true;
                first.dispatchEvent(new InputEvent("beforeinput", { data: seed, inputType: "insertText", bubbles: true, cancelable: true }));
            }
            return;
        }
        const el = inputRef.current;
        if (el === null) return;
        el.focus({ preventScroll: true });
        if (focus.selectAll && link === undefined) {
            el.select();
            // The combobox settles its own caret after focus; select again once it has.
            if (isCombobox) requestAnimationFrame(() => { if (document.activeElement === el) el.select(); });
        } else el.setSelectionRange(el.value.length, el.value.length);
    }, [focusKey, focus.selectAll, link, isDate, isCombobox, seed]);

    // A half keeps to its one line (east-workspace#1741): a picked chip in view where it stands, else what is typed in the
    // active half — the members predicted after it showing as the room left allows — as the chips, the pick and the
    // buffer change.
    useLayoutEffect(() => {
        if (link === undefined) return;
        const halves = halfRefs.current;
        const pickedIn = halves.find((el) => el?.querySelector("[data-picked]") != null) ?? null;
        const picked = pickedIn?.querySelector<HTMLElement>("[data-picked]") ?? null;
        if (pickedIn !== null && picked !== null) { showInHalf(pickedIn, picked); return; }
        const active = halves[link.side];
        const field = active?.querySelector<HTMLElement>('[data-slot="editorInput"]')?.parentElement ?? null;
        if (active !== null && field !== null) showInHalf(active, field);
    }, [link, value]);

    const forward = (e: KeyboardEvent<HTMLElement>, atEnd: boolean): boolean =>
        onKey({ key: e.key, shift: e.shiftKey, meta: e.metaKey || e.ctrlKey, alt: e.altKey, atEnd });
    const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
        e.stopPropagation();
        if (!forwards(kind, e.key)) return;
        const el = e.currentTarget;
        const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
        if (forward(e, atEnd)) e.preventDefault();
    };
    // The number field takes what the quantity grammar reads, not what its own
    // format does: that dropped a key without a word, so `1.005k` read 1.005
    // and `2.5` in an integer column 25. A `k` or `m` completing a number
    // turns the text into that number, so the field steps from it; a fraction
    // in an integer column stays, for the strip to call unrecognised and the
    // commit to refuse. Judged here, on the way down, the key never reaches
    // the field's own check on the input.
    const handleNumberInput = (e: InputEvent<HTMLDivElement>) => {
        const el = inputRef.current;
        if (el === null || e.target !== el) return;
        e.stopPropagation();
        const at = el.selectionStart ?? el.value.length;
        const typed = typedQuantity(`${el.value.slice(0, at)}${e.data}${el.value.slice(el.selectionEnd ?? at)}`, words.separators);
        if (typed.kind === "take") return;
        e.preventDefault();
        if (typed.kind === "read") onChange(formatNumberBare(typed.n, words));
    };
    // The date field owns its keys (digits, arrows, backspace); ⏎ and esc are
    // the sheet's, and ⇥ is the sheet's only at the edge segments.
    const handleDateKey = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === "Enter" || e.key === "Escape") { e.stopPropagation(); if (forward(e, true)) e.preventDefault(); return; }
        if (e.key !== "Tab") return;
        const segments = segmentsOf(rootRef.current);
        const active = typeof document !== "undefined" ? document.activeElement : null;
        const edge = e.shiftKey ? segments[0] : segments[segments.length - 1];
        if (edge !== undefined && edge === active && forward(e, true)) { e.preventDefault(); e.stopPropagation(); }
    };
    const handleChange = (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value);
    // The buffer's trailing time survives a change of day.
    const timeToken = (): string => { const t = value.trim(); const { rest } = splitTimeToken(t); return t.length > rest.length ? t.slice(rest.length).trim() : ""; };
    const handleDateChange = (next: DateValue | null) => {
        if (next === null) { onChange(""); return; }
        const tok = timeToken();
        onChange(`${formatDateEdit(dateValueToDate(next))}${tok !== "" ? ` ${tok}` : ""}`);
    };
    const setTimeToken = (tok: string) => { const { rest } = splitTimeToken(value); onChange(`${rest}${tok !== "" ? ` ${tok}` : ""}`.trim()); };
    const handleTimeKey = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter" || e.key === "Escape" || e.key === "Tab") { e.stopPropagation(); if (forward(e, true)) e.preventDefault(); return; }
        e.stopPropagation();
    };
    // The combobox: the machine's keys are taken here, before the combobox's own handlers see them.
    const handleComboboxKeyCapture = (e: KeyboardEvent<HTMLElement>) => {
        if (!COMBOBOX_MACHINE_KEYS.has(e.key)) return;
        e.stopPropagation();
        // Browsing: ↑ ↓ step the buffer through the options — by member, so a namesake is reached too; ⏎ then commits it.
        if (browse === true && (e.key === "ArrowDown" || e.key === "ArrowUp") && items.length > 0) {
            e.preventDefault();
            const i = highlighted ?? -1;
            const next = e.key === "ArrowDown" ? Math.min(i + 1, items.length - 1) : Math.max(i - 1, 0);
            const o = items[next];
            if (o !== undefined && next !== i) onBrowse?.(o);
            return;
        }
        const el = inputRef.current;
        const atEnd = el === null || (el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
        // Typing: ↑ ↓ step the machine's candidates (its ⌥↑ / ⌥↓), never leave the cell — the list is what is being stepped.
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            onKey({ key: e.key, shift: e.shiftKey, meta: e.metaKey || e.ctrlKey, alt: true, atEnd });
            return;
        }
        if (forward(e, atEnd)) e.preventDefault();
    };
    const handleBlur = (e: FocusEvent<HTMLElement>) => {
        // Focus moving inside the editor (between the two halves, the date's
        // segments, the number field's steppers) is not leaving the cell; an
        // input unmounting under a hop is not the planner leaving either.
        const to = e.relatedTarget as HTMLElement | null;
        if (to !== null && rootRef.current !== null && rootRef.current.contains(to)) return;
        // The combobox's list lives in a portal: a press on it is not leaving either.
        if (to !== null && to.closest('[data-scope="combobox"][data-part="content"]') !== null) return;
        if (!e.currentTarget.isConnected) return;
        if (Date.now() - hopAt.current < HOP_GRACE_MS) return;
        onBlur();
    };
    const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

    /**
     * The typed buffer with the ghost mirror — the register kinds and the link halves. In a half it is never narrower
     * than what it holds, typed and ghost, so a half crowded with chips scrolls rather than hide the words under the
     * caret: the characters it holds are its geometry, the recipe's width.
     */
    const typed = (side: 0 | 1 | undefined) => (
        <Box css={styles.editorField} style={link !== undefined ? { "--editor-typed": String(value.length + ghost.length) } as CSSProperties : undefined}>
            <Box css={styles.editorMirror} aria-hidden="true">
                <span style={{ visibility: "hidden" }}>{value}</span>
                <Box as="span" css={styles.editorGhost} data-slot="editorGhost">{ghost}</Box>
            </Box>
            <chakra.input
                ref={inputRef}
                css={styles.editorInput}
                value={value}
                aria-label={ariaLabel}
                aria-autocomplete="inline"
                data-slot="editorInput"
                data-side={side}
                onChange={handleChange}
                onKeyDown={handleKey}
                onBlur={handleBlur}
                onCopy={stop}
                onPaste={stop}
            />
        </Box>
    );

    /** The common text input, borderless inside the ring. */
    const text = (
        <Box css={styles.editorField}>
            <ChakraInput
                unstyled
                ref={inputRef}
                css={styles.editorInput}
                value={value}
                aria-label={ariaLabel}
                data-slot="editorInput"
                onChange={handleChange}
                onKeyDown={handleKey}
                onBlur={handleBlur}
                onCopy={stop}
                onPaste={stop}
            />
        </Box>
    );

    /** The common number field: the input and its stepper column — Font Awesome's chevrons (#1263) — borderless inside the ring. */
    const number = (
        <ChakraNumberInput.Root
            size={controlSize}
            css={styles.editorNumber}
            data-slot="editorNumber"
            value={value}
            locale={locale}
            formatOptions={kind === "integer" ? INTEGER_FORMAT : NUMBER_FORMAT}
            inputMode={kind === "integer" ? "numeric" : "decimal"}
            onValueChange={(d) => onChange(d.value)}
            onBeforeInputCapture={handleNumberInput}
        >
            <ChakraNumberInput.Input
                ref={inputRef}
                css={styles.editorNumberInput}
                aria-label={ariaLabel}
                data-slot="editorInput"
                onKeyDown={handleKey}
                onBlur={handleBlur}
                onCopy={stop}
                onPaste={stop}
            />
            <ChakraNumberInput.Control css={styles.editorStepper} data-slot="editorStepper">
                <ChakraNumberInput.IncrementTrigger><FontAwesomeIcon icon={faChevronUp} /></ChakraNumberInput.IncrementTrigger>
                <ChakraNumberInput.DecrementTrigger><FontAwesomeIcon icon={faChevronDown} /></ChakraNumberInput.DecrementTrigger>
            </ChakraNumberInput.Control>
        </ChakraNumberInput.Root>
    );

    /** The common combobox: the buffer as its input, the machine's candidates as its list. */
    const comboboxField = (
        <ChakraCombobox.RootProvider value={combobox} size={controlSize} css={styles.editorCombobox} data-slot="editorCombobox" onKeyDownCapture={handleComboboxKeyCapture} onKeyDown={stop}>
            <ChakraCombobox.Control unstyled css={styles.editorField}>
                <ChakraCombobox.Input
                    unstyled
                    ref={inputRef}
                    css={styles.editorInput}
                    aria-label={ariaLabel}
                    data-slot="editorInput"
                    onBlur={handleBlur}
                    onCopy={stop}
                    onPaste={stop}
                />
            </ChakraCombobox.Control>
            <Portal>
                <ChakraCombobox.Positioner css={styles.editorMenu} data-slot="editorMenu">
                    <ChakraCombobox.Content onMouseDown={(e) => e.preventDefault()}>
                        {items.length === 0 && <ChakraCombobox.Empty css={styles.editorOptionMeta}>{m.editorNoOptions()}</ChakraCombobox.Empty>}
                        {items.map((o) => (
                            <ChakraCombobox.Item key={o.key} item={o} css={styles.editorOption} data-slot="editorOption">
                                {o.tone !== undefined && <Box as="span" css={styles.cellDot} data-tone={o.tone} aria-hidden="true" />}
                                <ChakraCombobox.ItemText>{o.label}</ChakraCombobox.ItemText>
                                {o.meta !== undefined && o.meta !== "" && <Box as="span" css={styles.editorOptionMeta} data-slot="editorOptionMeta">{o.meta}</Box>}
                            </ChakraCombobox.Item>
                        ))}
                    </ChakraCombobox.Content>
                </ChakraCombobox.Positioner>
            </Portal>
        </ChakraCombobox.RootProvider>
    );

    /** The common date field — the segmented control over the buffer's date; at the time level a time box follows it. */
    const timeNow = (() => { const s = splitTimeToken(value); return s.time !== undefined ? `${String(s.time.hh).padStart(2, "0")}:${String(s.time.mm).padStart(2, "0")}` : ""; })();
    const dateField = (
        <Box css={styles.editorDate} data-slot="editorDate" data-level={whenLevel} onKeyDownCapture={handleDateKey} onKeyDown={stop} onBlur={handleBlur}>
            <CompoundDateField size={controlSize} {...(date !== undefined ? { value: dateToCalendarDate(date) } : {})} onChange={handleDateChange} aria-label={ariaLabel}>
                <CompoundDateInput>
                    {({ segment }) => <CompoundDateSegment segment={segment} />}
                </CompoundDateInput>
            </CompoundDateField>
            {whenLevel === "time" && (
                <chakra.input css={styles.editorTime} data-slot="editorTime" aria-label={m.editorTime()} placeholder={m.editorTimePlaceholder()} defaultValue={timeNow} key={timeNow}
                    onMouseDown={(e) => e.stopPropagation()}
                    onKeyDown={handleTimeKey}
                    onChange={(e) => { const v = e.currentTarget.value.trim(); if (/^\d{1,2}:\d{2}$/.test(v)) setTimeToken(v); }}
                    onBlur={(e) => { const v = e.currentTarget.value.trim(); if (/^\d{1,2}:\d{2}$/.test(v)) setTimeToken(v); handleBlur(e); }} />
            )}
        </Box>
    );

    const half = (side: 0 | 1) => {
        if (link === undefined) return null;
        const key: "from" | "to" = side === 0 ? "from" : "to";
        const state = link.halves[key];
        const members = link.groups[side];
        const active = link.side === side;
        const offset = side === 0 ? 0 : link.groups[0].length;
        const warn = !state.live && (members.length > 0 || active);
        const onDown = (e: MouseEvent) => {
            if ((e.target as HTMLElement).tagName === "INPUT") { e.stopPropagation(); return; }
            e.preventDefault();
            e.stopPropagation();
            onHalfDown(side);
        };
        return (
            <Box
                ref={(el: HTMLElement | null) => { halfRefs.current[side] = el; }}
                css={styles.half}
                data-half={key}
                data-active={active ? "" : undefined}
                data-locked={!state.live ? "" : undefined}
                onMouseDown={onDown}
            >
                {!state.live && state.lock !== "" && (
                    <Box as="span" css={warn ? styles.lockWarn : styles.lockTag} data-slot={warn ? "lockWarn" : "lockTag"}
                        title={warn ? m.editorLocked({ half: key }) : undefined}>
                        {state.lock}
                    </Box>
                )}
                {state.live && members.length === 0 && <Box as="span" css={styles.halfLabel} data-slot="halfLabel">{m.halfLabel({ half: key })}</Box>}
                {members.map((member, i) => {
                    const n = offset + i;
                    const picked = link.chipSel !== null && n >= link.chipSel.lo && n <= link.chipSel.hi;
                    return (
                        <Box key={i} as="span" css={picked ? styles.chipPicked : memberIsDashed(member) ? styles.chipDashed : styles.chip}
                            data-slot="chip" data-member={member.type} data-picked={picked ? "" : undefined}>
                            <Box as="span" css={styles.chipText} data-slot="chipText">{memberLabel(member)}</Box>
                            <chakra.button type="button" css={styles.chipRemove} data-slot="chipRemove" aria-label={m.chipRemove({ member: memberLabel(member) })}
                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                onClick={(e) => { e.stopPropagation(); onChipRemove(n); }}>
                                <FontAwesomeIcon icon={faXmark} />
                            </chakra.button>
                        </Box>
                    );
                })}
                {active && typed(side)}
                {link.predicted[side].map((member, i) => (
                    <Box key={`p${i}`} as="span" css={styles.chipDashed} data-slot="chip" data-predicted="" style={{ paddingLeft: 6, paddingRight: 6 }}>
                        {memberLabel(member)}
                    </Box>
                ))}
            </Box>
        );
    };

    let field: ReactNode;
    if (link !== undefined) {
        field = link.single ? (
            <Box css={styles.linkGrid} style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
                {half(1)}
            </Box>
        ) : (
            <Box css={styles.linkGrid}>
                {half(0)}
                <Box as="span" css={styles.arrow} aria-hidden="true" style={{ height: "34px" }}>
                    <FontAwesomeIcon icon={link.halves.isIn ? faMinus : faArrowRightLong} />
                </Box>
                {half(1)}
            </Box>
        );
    } else if (kind === "date") field = dateField;
    else if (isCombobox) field = comboboxField;
    else if (kind === "quantity" || kind === "integer") field = number;
    else if (isRegisterKind(kind)) field = typed(undefined);
    else field = text;

    const metaAdornment = link === undefined && isRegisterKind(kind) && !isCombobox && (resolve !== "" || badge !== "") && (
        <Box display="flex" alignItems="center" gap="8px" paddingLeft="8px" flex="none">
            {resolve !== "" && (
                <Box as="span" css={styles.editorResolve} data-slot="editorResolve">
                    <FontAwesomeIcon icon={faArrowRightLong} style={{ fontSize: "9px" }} />
                    {resolve}
                </Box>
            )}
            {badge !== "" && <Box as="span" css={styles.editorBadge}>{badge}</Box>}
        </Box>
    );

    if (bare) {
        return (
            <Box ref={rootRef} css={styles.variantEditorSub} data-slot="variantEditorSub" onMouseDown={stop}>
                {field}
                {metaAdornment}
            </Box>
        );
    }

    return (
        <>
            <Box ref={rootRef} css={styles.editor} data-slot="editor" data-kind={kind} data-error={error ? "" : undefined} data-link={link !== undefined ? "" : undefined} onMouseDown={stop}>
                {field}
                {metaAdornment}
            </Box>
            {error && <Box css={styles.editorError} data-slot="editorError" />}
        </>
    );
});
