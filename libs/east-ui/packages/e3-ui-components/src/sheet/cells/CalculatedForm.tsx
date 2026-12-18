/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared interactive calculator surfaces — composed exclusively from existing
 * East UI primitives (`SliceEditPopover`, `FieldForm`, `BannerView`, `button`):
 * - Desktop `<CalculatedPopover />`: wraps `SliceEditPopover` (shared with
 *   `ActionForm` and `Slice`) around `FieldForm` + `BannerView`.
 * - Mobile `SheetCellEditor` & Details `<CalculatedForm />`: renders the same
 *   `FieldForm` + `BannerView` body and actions inline with zero floating popovers.
 * - Details `<CalculatedInspectorField />`: current value + Calculate/Recalculate
 *   toggle expanding `<CalculatedForm place="inline" />` in flow.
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
    type KeyboardEvent,
    type MouseEvent,
    type RefObject,
} from "react";
import { Box, chakra, useRecipe } from "@chakra-ui/react";
import { none, type option } from "@elaraai/east";
import type { FieldSpecValue } from "@elaraai/east-ui/internal";
import { BannerView, FieldForm, SliceEditPopover, getSomeorUndefined } from "@elaraai/east-ui-components";
import { optionalVariantPaths } from "@elaraai/east-ui-components/internal";
import { FIRST_CONTROL, setAt } from "../actions/form-check.js";
import {
    CALCULATED_READONLY_PREFIX,
    calculatedFormBlocks,
    calculatedRegisterOptions,
    evaluateCalculated,
    evaluateCalculatedContext,
    evaluateCalculatedOverride,
    formatCalculatedCell,
    resolveOverrideSpec,
    seedCalculatedInputs,
    type SheetCalculatedKindValue,
} from "../calculated.js";
import { cellIsBlank, type SheetRegisterIndex } from "../model.js";
import type { SheetCellValue, SheetContextValue } from "../values.js";
import { useSheetWords } from "../words.js";

type Styles = Record<string, Record<string, unknown>>;

/** Whether a nested Ark/Chakra select, combobox, or date-picker popup is currently open. */
function hasOpenNestedPopup(): boolean {
    if (typeof document === "undefined") return false;
    return document.querySelector(
        '[data-scope="select"][data-part="content"][data-state="open"], '
        + '[data-scope="combobox"][data-part="content"][data-state="open"], '
        + '[data-scope="date-picker"][data-part="content"][data-state="open"]',
    ) !== null;
}

export interface CalculatedCommonProps {
    /** Sheet slot styles (`sheetSlotRecipe`). */
    styles: Styles;
    /** Decoded calculated column kind. */
    kind: SheetCalculatedKindValue;
    /** Heading shown in the popover header (column header or `"Column: Case"`). */
    title: string;
    /** Current stored cell value (for `initial` seeding and popover current-value badge). */
    currentCell: SheetCellValue | undefined;
    /** Resolved unit suffix for the output value. */
    unit: string | undefined;
    /** Sheet registers for any `reference` input fields. */
    registers: SheetRegisterIndex;
    /** Active row's wire context (`calculate`, `initial`, `evaluateContext`). */
    wireCtx: SheetContextValue | undefined;
    /** Whether applying a calculated value is currently permitted. */
    writable: boolean;
    /** Called when the user commits a valid calculated value via Apply or Enter. */
    onApply: (cell: SheetCellValue) => void;
    /** Called when the user cancels or dismisses without writing. */
    onCancel: () => void;
}

/** Shared live-evaluating calculator state & body renderer (100% `FieldForm` + `BannerView`). */
function useCalculatedController({
    kind,
    currentCell,
    unit,
    registers,
    wireCtx,
    writable,
    onApply,
    onCancel,
}: Pick<CalculatedCommonProps, "kind" | "currentCell" | "unit" | "registers" | "wireCtx" | "writable" | "onApply" | "onCancel">) {
    const words = useSheetWords();
    const { m } = words;
    const bodyRef = useRef<HTMLDivElement | null>(null);

    const optVariants = useMemo(() => optionalVariantPaths(kind.specs), [kind.specs]);
    const blocks = useMemo(() => calculatedFormBlocks(kind), [kind]);
    const registerOptions = useMemo(() => calculatedRegisterOptions(kind, registers), [kind, registers]);

    const [inputs, setInputs] = useState<Record<string, unknown>>(() =>
        seedCalculatedInputs(kind, currentCell, wireCtx),
    );
    const inputsRef = useRef(inputs);
    inputsRef.current = inputs;

    // Optional manual override value (`Option<V>`, initially unset so the formula governs until filled).
    const overrideSpec = useMemo(() => resolveOverrideSpec(kind, unit), [kind, unit]);
    const overrideSpecs = useMemo<readonly FieldSpecValue[] | undefined>(
        () => (overrideSpec !== undefined ? [overrideSpec] : undefined),
        [overrideSpec],
    );
    const [overrideValue, setOverrideValue] = useState<option<unknown>>(none);
    const overrideRef = useRef<option<unknown>>(overrideValue);
    overrideRef.current = overrideValue;
    const overrideFormValue = useMemo(() => ({ override: overrideValue }), [overrideValue]);

    // Evaluate dynamic notes and read-only row/context values once per wire context change.
    const contextTexts = useMemo(() => evaluateCalculatedContext(kind, wireCtx), [kind, wireCtx]);

    // Merge live read-only context values into the object handed to `FieldForm` so read-only rows render as native East UI fields.
    const formValue = useMemo(() => {
        if (contextTexts.length === 0) return inputs;
        const merged: Record<string, unknown> = { ...inputs };
        contextTexts.forEach((val, idx) => {
            merged[`${CALCULATED_READONLY_PREFIX}${idx}`] = val !== undefined && val !== "" ? val : "—";
        });
        return merged;
    }, [inputs, contextTexts]);

    const handleFieldChange = useCallback((path: readonly string[], next: unknown) => {
        if (path[0]?.startsWith(CALCULATED_READONLY_PREFIX)) return;
        const updated = setAt(inputsRef.current, path, next, optVariants) as Record<string, unknown>;
        inputsRef.current = updated;
        setInputs(updated);
    }, [optVariants]);

    const handleOverrideChange = useCallback((_path: readonly string[], next: unknown) => {
        const opt = (next ?? none) as option<unknown>;
        overrideRef.current = opt;
        setOverrideValue(opt);
    }, []);

    // Synchronously compute live formula output and optional override on every change.
    const evalState = useMemo(
        () => evaluateCalculated(kind, inputs, wireCtx, words, unit),
        [kind, inputs, wireCtx, words, unit],
    );
    const overrideState = useMemo(
        () => evaluateCalculatedOverride(kind, overrideValue, words, unit),
        [kind, overrideValue, words, unit],
    );

    const effectiveState: "ok" | "empty" | "invalid" = overrideState !== undefined
        ? overrideState.state
        : evalState.state;
    const overridden = overrideState?.state === "ok";
    const canApply = writable && effectiveState === "ok";
    const applyRef = useRef<() => void>(() => {});
    const applyNow = useCallback(() => {
        if (!writable) return;
        const latestOverride = evaluateCalculatedOverride(kind, overrideRef.current, words, unit);
        if (latestOverride !== undefined) {
            if (latestOverride.state !== "ok") return;
            onApply(latestOverride.cell);
            return;
        }
        const latest = evaluateCalculated(kind, inputsRef.current, wireCtx, words, unit);
        if (latest.state !== "ok") return;
        onApply(latest.cell);
    }, [writable, kind, wireCtx, words, unit, onApply]);
    applyRef.current = applyNow;

    const handleKeyDownCapture = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "Escape") {
            if (hasOpenNestedPopup()) return;
            event.preventDefault();
            event.stopPropagation();
            onCancel();
            return;
        }
        if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
            const at = event.target as HTMLElement;
            if (
                at.tagName === "TEXTAREA"
                || at.closest('[aria-expanded="true"], [data-scope="tags-input"], [data-editor="checklist"]') !== null
                || hasOpenNestedPopup()
            ) return;
            if (at.tagName === "BUTTON" && at.getAttribute("role") !== "radio") return;
            event.preventDefault();
            event.stopPropagation();
            queueMicrotask(() => applyRef.current());
        }
    }, [onCancel]);

    const currentText = !cellIsBlank(currentCell) ? formatCalculatedCell(currentCell, kind, words, unit, true) : "";
    const outputLabel = getSomeorUndefined(kind.outputLabel) ?? m.calculatedOutputLabel();
    const actionLabel = getSomeorUndefined(kind.actionLabel) ?? m.calculatedApply();

    const outputStatus: "change" | "neutral" | "error" = effectiveState === "ok" ? "change" : effectiveState === "empty" ? "neutral" : "error";
    const outputTitle = overrideState !== undefined
        ? (overrideState.state === "ok"
            ? overrideState.formatted
            : (overrideState.reason !== "" ? overrideState.reason : m.calculatedInvalidDefault()))
        : evalState.state === "ok"
            ? evalState.formatted
            : evalState.state === "empty"
                ? (evalState.missingLabels.length > 0 ? m.calculatedNeeds({ fields: evalState.missingLabels }) : m.calculatedMissingInputs())
                : (evalState.reason !== "" ? evalState.reason : m.calculatedInvalidDefault());
    const outputDescription = overrideState?.state === "ok"
        ? (evalState.state === "ok" ? m.calculatedOverrideReplaces({ value: evalState.formatted }) : m.calculatedOverrideActive())
        : undefined;

    return {
        m,
        bodyRef,
        blocks,
        registerOptions,
        formValue,
        contextTexts,
        handleFieldChange,
        overrideSpecs,
        overrideFormValue,
        handleOverrideChange,
        effectiveState,
        overridden,
        canApply,
        applyNow,
        handleKeyDownCapture,
        currentText,
        outputLabel,
        actionLabel,
        outputStatus,
        outputTitle,
        outputDescription,
    };
}

/** Shared body: interleaved East UI `FieldForm` runs (editable + read-only fields), `BannerView` notes, and `BannerView` output preview (with optional unified Override input). */
function CalculatedBody({
    styles,
    bodyRef,
    blocks,
    formValue,
    registerOptions,
    contextTexts,
    writable,
    effectiveState,
    overridden,
    outputLabel,
    outputStatus,
    outputTitle,
    outputDescription,
    overrideSpecs,
    overrideFormValue,
    onFieldChange,
    onOverrideChange,
    onKeyDownCapture,
}: {
    styles: Styles;
    bodyRef: RefObject<HTMLDivElement | null>;
    blocks: ReturnType<typeof calculatedFormBlocks>;
    formValue: Record<string, unknown>;
    registerOptions: ReturnType<typeof calculatedRegisterOptions>;
    contextTexts: readonly (string | undefined)[];
    writable: boolean;
    effectiveState: "ok" | "empty" | "invalid";
    overridden: boolean;
    outputLabel: string;
    outputStatus: "change" | "neutral" | "error";
    outputTitle: string;
    outputDescription: string | undefined;
    overrideSpecs: readonly FieldSpecValue[] | undefined;
    overrideFormValue: Record<string, unknown>;
    onFieldChange: (path: readonly string[], next: unknown) => void;
    onOverrideChange: (path: readonly string[], next: unknown) => void;
    onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
    const outputTone = outputStatus === "change" ? "change" : outputStatus === "error" ? "error" : "partial";
    return (
        <Box
            ref={bodyRef}
            css={styles.calculatedItems}
            data-slot="calculatedItems"
            data-field-block=""
            onKeyDownCapture={onKeyDownCapture}
        >
            {blocks.map((block) => {
                if (block.kind === "fields") {
                    return (
                        <FieldForm
                            key={block.key}
                            specs={block.specs}
                            value={formValue}
                            options={registerOptions}
                            onChange={onFieldChange}
                            takesUnset
                            blankNumbers
                            live
                            readOnly={!writable}
                            breaches="error"
                        />
                    );
                }
                const text = block.dynamicIndex !== undefined
                    ? contextTexts[block.dynamicIndex]
                    : block.staticText;
                if (text === undefined || text.trim() === "") return null;
                const status = block.tone === "warning" ? "warning" : block.tone === "info" ? "info" : "neutral";
                return (
                    <Box key={block.key} data-calculated-note="" data-tone={block.tone}>
                        <BannerView status={status} live={false} title={text} />
                    </Box>
                );
            })}

            {overrideSpecs !== undefined ? (
                <Box
                    css={styles.calculatedOutputBox}
                    data-slot="calculatedOutputBox"
                    data-calculated-output-box=""
                    data-calculated-output=""
                    data-state={effectiveState}
                    data-overridden={overridden ? "" : undefined}
                    data-tone={outputTone}
                >
                    <BannerView
                        status={outputStatus}
                        live={effectiveState === "invalid"}
                        word={outputLabel}
                        title={outputTitle}
                        description={outputDescription}
                    />
                    <Box css={styles.calculatedOverride} data-slot="calculatedOverride" data-calculated-override="">
                        <FieldForm
                            specs={overrideSpecs}
                            value={overrideFormValue}
                            options={registerOptions}
                            onChange={onOverrideChange}
                            takesUnset
                            blankNumbers
                            live
                            readOnly={!writable}
                            breaches="error"
                        />
                    </Box>
                </Box>
            ) : (
                <Box data-calculated-output="" data-state={effectiveState}>
                    <BannerView
                        status={outputStatus}
                        live={effectiveState === "invalid"}
                        word={outputLabel}
                        title={outputTitle}
                    />
                </Box>
            )}
        </Box>
    );
}

export interface CalculatedPopoverProps extends CalculatedCommonProps {
    /** Whether the desktop popover is open. */
    open: boolean;
    /** Anchor rect callback (cell rect) for `SliceEditPopover`. */
    hangFrom: () => { x: number; y: number; width: number; height: number } | null;
    /** Ref receiving the popover content element (for outside-click checks). */
    contentRef?: RefObject<HTMLDivElement | null> | undefined;
    /** Whether outside pointer clicks dismiss the popover directly (default `true`; set `false` when `VariantEditor` owns outside dismissal). */
    closeOnInteractOutside?: boolean | undefined;
}

/**
 * Desktop calculator popover built directly on the shared `SliceEditPopover`
 * (the same popover chrome used by `ActionForm` and `Slice`), `FieldForm`, and
 * `BannerView`.
 */
export const CalculatedPopover = memo(function CalculatedPopover({
    open,
    hangFrom,
    contentRef,
    closeOnInteractOutside = true,
    styles,
    kind,
    title,
    currentCell,
    unit,
    registers,
    wireCtx,
    writable,
    onApply,
    onCancel,
}: CalculatedPopoverProps) {
    const buttonRecipe = useRecipe({ key: "button" });
    const ctrl = useCalculatedController({
        kind, currentCell, unit, registers, wireCtx, writable, onApply, onCancel,
    });

    // Focus the first input control on open (matching ActionForm).
    useEffect(() => {
        if (!open) return undefined;
        let second = 0;
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => {
                const field = ctrl.bodyRef.current?.querySelector<HTMLElement>(FIRST_CONTROL);
                field?.focus({ preventScroll: true });
                if (field instanceof HTMLInputElement) field.select();
            });
        });
        return () => {
            cancelAnimationFrame(first);
            cancelAnimationFrame(second);
        };
    }, [open, ctrl.bodyRef]);

    const setContent = useCallback((el: HTMLDivElement | null) => {
        if (el !== null) {
            el.setAttribute("data-calculated-popover", "");
            el.setAttribute("role", "dialog");
            el.setAttribute("aria-label", title);
        }
        if (contentRef !== undefined) contentRef.current = el;
    }, [contentRef, title]);

    const stopDown = (e: MouseEvent) => e.stopPropagation();

    return (
        <SliceEditPopover
            open={open}
            onOpenChange={(nextOpen) => { if (!nextOpen) onCancel(); }}
            closeOnInteractOutside={closeOnInteractOutside}
            anchor={null}
            hangFrom={hangFrom}
            placement="bottom-start"
            size="lg"
            still
            contentRef={setContent}
            initialFocusEl={() => ctrl.bodyRef.current?.querySelector<HTMLElement>(FIRST_CONTROL) ?? null}
            label={(
                <>
                    {title}
                    {ctrl.currentText !== "" && (
                        <Box as="span" css={styles.calculatedHeadMeta} data-slot="calculatedHeadMeta">
                            {ctrl.m.calculatedCurrent({ value: ctrl.currentText })}
                        </Box>
                    )}
                </>
            )}
            footActions={(
                <>
                    <chakra.button
                        type="button"
                        css={buttonRecipe({ variant: "outline", size: "xs" })}
                        data-calculated-cancel=""
                        onClick={onCancel}
                    >
                        {ctrl.m.actionFormCancel()}
                    </chakra.button>
                    <chakra.button
                        type="button"
                        css={buttonRecipe({ variant: "solid", size: "xs" })}
                        data-calculated-apply=""
                        disabled={!ctrl.canApply}
                        onClick={ctrl.applyNow}
                    >
                        {ctrl.actionLabel}
                    </chakra.button>
                </>
            )}
        >
            <Box
                data-calculated-form=""
                data-place="popover"
                onMouseDown={stopDown}
                onClick={stopDown}
                onDoubleClick={stopDown}
            >
                <CalculatedBody
                    styles={styles}
                    bodyRef={ctrl.bodyRef}
                    blocks={ctrl.blocks}
                    formValue={ctrl.formValue}
                    registerOptions={ctrl.registerOptions}
                    contextTexts={ctrl.contextTexts}
                    writable={writable}
                    effectiveState={ctrl.effectiveState}
                    overridden={ctrl.overridden}
                    outputLabel={ctrl.outputLabel}
                    outputStatus={ctrl.outputStatus}
                    outputTitle={ctrl.outputTitle}
                    outputDescription={ctrl.outputDescription}
                    overrideSpecs={ctrl.overrideSpecs}
                    overrideFormValue={ctrl.overrideFormValue}
                    onFieldChange={ctrl.handleFieldChange}
                    onOverrideChange={ctrl.handleOverrideChange}
                    onKeyDownCapture={ctrl.handleKeyDownCapture}
                />
            </Box>
        </SliceEditPopover>
    );
});

export interface CalculatedFormProps extends CalculatedCommonProps {
    /** Inline surface where the form is mounted (mobile bottom sheet or Details inspector). */
    place: "sheet" | "inline";
    /** Focus the first input control on mount. */
    autoFocus?: boolean | undefined;
}

/** Inline live-evaluating calculator form for mobile bottom panels and Details inspector. */
export const CalculatedForm = memo(function CalculatedForm({
    styles,
    kind,
    currentCell,
    unit,
    registers,
    wireCtx,
    place,
    writable,
    autoFocus = false,
    onApply,
    onCancel,
}: CalculatedFormProps) {
    const buttonRecipe = useRecipe({ key: "button" });
    const ctrl = useCalculatedController({
        kind, currentCell, unit, registers, wireCtx, writable, onApply, onCancel,
    });

    useEffect(() => {
        if (!autoFocus) return undefined;
        let second = 0;
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => {
                const field = ctrl.bodyRef.current?.querySelector<HTMLElement>(FIRST_CONTROL);
                field?.focus({ preventScroll: true });
                if (field instanceof HTMLInputElement) field.select();
            });
        });
        return () => {
            cancelAnimationFrame(first);
            cancelAnimationFrame(second);
        };
    }, [autoFocus, ctrl.bodyRef]);

    const buttonSize = place === "sheet" ? "md" : "xs";

    return (
        <Box
            css={styles.calculatedForm}
            data-slot="calculatedForm"
            data-place={place}
            data-field-block=""
            data-calculated-form=""
        >
            <CalculatedBody
                styles={styles}
                bodyRef={ctrl.bodyRef}
                blocks={ctrl.blocks}
                formValue={ctrl.formValue}
                registerOptions={ctrl.registerOptions}
                contextTexts={ctrl.contextTexts}
                writable={writable}
                effectiveState={ctrl.effectiveState}
                overridden={ctrl.overridden}
                outputLabel={ctrl.outputLabel}
                outputStatus={ctrl.outputStatus}
                outputTitle={ctrl.outputTitle}
                outputDescription={ctrl.outputDescription}
                overrideSpecs={ctrl.overrideSpecs}
                overrideFormValue={ctrl.overrideFormValue}
                onFieldChange={ctrl.handleFieldChange}
                onOverrideChange={ctrl.handleOverrideChange}
                onKeyDownCapture={ctrl.handleKeyDownCapture}
            />

            <Box css={styles.calculatedActions} data-slot="calculatedActions">
                <chakra.button
                    type="button"
                    css={buttonRecipe({ variant: "outline", size: buttonSize })}
                    data-calculated-cancel=""
                    onClick={onCancel}
                >
                    {ctrl.m.actionFormCancel()}
                </chakra.button>
                <chakra.button
                    type="button"
                    css={buttonRecipe({ variant: "solid", size: buttonSize })}
                    data-calculated-apply=""
                    disabled={!ctrl.canApply}
                    onClick={ctrl.applyNow}
                >
                    {ctrl.actionLabel}
                </chakra.button>
            </Box>
        </Box>
    );
});

export interface CalculatedInspectorFieldProps {
    styles: Styles;
    kind: SheetCalculatedKindValue;
    title: string;
    currentCell: SheetCellValue | undefined;
    unit: string | undefined;
    registers: SheetRegisterIndex;
    wireCtx: SheetContextValue | undefined;
    writable: boolean;
    touch?: boolean | undefined;
    onApply: (cell: SheetCellValue) => void;
}

/**
 * Details-inspector inline control for a calculated column (or a variant case
 * whose subcell is `calculated`): displays the current formatted value beside
 * a Calculate / Recalculate toggle that expands `<CalculatedForm place="inline" />`
 * directly in flow with zero floating popovers.
 */
export const CalculatedInspectorField = memo(function CalculatedInspectorField({
    styles,
    kind,
    title,
    currentCell,
    unit,
    registers,
    wireCtx,
    writable,
    touch = false,
    onApply,
}: CalculatedInspectorFieldProps) {
    const words = useSheetWords();
    const { m } = words;
    const buttonRecipe = useRecipe({ key: "button" });
    const [open, setOpen] = useState(false);

    const blank = cellIsBlank(currentCell);
    const formatted = blank ? "" : formatCalculatedCell(currentCell, kind, words, unit, true);

    const handleApply = useCallback((nextCell: SheetCellValue) => {
        onApply(nextCell);
        setOpen(false);
    }, [onApply]);

    const handleCancel = useCallback(() => {
        setOpen(false);
    }, []);

    return (
        <Box css={styles.calculatedInline} data-slot="calculatedInline" data-calculated-inline="">
            <Box css={styles.calculatedInlineBar} data-slot="calculatedInlineBar" data-touch={touch ? "" : undefined}>
                <Box
                    as="span"
                    css={styles.calculatedInlineValue}
                    data-slot="calculatedInlineValue"
                    data-empty={blank ? "" : undefined}
                >
                    {blank ? "—" : formatted}
                </Box>
                {writable && (
                    <chakra.button
                        type="button"
                        css={buttonRecipe({ variant: "outline", size: touch ? "md" : "xs" })}
                        data-calculated-toggle=""
                        aria-expanded={open}
                        onClick={() => setOpen((was) => !was)}
                    >
                        {open ? m.actionFormCancel() : blank ? m.calculatedCalculate() : m.calculatedRecalculate()}
                    </chakra.button>
                )}
            </Box>
            {open && writable && (
                <CalculatedForm
                    styles={styles}
                    kind={kind}
                    title={title}
                    currentCell={currentCell}
                    unit={unit}
                    registers={registers}
                    wireCtx={wireCtx}
                    place="inline"
                    writable={writable}
                    autoFocus={false}
                    onApply={handleApply}
                    onCancel={handleCancel}
                />
            )}
        </Box>
    );
});
