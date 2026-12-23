/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The inline two-zone split editor for variant columns (east-workspace#1955):
 *
 * - **Left zone (Tag select trigger + flat bordered listbox):**
 *   Shows `[● Short ▾]` (or `Not set ▾` for `Option<V>`). Clicking or pressing
 *   `Enter` / `Space` / `↓` opens a Portal flat bordered listbox matching
 *   `select.ts`. Switching tags stashes the previous tag's draft value in a
 *   per-session map and seeds the newly chosen tag from `stash` → `default` →
 *   `defaultFn(ctx)` → `Null`.
 * - **Right zone (Conditional typed value subcell):**
 *   - Omitted for `NullType` cases or unset `Option<V>`.
 *   - Embeds `<SheetEditor />` directly for `text`, `integer`, `quantity`,
 *     `date`, `reference`, `enum`, `person`, `set`, `link`, and `custom` so
 *     every native control (number stepper, segmented date input, combobox,
 *     ghost register input) works identically inside the split cell.
 *   - Opens the design system's edit popover (`SliceEditPopover`) under the
 *     cell for `StructType` and nested `VariantType` (`form`) cases: the
 *     column and case in its head, a `<FieldForm />` in its body, Cancel and
 *     Apply in its foot, as a `calculated` case opens its calculator. The
 *     focus goes to its first field, and `Enter` in a field is Apply.
 *   - Renders an interactive toggle/checkbox/cycle chip for `boolean`, `toggle`,
 *     and `cycle` subcells.
 * - **Two-zone keyboard navigation (`HOP_GRACE_MS`):**
 *   - `Tab` from tag trigger → value subcell (if present), else commits & moves right.
 *   - `Shift+Tab` from value subcell → tag trigger; from tag trigger → commits & moves left.
 *   - `Alt+ArrowUp` / `Alt+ArrowDown` steps through cases from anywhere inside the cell.
 *   - `Enter` commits as one editing transaction and moves down (or commits in place).
 *   - `Escape` cancels without writing.
 *
 * @packageDocumentation
 */

import {
    memo,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type FocusEvent,
    type KeyboardEvent,
    type MouseEvent,
} from "react";
import { Box, Popover as ChakraPopover, Portal, chakra, useRecipe, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalculator, faCaretDown, faSliders } from "@fortawesome/free-solid-svg-icons";
import {
    StringType,
    decodeBeast2For,
    defaultValue,
    encodeBeast2For,
    equalFor,
    fromEastTypeValue,
    variant,
    type EastType,
} from "@elaraai/east";
import { FieldForm, SliceEditPopover, getSomeorUndefined, type FieldOption } from "@elaraai/east-ui-components";
import { frameBounds, optionalVariantPaths } from "@elaraai/east-ui-components/internal";
import { renderRecordStepSubcell } from "../../record/cells.js";
import { recordMessages } from "../../record/messages.js";
import { setAt } from "../actions/form-check.js";
import { useFirstControlFocus } from "../actions/form-focus.js";
import { takeOnEnter } from "../actions/form-keys.js";
import { NULL_CELL, resolveMember, type SheetColumnMeta, type SheetRegisterIndex } from "../model.js";
import { candidateAt, ghostFor, resolveFor, type CandidateContext } from "../candidates.js";
import { editText, parseCell, type ParseContext } from "../parse/index.js";
import { parseDate } from "../parse/date.js";
import {
    cellToVariantValue,
    nextVariantTag,
    seedCaseValue,
    stepVariantPart,
    subcellMetaOf,
    variantCaseOf,
    variantFormSummary,
    variantKindOf,
    variantTagWidth,
    variantValueToCell,
    type SheetVariantCaseValue,
    type SheetVariantValueValue,
} from "../variant.js";
import { formatCalculatedCell } from "../calculated.js";
import { CalculatedPopover } from "./CalculatedForm.js";
import { isInsideNestedFieldPopup } from "./CalculatedEditor.js";
import { SheetEditor, isComboboxKind, type EditorFocusRequest, type EditorKey, type EditorOption } from "../Editor.js";
import { comboboxOptionsFor } from "../use-open-editor.js";
import type { SheetCellValue, SheetContextValue } from "../values.js";
import { useSheetWords } from "../words.js";

type Styles = Record<string, Record<string, unknown>>;

const stringEqual = equalFor(StringType);

const sameTag = (a: string | undefined, b: string | undefined): boolean =>
    a === undefined || b === undefined ? a === b : stringEqual(a, b);

/** Focus transition grace period between tag trigger, listbox portal, and value subcell (ms). */
const HOP_GRACE_MS = 300;

export interface VariantEditorProps {
    styles: Styles;
    meta: SheetColumnMeta;
    /** The cell's initial value when the editor opened. */
    initialCell: SheetCellValue | undefined;
    /** Which zone to focus initially: `"tag"` (opens listbox), `"value"` (focuses subcell / opens form), or `"auto"`. */
    initialZone: "tag" | "value" | "auto";
    /** Optional initial printable key typed to open the editor. */
    seed: string | undefined;
    /** Row cells (for `$summary:<key>` fallback). */
    rowCells?: ReadonlyMap<string, SheetCellValue> | undefined;
    /** The sheet's registers. */
    registers: SheetRegisterIndex;
    /** Today UTC midnight. */
    today: Date;
    /** Parse context factory for subcells. */
    parseCtx: (subMeta: SheetColumnMeta) => ParseContext;
    /** Candidate context for register/enum subcells. */
    candidateCtx: CandidateContext;
    /** Optional wire context for `defaultFn` and live struct `summary`. */
    wireCtx: SheetContextValue | undefined;
    /** Sync draft cell & dirty flag back to `EditBuffer` so click-away/navigation commits instead of blanking. */
    onDraftChange?: ((cell: SheetCellValue, dirty: boolean) => void) | undefined;
    /** Commit the edited cell as one transaction, optionally moving the selection. */
    onCommit: (cell: SheetCellValue, move?: "down" | "right" | "left" | "stay" | "blur") => void;
    /** Cancel editing and restore the original cell. */
    onCancel: () => void;
}

/** Build the initial text buffer for a scalar/register subcell. */
function bufferForValue(
    subMeta: SheetColumnMeta,
    val: SheetVariantValueValue,
    registers: SheetRegisterIndex,
    words: ReturnType<typeof useSheetWords>,
): string {
    if (val.type === "Null") return "";
    if (val.type === "Invalid") return val.value;
    const subCell = variantValueToCell(val);
    const member = subMeta.register !== undefined && subCell.type === "String"
        ? resolveMember(registers, subMeta.register, subCell.value)
        : undefined;
    return editText(subCell, subMeta, words, undefined, member);
}

/** Decode a `Blob` payload for a `form` case into a `FieldForm` root object. */
function decodeFormRoot(c: SheetVariantCaseValue, val: SheetVariantValueValue): Record<string, unknown> {
    const valueType = fromEastTypeValue(c.valueType) as EastType;
    const scalar = c.subcell.type === "form" && c.subcell.value.scalar;
    let decoded: unknown;
    if (val.type === "Blob") {
        try {
            decoded = decodeBeast2For(valueType)(val.value);
        } catch {
            decoded = undefined;
        }
    }
    if (decoded === undefined) {
        try {
            decoded = defaultValue(valueType);
        } catch {
            decoded = undefined;
        }
    }
    if (scalar) return { [c.case]: decoded };
    return (decoded !== null && typeof decoded === "object" ? decoded : {}) as Record<string, unknown>;
}

/** Encode a `FieldForm` root object back into a `Blob` variant value. */
function encodeFormRoot(c: SheetVariantCaseValue, root: Record<string, unknown>): SheetVariantValueValue {
    const valueType = fromEastTypeValue(c.valueType) as EastType;
    const scalar = c.subcell.type === "form" && c.subcell.value.scalar;
    const payload = scalar ? root[c.case] : root;
    try {
        return variant("Blob", encodeBeast2For(valueType)(payload as never));
    } catch {
        return variant("Null", null);
    }
}

/** Inline two-zone split editor for `Sheet.column.variant` & `Record.column.variant`. */
export const VariantEditor = memo(function VariantEditor({
    styles,
    meta,
    initialCell,
    initialZone,
    seed,
    rowCells,
    registers,
    today,
    parseCtx,
    candidateCtx,
    wireCtx,
    onDraftChange,
    onCommit,
    onCancel,
}: VariantEditorProps) {
    const words = useSheetWords();
    const { m } = words;
    const buttonRecipe = useRecipe({ key: "button" });
    const recordRecipe = useSlotRecipe({ key: "record" });
    const recordStyles = useMemo(() => recordRecipe({}), [recordRecipe]);
    const kind = variantKindOf(meta)!;
    const rootRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const stepRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const formRef = useRef<HTMLDivElement | null>(null);
    const hopAt = useRef<number>(Date.now());
    const committedRef = useRef(false);
    const dirtyRef = useRef(seed !== undefined);
    const parseCtxRef = useRef(parseCtx);
    parseCtxRef.current = parseCtx;
    const onDraftRef = useRef(onDraftChange);
    onDraftRef.current = onDraftChange;

    // Per-tag draft stash within this open edit session (e.g. days(5) -> by_date -> days restores 5).
    const stashRef = useRef<Map<string, SheetVariantValueValue>>(new Map());

    const initTag = initialCell?.type === "Variant"
        ? initialCell.value.tag
        : kind.optional ? undefined : kind.cases[0]?.case;
    const initVal: SheetVariantValueValue = initialCell?.type === "Variant"
        ? initialCell.value.value
        : initTag !== undefined
            ? seedCaseValue(variantCaseOf(kind, initTag)!, wireCtx)
            : variant("Null", null);

    const [tag, setTag] = useState<string | undefined>(initTag);
    const [val, setVal] = useState<SheetVariantValueValue>(initVal);
    const activeCase = useMemo(() => (tag === undefined ? undefined : variantCaseOf(kind, tag)), [kind, tag]);
    const subMeta = useMemo(() => (activeCase !== undefined && activeCase.subcell.type !== "empty" && activeCase.subcell.type !== "form" && activeCase.subcell.type !== "calculated"
        ? subcellMetaOf(meta, activeCase)
        : undefined), [meta, activeCase]);

    // Determine initial zone: if user clicked tag or active case has no value, open tag listbox.
    const startInTag = initialZone === "tag" || activeCase === undefined || activeCase.subcell.type === "empty";
    const [zone, setZone] = useState<"tag" | "value">(startInTag ? "tag" : "value");
    const [menuOpen, setMenuOpen] = useState<boolean>(initialZone === "tag" || (initialZone === "auto" && (activeCase === undefined || activeCase.subcell.type === "empty")));
    const [formOpen, setFormOpen] = useState<boolean>(!startInTag && (activeCase?.subcell.type === "form" || activeCase?.subcell.type === "calculated"));
    const [subFocus, setSubFocus] = useState<EditorFocusRequest>({ seq: 1, selectAll: seed === undefined });
    const [subErr, setSubErr] = useState(false);

    // Subcell text buffer for SheetEditor-backed subcells.
    const [buffer, setBuffer] = useState<string>(() => {
        if (seed !== undefined && subMeta !== undefined) return seed;
        if (subMeta === undefined) return "";
        return bufferForValue(subMeta, initVal, registers, words);
    });
    const [hi, setHi] = useState<number>(0);
    const [pickKey, setPickKey] = useState<string | undefined>(undefined);

    // Form root state for `StructType` / nested `VariantType` popovers — and the same as its last write left it, which
    // ⏎ in a field takes before the form has drawn again.
    const [formRoot, setFormRoot] = useState<Record<string, unknown>>(() =>
        activeCase?.subcell.type === "form" ? decodeFormRoot(activeCase, initVal) : {},
    );
    const formRootRef = useRef(formRoot);
    const writeFormRoot = useCallback((root: Record<string, unknown>) => {
        formRootRef.current = root;
        setFormRoot(root);
    }, []);

    // Highlighted index inside the flat bordered tag listbox (0 = "Not set" when optional).
    const menuItems = useMemo(() => {
        const list: { key: string | undefined; label: string; tone?: string | undefined; unset?: boolean }[] = [];
        if (kind.optional) list.push({ key: undefined, label: m.variantNotSet(), unset: true });
        for (const c of kind.cases) {
            list.push({ key: c.case, label: c.label, tone: getSomeorUndefined(c.tone)?.type });
        }
        return list;
    }, [kind, m]);

    const [menuIndex, setMenuIndex] = useState<number>(() => {
        if (seed !== undefined && (initTag === undefined || variantCaseOf(kind, initTag)?.subcell.type === "empty")) {
            const q = seed.trim().toLowerCase();
            if (q !== "") {
                const match = menuItems.findIndex((item) => item.key !== undefined && item.label.toLowerCase().startsWith(q));
                if (match >= 0) return match;
            }
        }
        const idx = menuItems.findIndex((item) => sameTag(item.key, initTag));
        return idx >= 0 ? idx : 0;
    });

    const menuPositioning = useMemo(() => ({
        placement: "bottom-start" as const,
        offset: { mainAxis: 4, crossAxis: 0 },
        getAnchorRect: () => triggerRef.current?.getBoundingClientRect() ?? null,
        boundary: () => frameBounds(() => triggerRef.current, () => menuRef.current),
    }), []);

    // The cell's own rect, which a form's and a calculator's edit popover hang from.
    const hangFromCell = useCallback(() => {
        const box = rootRef.current?.getBoundingClientRect();
        return box === undefined ? null : { x: box.x, y: box.y, width: box.width, height: box.height };
    }, []);

    // Focus the trigger button when zone moves to `"tag"`, or the step button for inline boolean/toggle/cycle subcells.
    useEffect(() => {
        if (zone === "tag") {
            hopAt.current = Date.now();
            triggerRef.current?.focus({ preventScroll: true });
        } else if (activeCase?.subcell.type === "boolean" || activeCase?.subcell.type === "toggle" || activeCase?.subcell.type === "cycle") {
            hopAt.current = Date.now();
            stepRef.current?.focus({ preventScroll: true });
        }
    }, [zone, activeCase]);

    /** Resolve the current editor state into a `SheetVariantValueValue` for the active case. */
    const resolveActiveValue = useCallback((
        c: SheetVariantCaseValue | undefined,
        sMeta: SheetColumnMeta | undefined,
        buf: string,
        curVal: SheetVariantValueValue,
        curFormRoot: Record<string, unknown>,
        curPick: string | undefined,
    ): { next: SheetVariantValueValue; invalid: boolean } => {
        if (c === undefined || c.subcell.type === "empty") return { next: variant("Null", null), invalid: false };
        if (c.subcell.type === "form") {
            return { next: encodeFormRoot(c, curFormRoot), invalid: false };
        }
        if (c.subcell.type === "calculated") {
            return { next: curVal, invalid: false };
        }
        if (c.subcell.type === "boolean" || c.subcell.type === "toggle" || c.subcell.type === "cycle") {
            return { next: curVal, invalid: false };
        }
        if (sMeta === undefined) return { next: curVal, invalid: false };
        if (curPick !== undefined && isComboboxKind(sMeta.kind)) {
            return { next: variant("String", curPick), invalid: false };
        }
        const outcome = parseCell(sMeta, buf, parseCtxRef.current(sMeta));
        if (outcome.kind === "blank") return { next: variant("Null", null), invalid: false };
        if (outcome.kind === "cell") return { next: cellToVariantValue(outcome.cell), invalid: false };
        return { next: variant("Invalid", buf), invalid: true };
    }, []);

    /** Build a `SheetCellValue` from the current active case + resolved payload, or `NULL_CELL` when unset. */
    const buildCell = useCallback((
        nextTag: string | undefined,
        nextVal: SheetVariantValueValue,
    ): SheetCellValue => {
        if (nextTag === undefined) return NULL_CELL;
        return variant("Variant", { tag: nextTag, value: nextVal });
    }, []);

    // Keep EditBuffer synchronized whenever local draft state becomes dirty so click-away / row pick commits cleanly.
    const syncedDraftRef = useRef<{ tag: string | undefined; val: SheetVariantValueValue; buffer: string; formRoot: Record<string, unknown>; pickKey: string | undefined } | null>(null);
    useEffect(() => {
        if (!dirtyRef.current || onDraftRef.current === undefined) return;
        const prev = syncedDraftRef.current;
        if (
            prev !== null
            && prev.tag === tag
            && Object.is(prev.val, val)
            && prev.buffer === buffer
            && Object.is(prev.formRoot, formRoot)
            && prev.pickKey === pickKey
        ) {
            return;
        }
        syncedDraftRef.current = { tag, val, buffer, formRoot, pickKey };
        const c = activeCase;
        const nextVal = c === undefined
            ? variant("Null", null)
            : resolveActiveValue(c, subMeta, buffer, val, formRoot, pickKey).next;
        onDraftRef.current(buildCell(tag, nextVal), true);
    }, [tag, activeCase, subMeta, buffer, val, formRoot, pickKey, resolveActiveValue, buildCell]);

    /** Stash the current tag's edited value and switch to `nextTag` (or `undefined` for `Not set`). */
    const switchTag = useCallback((nextTag: string | undefined, openValueZone: boolean) => {
        hopAt.current = Date.now();
        dirtyRef.current = true;
        // Save current tag's draft value into the per-session stash before switching.
        if (activeCase !== undefined && activeCase.subcell.type !== "empty") {
            const { next } = resolveActiveValue(activeCase, subMeta, buffer, val, formRoot, pickKey);
            if (next.type !== "Null") {
                stashRef.current.set(activeCase.case, next);
            }
        }
        setTag(nextTag);
        setSubErr(false);
        setPickKey(undefined);
        setHi(0);
        if (nextTag === undefined) {
            setVal(variant("Null", null));
            setBuffer("");
            setMenuOpen(false);
            setFormOpen(false);
            setZone("tag");
            return;
        }
        const nextCase = variantCaseOf(kind, nextTag);
        if (nextCase === undefined) return;
        const seeded = seedCaseValue(nextCase, wireCtx, stashRef.current);
        setVal(seeded);
        if (nextCase.subcell.type === "empty") {
            setBuffer("");
            setMenuOpen(false);
            setFormOpen(false);
            setZone("tag");
            return;
        }
        if (nextCase.subcell.type === "form") {
            writeFormRoot(decodeFormRoot(nextCase, seeded));
            setBuffer("");
            setMenuOpen(false);
            setFormOpen(openValueZone);
            setZone(openValueZone ? "value" : "tag");
            return;
        }
        if (nextCase.subcell.type === "calculated") {
            setBuffer("");
            setMenuOpen(false);
            setFormOpen(openValueZone);
            setZone(openValueZone ? "value" : "tag");
            return;
        }
        const nextSubMeta = subcellMetaOf(meta, nextCase);
        setBuffer(bufferForValue(nextSubMeta, seeded, registers, words));
        setMenuOpen(false);
        setFormOpen(false);
        if (openValueZone) {
            setZone("value");
            setSubFocus((f) => ({ seq: f.seq + 1, selectAll: true }));
        }
    }, [activeCase, subMeta, buffer, val, formRoot, pickKey, kind, wireCtx, meta, registers, words, resolveActiveValue, writeFormRoot]);

    /** Commit the current variant state as ONE transaction. */
    const commitNow = useCallback((move: "down" | "right" | "left" | "stay" | "blur" = "stay", override?: { tag?: string | undefined; val?: SheetVariantValueValue }) => {
        if (committedRef.current) return;
        committedRef.current = true;
        const finalTag = override !== undefined && "tag" in override ? override.tag : tag;
        if (finalTag === undefined) {
            onCommit(NULL_CELL, move);
            return;
        }
        const c = variantCaseOf(kind, finalTag);
        if (c === undefined) {
            onCommit(NULL_CELL, move);
            return;
        }
        const finalVal = override?.val !== undefined
            ? override.val
            : resolveActiveValue(c, subMeta, buffer, val, formRoot, pickKey).next;
        onCommit(variant("Variant", { tag: finalTag, value: finalVal }), move);
    }, [tag, kind, subMeta, buffer, val, formRoot, pickKey, resolveActiveValue, onCommit]);

    /** Step to the previous or next variant case (`Alt+ArrowUp` / `Alt+ArrowDown`), in the order the grid steps them. */
    const stepCase = useCallback((delta: -1 | 1) => {
        if (kind.cases.length === 0) return;
        const nextTag = nextVariantTag(kind, tag, delta);
        setMenuIndex(Math.max(0, menuItems.findIndex((item) => sameTag(item.key, nextTag))));
        switchTag(nextTag, zone === "value");
    }, [kind, menuItems, tag, switchTag, zone]);

    // Handle keyboard events on the tag trigger (and while listbox is open).
    const handleTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            stepCase(e.key === "ArrowDown" ? 1 : -1);
            return;
        }
        if (e.key === "Escape") {
            e.preventDefault();
            if (menuOpen) {
                setMenuOpen(false);
            } else {
                onCancel();
            }
            return;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!menuOpen) {
                setMenuOpen(true);
                const idx = menuItems.findIndex((item) => sameTag(item.key, tag));
                setMenuIndex(idx >= 0 ? idx : 0);
            } else {
                setMenuIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + menuItems.length) % menuItems.length);
            }
            return;
        }
        if (e.key === " " && !menuOpen) {
            e.preventDefault();
            setMenuOpen(true);
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            if (menuOpen) {
                const picked = menuItems[menuIndex];
                if (picked !== undefined) {
                    const nextCase = picked.key === undefined ? undefined : variantCaseOf(kind, picked.key);
                    if (nextCase === undefined || nextCase.subcell.type === "empty") {
                        commitNow("down", { tag: picked.key, val: variant("Null", null) });
                    } else {
                        switchTag(picked.key, true);
                    }
                }
            } else {
                commitNow("down");
            }
            return;
        }
        if (e.key === "Tab") {
            e.preventDefault();
            setMenuOpen(false);
            if (!e.shiftKey && activeCase !== undefined && activeCase.subcell.type !== "empty") {
                hopAt.current = Date.now();
                setZone("value");
                if (activeCase.subcell.type === "form" || activeCase.subcell.type === "calculated") {
                    setFormOpen(true);
                } else {
                    setSubFocus((f) => ({ seq: f.seq + 1, selectAll: true }));
                }
            } else {
                commitNow(e.shiftKey ? "left" : "right");
            }
        }
    };

    // Handle blur out of the entire variant editor (guarding Portal listbox, combobox, and form popover).
    const handleRootBlur = (e: FocusEvent<HTMLElement>) => {
        const to = e.relatedTarget as HTMLElement | null;
        if (to !== null) {
            if (rootRef.current?.contains(to)) return;
            if (menuRef.current?.contains(to)) return;
            if (popoverRef.current?.contains(to)) return;
            if (to.closest('[data-scope="combobox"][data-part="content"]') !== null) return;
            if (to.closest('[data-scope="select"][data-part="content"]') !== null) return;
            if (isInsideNestedFieldPopup(to)) return;
        }
        if (Date.now() - hopAt.current < HOP_GRACE_MS) return;
        if (dirtyRef.current) commitNow("blur");
        else onCancel();
    };

    // Close on outside mousedown if a portal popover is open (skip clicks inside grid cells/rows so `cell.down` handles commit + selection).
    useEffect(() => {
        if (!menuOpen && !formOpen) return;
        const onDocDown = (ev: globalThis.MouseEvent) => {
            const target = ev.target as Node | null;
            if (target === null) return;
            if (rootRef.current?.contains(target)) return;
            if (menuRef.current?.contains(target)) return;
            if (popoverRef.current?.contains(target)) return;
            if (target instanceof Element) {
                if (target.closest('[data-scope="select"][data-part="content"], [data-scope="combobox"][data-part="content"]') !== null) return;
                if (isInsideNestedFieldPopup(target)) return;
                if (target.closest('[role="gridcell"], [data-row-number]') !== null) return;
            }
            if (dirtyRef.current) commitNow("blur");
            else onCancel();
        };
        document.addEventListener("mousedown", onDocDown, true);
        return () => document.removeEventListener("mousedown", onDocDown, true);
    }, [menuOpen, formOpen, commitNow, onCancel]);

    // Subcell SheetEditor helpers (candidates, ghost, combobox, date).
    const subCand = useMemo(() => {
        if (subMeta === undefined) return undefined;
        return candidateAt(subMeta, buffer, hi, candidateCtx);
    }, [subMeta, buffer, hi, candidateCtx]);
    const subGhost = ghostFor(buffer, subCand?.label);
    const subResolve = resolveFor(buffer, subCand?.label);
    const subDate = useMemo(() => {
        if (subMeta === undefined || subMeta.kind !== "date") return undefined;
        return parseDate(buffer, { today, base: parseCtx(subMeta).baseDate }) ?? undefined;
    }, [subMeta, buffer, today, parseCtx]);

    const subCombobox = useMemo<{ options: EditorOption[]; highlighted: number; browse: boolean } | undefined>(() => {
        if (subMeta === undefined || (subMeta.kind !== "enum" && subMeta.kind !== "person")) return undefined;
        return comboboxOptionsFor(subMeta, buffer, pickKey, hi, candidateCtx, registers);
    }, [subMeta, candidateCtx, registers, buffer, pickKey, hi]);

    const handleSubKey = useCallback((k: EditorKey): boolean => {
        if (k.alt && (k.key === "ArrowUp" || k.key === "ArrowDown")) {
            stepCase(k.key === "ArrowDown" ? 1 : -1);
            return true;
        }
        if (k.key === "Escape") {
            onCancel();
            return true;
        }
        if (k.key === "Enter") {
            commitNow("down");
            return true;
        }
        if (k.key === "Tab") {
            if (k.shift) {
                hopAt.current = Date.now();
                setZone("tag");
                return true;
            }
            commitNow("right");
            return true;
        }
        if (k.key === "ArrowRight" && k.atEnd && subGhost !== "") {
            setBuffer((b) => b + subGhost);
            return true;
        }
        return false;
    }, [stepCase, onCancel, commitNow, subGhost]);

    const handleSubPick = useCallback((option: EditorOption) => {
        dirtyRef.current = true;
        setPickKey(option.key);
        setBuffer(option.label);
        commitNow("down", { val: variant("String", option.key) });
    }, [commitNow]);

    const handleSubBrowse = useCallback((option: EditorOption) => {
        dirtyRef.current = true;
        setPickKey(option.key);
        setBuffer(option.label);
    }, []);

    const formOptVariants = useMemo(() => (
        activeCase?.subcell.type === "form" ? optionalVariantPaths(activeCase.subcell.value.specs) : undefined
    ), [activeCase]);

    // Options map for `FieldForm` popover (for any `reference` fields inside a struct/nested-variant case).
    const formOptions = useMemo(() => {
        if (activeCase?.subcell.type !== "form") return undefined;
        const out: Record<string, FieldOption[]> = {};
        for (const spec of activeCase.subcell.value.specs) {
            if (spec.editor.type !== "reference") continue;
            const regName = spec.editor.value.of;
            out[regName] = (registers.byName.get(regName) ?? []).map((member) => ({ key: member.key, label: !stringEqual(member.label, "") ? member.label : member.key }));
        }
        return Object.keys(out).length > 0 ? out : undefined;
    }, [activeCase, registers]);

    const handleFormChange = useCallback((path: readonly string[], next: unknown) => {
        dirtyRef.current = true;
        const updated = setAt(formRootRef.current, path, next, formOptVariants) as Record<string, unknown>;
        writeFormRoot(updated);
        if (activeCase !== undefined) setVal(encodeFormRoot(activeCase, updated));
    }, [activeCase, formOptVariants, writeFormRoot]);

    // A struct case's form, open: the focus in its first field, its value selected, as an action's form and a
    // calculator take it — and again on another case's form.
    useFirstControlFocus(formRef, formOpen && activeCase?.subcell.type === "form" ? activeCase.case : false);

    // A struct case's form applied — its Apply, or ⏎ in a field: the case's fields as their last edit left them, the
    // cell's value in one transaction.
    const applyForm = (): void => {
        if (activeCase?.subcell.type !== "form") return;
        commitNow("stay", { val: encodeFormRoot(activeCase, formRootRef.current) });
    };
    const applyFormRef = useRef(applyForm);
    applyFormRef.current = applyForm;

    // Inline boolean / toggle / cycle stepper inside the value zone: the grid's own step of the subcell, and committed.
    const stepInlineSubcell = useCallback((back: boolean) => {
        if (tag === undefined) return;
        const stepped = stepVariantPart(meta, buildCell(tag, val), registers, back ? -1 : 1);
        if (stepped?.type !== "Variant") return;
        dirtyRef.current = true;
        setVal(stepped.value.value);
        commitNow("stay", { val: stepped.value.value });
    }, [tag, meta, val, registers, buildCell, commitNow]);

    const triggerLabel = activeCase === undefined
        ? m.variantNotSet()
        : getSomeorUndefined(activeCase.short) ?? activeCase.label;
    const tone = activeCase === undefined ? undefined : getSomeorUndefined(activeCase.tone)?.type;
    const hasValue = activeCase !== undefined && activeCase.subcell.type !== "empty";

    const stopDown = (e: MouseEvent) => e.stopPropagation();

    return (
        <>
        <Box
            ref={rootRef}
            css={styles.editor}
            data-slot="editor"
            data-variant-editor=""
            data-sub-kind={subMeta?.kind}
            data-error={subErr ? "" : undefined}
            onMouseDown={stopDown}
            onClick={stopDown}
            onDoubleClick={stopDown}
            onBlur={handleRootBlur}
        >
            <Box
                css={styles.variantEditor}
                style={{ "--variant-tag-w": variantTagWidth(kind, true) } as CSSProperties}
                data-slot="variantEditor"
                onKeyDownCapture={(e: KeyboardEvent<HTMLDivElement>) => {
                    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                        e.preventDefault();
                        e.stopPropagation();
                        stepCase(e.key === "ArrowDown" ? 1 : -1);
                    }
                }}
            >
                <chakra.button
                    ref={triggerRef}
                    type="button"
                    css={styles.variantTrigger}
                    data-slot="variantTrigger"
                    data-variant-zone="tag"
                    data-tone={tone}
                    data-open={menuOpen ? "" : undefined}
                    data-unset={activeCase === undefined ? "" : undefined}
                    aria-haspopup="listbox"
                    aria-expanded={menuOpen}
                    aria-label={m.variantTypeLabel({ header: meta.header })}
                    onClick={() => {
                        hopAt.current = Date.now();
                        setZone("tag");
                        setFormOpen(false);
                        setMenuOpen((o) => !o);
                    }}
                    onKeyDown={handleTriggerKey}
                >
                    <Box as="span" css={styles.variantTriggerLabel} data-slot="variantTriggerLabel">
                        {tone !== undefined && (
                            <Box as="span" css={styles.variantDot} data-slot="variantDot" data-tone={tone} aria-hidden="true" />
                        )}
                        <span>{triggerLabel}</span>
                    </Box>
                    <Box as="span" css={styles.variantCaret} data-slot="variantCaret" aria-hidden="true">
                        <FontAwesomeIcon icon={faCaretDown} />
                    </Box>
                </chakra.button>

                {hasValue && activeCase !== undefined && (
                    <>
                        <Box as="span" css={styles.variantSep} data-slot="variantSep" aria-hidden="true" />
                        {activeCase.subcell.type === "form" ? (
                            <Box css={styles.variantEditorSub} data-slot="variantEditorSub">
                                <chakra.button
                                    type="button"
                                    css={styles.variantValue}
                                    data-slot="variantValue"
                                    data-form=""
                                    onClick={() => {
                                        hopAt.current = Date.now();
                                        setMenuOpen(false);
                                        setFormOpen((o) => !o);
                                    }}
                                    onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                                        e.stopPropagation();
                                        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                                            e.preventDefault();
                                            stepCase(e.key === "ArrowDown" ? 1 : -1);
                                        } else if (e.key === "Escape") {
                                            e.preventDefault();
                                            onCancel();
                                        } else if (e.key === "Enter") {
                                            e.preventDefault();
                                            commitNow("down");
                                        } else if (e.key === "Tab") {
                                            e.preventDefault();
                                            if (e.shiftKey) { setFormOpen(false); setZone("tag"); }
                                            else commitNow("right");
                                        }
                                    }}
                                >
                                    <span>
                                        {val.type === "Blob"
                                            ? (variantFormSummary(kind, activeCase, val.value, rowCells, wireCtx, words) || m.variantSet())
                                            : m.variantSet()}
                                    </span>
                                    <Box as="span" css={styles.variantEditIcon} aria-hidden="true">
                                        <FontAwesomeIcon icon={faSliders} />
                                    </Box>
                                </chakra.button>
                            </Box>
                        ) : activeCase.subcell.type === "calculated" ? (
                            <Box css={styles.variantEditorSub} data-slot="variantEditorSub">
                                <chakra.button
                                    type="button"
                                    css={styles.variantValue}
                                    data-slot="variantValue"
                                    data-form=""
                                    onClick={() => {
                                        hopAt.current = Date.now();
                                        setMenuOpen(false);
                                        setFormOpen((o) => !o);
                                    }}
                                    onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                                        e.stopPropagation();
                                        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                                            e.preventDefault();
                                            stepCase(e.key === "ArrowDown" ? 1 : -1);
                                        } else if (e.key === "Escape") {
                                            e.preventDefault();
                                            onCancel();
                                        } else if (e.key === "Enter") {
                                            e.preventDefault();
                                            setFormOpen(true);
                                        } else if (e.key === "Tab") {
                                            e.preventDefault();
                                            if (e.shiftKey) { setFormOpen(false); setZone("tag"); }
                                            else commitNow("right");
                                        }
                                    }}
                                >
                                    <span>
                                        {(() => {
                                            const driverKey = getSomeorUndefined(wireCtx?.driver);
                                            const uom = getSomeorUndefined(activeCase.subcell.value.uom);
                                            const calcUnit = (driverKey !== undefined ? uom?.get(driverKey) : undefined) ?? getSomeorUndefined(activeCase.subcell.value.unit);
                                            const formatted = val.type === "Null"
                                                ? ""
                                                : formatCalculatedCell(variantValueToCell(val), activeCase.subcell.value, words, calcUnit, true);
                                            return formatted !== "" ? formatted : m.calculatedEmpty();
                                        })()}
                                    </span>
                                    <Box as="span" css={styles.variantEditIcon} aria-hidden="true">
                                        <FontAwesomeIcon icon={faCalculator} />
                                    </Box>
                                </chakra.button>
                            </Box>
                        ) : activeCase.subcell.type === "boolean" || activeCase.subcell.type === "toggle" || activeCase.subcell.type === "cycle" ? (
                            <Box css={styles.variantEditorSub} data-slot="variantEditorSub">
                                <chakra.button
                                    ref={stepRef}
                                    type="button"
                                    css={styles.variantValue}
                                    data-slot="variantValue"
                                    data-step=""
                                    role={activeCase.subcell.type === "boolean" ? "checkbox" : undefined}
                                    aria-checked={activeCase.subcell.type === "boolean" ? (val.type === "Boolean" && val.value) : undefined}
                                    aria-label={`${meta.header} ${activeCase.label}`}
                                    onClick={(e: MouseEvent<HTMLButtonElement>) => stepInlineSubcell(e.shiftKey)}
                                    onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                                        e.stopPropagation();
                                        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                                            e.preventDefault();
                                            stepCase(e.key === "ArrowDown" ? 1 : -1);
                                        } else if (e.key === " ") {
                                            e.preventDefault();
                                            stepInlineSubcell(e.shiftKey);
                                        } else if (e.key === "Enter") {
                                            e.preventDefault();
                                            commitNow("down");
                                        } else if (e.key === "Escape") {
                                            e.preventDefault();
                                            onCancel();
                                        } else if (e.key === "Tab") {
                                            e.preventDefault();
                                            if (e.shiftKey) setZone("tag");
                                            else commitNow("right");
                                        }
                                    }}
                                >
                                    {renderRecordStepSubcell({
                                        styles: recordStyles,
                                        kind: activeCase.subcell.type,
                                        on: activeCase.subcell.type === "boolean" || activeCase.subcell.type === "toggle"
                                            ? (val.type === "Boolean" ? val.value : undefined)
                                            : undefined,
                                        toggle: activeCase.subcell.type === "toggle"
                                            ? { on: activeCase.subcell.value.on, off: activeCase.subcell.value.off, look: activeCase.subcell.value.look.type }
                                            : undefined,
                                        cycle: activeCase.subcell.type === "cycle"
                                            ? { key: val.type === "String" ? val.value : "", register: activeCase.subcell.value.register, scale: activeCase.subcell.value.scale, look: activeCase.subcell.value.look.type }
                                            : undefined,
                                        registers,
                                        absentText: recordMessages.absent(),
                                    }).content}
                                </chakra.button>
                            </Box>
                        ) : subMeta !== undefined ? (
                            <SheetEditor
                                bare
                                styles={styles}
                                kind={subMeta.kind}
                                value={buffer}
                                date={subDate}
                                seed={seed}
                                ghost={subGhost}
                                resolve={subResolve}
                                badge=""
                                error={subErr}
                                focus={subFocus}
                                ariaLabel={`${meta.header} ${activeCase.label}`}
                                link={undefined}
                                options={subCombobox?.options}
                                highlighted={subCombobox?.highlighted}
                                browse={subCombobox?.browse}
                                onPick={handleSubPick}
                                onBrowse={handleSubBrowse}
                                whenLevel={undefined}
                                onChange={(next) => {
                                    dirtyRef.current = true;
                                    setBuffer(next);
                                    setPickKey(undefined);
                                    setSubErr(false);
                                }}
                                onKey={handleSubKey}
                                onBlur={() => {
                                    if (Date.now() - hopAt.current < HOP_GRACE_MS) return;
                                    // Root blur handler commits if focus actually left the variant editor.
                                }}
                                onHalfDown={() => {}}
                                onChipRemove={() => {}}
                            />
                        ) : null}
                    </>
                )}
            </Box>

            <ChakraPopover.Root
                open={menuOpen}
                positioning={menuPositioning}
                autoFocus={false}
                closeOnInteractOutside={false}
                closeOnEscape={false}
                lazyMount
                unmountOnExit
            >
                <Portal>
                    <ChakraPopover.Positioner>
                        <ChakraPopover.Content
                            ref={menuRef}
                            css={styles.variantMenu}
                            role="listbox"
                            aria-label={m.variantOptionsLabel({ header: meta.header })}
                            data-slot="variantMenu"
                            onMouseDown={(e: MouseEvent) => e.preventDefault()}
                        >
                            {menuItems.map((item, idx) => {
                                const selected = sameTag(item.key, tag);
                                return (
                                    <chakra.button
                                        key={item.key === undefined ? "__unset__" : `case:${item.key}`}
                                        type="button"
                                        role="option"
                                        aria-selected={selected}
                                        css={styles.variantOption}
                                        data-slot="variantOption"
                                        data-case={item.key ?? ""}
                                        data-selected={selected ? "" : undefined}
                                        data-highlighted={idx === menuIndex ? "" : undefined}
                                        data-unset={item.unset === true ? "" : undefined}
                                        onMouseEnter={() => setMenuIndex(idx)}
                                        onClick={() => {
                                            const nextCase = item.key === undefined ? undefined : variantCaseOf(kind, item.key);
                                            if (nextCase === undefined || nextCase.subcell.type === "empty") {
                                                commitNow("stay", { tag: item.key, val: variant("Null", null) });
                                            } else {
                                                switchTag(item.key, true);
                                            }
                                        }}
                                    >
                                        {item.tone !== undefined && (
                                            <Box as="span" css={styles.variantDot} data-slot="variantDot" data-tone={item.tone} aria-hidden="true" />
                                        )}
                                        <span>{item.label}</span>
                                    </chakra.button>
                                );
                            })}
                        </ChakraPopover.Content>
                    </ChakraPopover.Positioner>
                </Portal>
            </ChakraPopover.Root>

            {/* A struct's or a nested variant's fields: the design system's edit popover, hung under the cell. This
                editor closes it on a press outside it, committing what was changed, so the popover leaves that press
                alone; Esc, its × and Cancel end the edit and write nothing. Its foot's actions are the popover's
                Default ones, never a Primary. ⏎ in a field is Apply, as every form of the Sheet takes its Enter
                (`form-keys.ts`): its fields tell what is typed as the keyboard leaves them, so it leaves for Apply
                first. */}
            {activeCase !== undefined && activeCase.subcell.type === "form" && formOpen && (
                <SliceEditPopover
                    key={activeCase.case}
                    open
                    onOpenChange={(next) => { if (!next) onCancel(); }}
                    closeOnInteractOutside={false}
                    anchor={null}
                    hangFrom={hangFromCell}
                    placement="bottom-start"
                    still
                    contentRef={popoverRef}
                    label={`${meta.header}: ${activeCase.label}`}
                    ariaLabel={`${meta.header}: ${activeCase.label}`}
                    footActions={(
                        <>
                            <chakra.button
                                type="button"
                                css={buttonRecipe({ variant: "outline", size: "xs" })}
                                data-variant-cancel=""
                                onClick={onCancel}
                            >
                                {m.actionFormCancel()}
                            </chakra.button>
                            <chakra.button
                                type="button"
                                css={buttonRecipe({ variant: "outline", size: "xs" })}
                                data-variant-apply=""
                                onClick={applyForm}
                            >
                                {m.variantApply()}
                            </chakra.button>
                        </>
                    )}
                >
                    <Box
                        ref={formRef}
                        data-variant-form=""
                        onKeyDownCapture={(event: KeyboardEvent<HTMLDivElement>) => {
                            takeOnEnter(event, () => applyFormRef.current(), () => popoverRef.current?.querySelector<HTMLElement>("[data-variant-apply]"));
                        }}
                    >
                        <FieldForm
                            specs={activeCase.subcell.value.specs}
                            value={formRoot}
                            options={formOptions}
                            onChange={handleFormChange}
                            takesUnset
                        />
                    </Box>
                </SliceEditPopover>
            )}

            {activeCase !== undefined && activeCase.subcell.type === "calculated" && formOpen && (
                <CalculatedPopover
                    key={activeCase.case}
                    open
                    closeOnInteractOutside={false}
                    hangFrom={hangFromCell}
                    contentRef={popoverRef}
                    styles={styles}
                    kind={activeCase.subcell.value}
                    title={`${meta.header}: ${activeCase.label}`}
                    currentCell={variantValueToCell(val)}
                    unit={(() => {
                        const driverKey = getSomeorUndefined(wireCtx?.driver);
                        const uom = getSomeorUndefined(activeCase.subcell.value.uom);
                        return (driverKey !== undefined ? uom?.get(driverKey) : undefined) ?? getSomeorUndefined(activeCase.subcell.value.unit);
                    })()}
                    registers={registers}
                    wireCtx={wireCtx}
                    writable
                    onApply={(nextCell) => {
                        const nextVal = cellToVariantValue(nextCell);
                        dirtyRef.current = true;
                        setVal(nextVal);
                        commitNow("stay", { val: nextVal });
                    }}
                    onCancel={onCancel}
                />
            )}
        </Box>
        {subErr && <Box css={styles.editorError} data-slot="editorError" />}
        </>
    );
});
