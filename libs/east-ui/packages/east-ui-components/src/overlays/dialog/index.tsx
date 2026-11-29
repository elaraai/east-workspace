/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { memo, useMemo, useCallback, useRef, type ReactNode } from "react";
import { Dialog as ChakraDialog, Portal, Box as ChakraBox, chakra, useRecipe, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { equivalentFor, type ValueTypeOf } from "@elaraai/east";
import { Dialog } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";
import { EastChakraComponent } from "../../component";

// Pre-define equality function at module level
const dialogEqual = equivalentFor(Dialog.Types.Dialog);

const DIALOG_SIZE_MAX: Record<string, string> = {
    xs: "320px",
    sm: "400px",
    md: "480px",
    lg: "640px",
    xl: "800px",
    cover: "calc(100vw - 32px)",
    full: "100vw",
};

/** East Dialog value type */
export type DialogValue = ValueTypeOf<typeof Dialog.Types.Dialog>;

/** East Dialog open input value type */
export type DialogOpenInputValue = ValueTypeOf<typeof Dialog.Types.OpenInput>;

export interface EastChakraDialogProps {
    value: DialogValue;
    storageKey: string;
}

// ============================================================================
// toChakraDialog - Pure function to convert East value to Chakra props
// ============================================================================

/**
 * Converts an East UI Dialog open input value to Chakra UI Dialog props.
 * Pure function - easy to test independently.
 *
 * @param value - The East DialogOpenInputValue
 * @returns Chakra Dialog props
 */
export function toChakraDialog(value: DialogOpenInputValue): Partial<ChakraDialog.RootProps> {
    const style = getSomeorUndefined(value.style);

    return {
        size: style ? getSomeorUndefined(style.size)?.type : undefined,
        placement: style ? getSomeorUndefined(style.placement)?.type : undefined,
        scrollBehavior: style ? getSomeorUndefined(style.scrollBehavior)?.type : undefined,
        motionPreset: style ? getSomeorUndefined(style.motionPreset)?.type : undefined,
        role: style ? getSomeorUndefined(style.role)?.type : undefined,
        open: style ? getSomeorUndefined(style.open) : undefined,
        defaultOpen: style ? getSomeorUndefined(style.defaultOpen) : undefined,
        closeOnInteractOutside: style ? getSomeorUndefined(style.closeOnInteractOutside) : undefined,
        closeOnEscape: style ? getSomeorUndefined(style.closeOnEscape) : undefined,
        lazyMount: style ? getSomeorUndefined(style.lazyMount) : undefined,
        unmountOnExit: style ? getSomeorUndefined(style.unmountOnExit) : undefined,
    };
}

// ============================================================================
// Shared Dialog Content Component
// ============================================================================

export interface DialogContentProps {
    /** Dialog open input value containing body, title, description, style */
    value: DialogOpenInputValue;
    /** Storage key prefix for persisting component state */
    storageKey: string;
    /** Optional trigger element (for trigger-based dialogs) */
    trigger?: ReactNode;
    /** Whether dialog is controlled open (for programmatic dialogs) */
    open?: boolean;
    /** Additional onClose handler (for programmatic dialogs) */
    onClose?: () => void;
    /** Fires once Ark UI's close transition is fully complete (programmatic dialogs use it to unmount only after body-lock cleanup runs) */
    onExitComplete?: () => void;
}

/**
 * Shared dialog content component used by both trigger-based and programmatic dialogs.
 */
export function DialogContent({ value, storageKey, trigger, open, onClose, onExitComplete: onExitCompleteCallback }: DialogContentProps) {
    const props = useMemo(() => toChakraDialog(value), [value]);
    // The theme recipe adds an `eyebrow` slot beyond Chakra's built-in
    // Dialog anatomy, so widen the inferred slot map.
    const dialogStyles = useSlotRecipe({ key: "dialog" })() as Record<string, SystemStyleObject>;

    const eyebrow = useMemo(() => getSomeorUndefined(value.eyebrow), [value.eyebrow]);
    const title = useMemo(() => getSomeorUndefined(value.title), [value.title]);
    const description = useMemo(() => getSomeorUndefined(value.description), [value.description]);

    // Extract callback functions from style
    const style = useMemo(() => getSomeorUndefined(value.style), [value.style]);
    const onOpenChangeFn = useMemo(() => style ? getSomeorUndefined(style.onOpenChange) : undefined, [style]);
    const onExitCompleteFn = useMemo(() => style ? getSomeorUndefined(style.onExitComplete) : undefined, [style]);
    const onEscapeKeyDownFn = useMemo(() => style ? getSomeorUndefined(style.onEscapeKeyDown) : undefined, [style]);
    const onInteractOutsideFn = useMemo(() => style ? getSomeorUndefined(style.onInteractOutside) : undefined, [style]);

    const handleOpenChange = useCallback((details: { open: boolean }) => {
        if (!details.open && onClose) {
            onClose();
        }
        if (onOpenChangeFn) {
            queueMicrotask(() => onOpenChangeFn(details.open));
        }
    }, [onOpenChangeFn, onClose]);

    const handleExitComplete = useCallback(() => {
        if (onExitCompleteFn) {
            queueMicrotask(() => onExitCompleteFn());
        }
        if (onExitCompleteCallback) {
            onExitCompleteCallback();
        }
    }, [onExitCompleteFn, onExitCompleteCallback]);

    const handleEscapeKeyDown = useCallback(() => {
        if (onEscapeKeyDownFn) {
            queueMicrotask(() => onEscapeKeyDownFn());
        }
    }, [onEscapeKeyDownFn]);

    const handleInteractOutside = useCallback(() => {
        if (onInteractOutsideFn) {
            queueMicrotask(() => onInteractOutsideFn());
        }
    }, [onInteractOutsideFn]);

    return (
        <ChakraDialog.Root
            // A dialog the overlay manager opened is the manager's to open
            // and close; otherwise the author's `open` controls it.
            open={open ?? props.open}
            defaultOpen={props.defaultOpen}
            closeOnInteractOutside={props.closeOnInteractOutside}
            closeOnEscape={props.closeOnEscape}
            lazyMount={props.lazyMount}
            unmountOnExit={props.unmountOnExit}
            size={props.size}
            placement={props.placement}
            scrollBehavior={props.scrollBehavior}
            motionPreset={props.motionPreset}
            role={props.role}
            onOpenChange={onOpenChangeFn || onClose ? handleOpenChange : undefined}
            onExitComplete={onExitCompleteFn || onExitCompleteCallback ? handleExitComplete : undefined}
            onEscapeKeyDown={onEscapeKeyDownFn ? handleEscapeKeyDown : undefined}
            onInteractOutside={onInteractOutsideFn ? handleInteractOutside : undefined}
        >
            {trigger && (
                <ChakraDialog.Trigger asChild>
                    <span>{trigger}</span>
                </ChakraDialog.Trigger>
            )}
            <Portal>
                <ChakraDialog.Backdrop />
                <ChakraDialog.Positioner>
                    <ChakraDialog.Content maxW={DIALOG_SIZE_MAX[(props.size as string) ?? "md"] ?? "480px"}>
                        {eyebrow && (
                            <ChakraBox css={dialogStyles.eyebrow}>
                                {eyebrow}
                            </ChakraBox>
                        )}
                        {title && <ChakraDialog.Title>{title}</ChakraDialog.Title>}
                        {description && (
                            <ChakraDialog.Description>{description}</ChakraDialog.Description>
                        )}
                        <ChakraDialog.Body>
                            {value.body.map((child, index) => (
                                <EastChakraComponent key={index} value={child} storageKey={`${storageKey}.${index}`} />
                            ))}
                        </ChakraDialog.Body>
                    </ChakraDialog.Content>
                </ChakraDialog.Positioner>
            </Portal>
        </ChakraDialog.Root>
    );
}

// ============================================================================
// East Chakra Dialog Component (trigger-based)
// ============================================================================

/**
 * Renders an East UI Dialog value using Chakra UI Dialog component.
 */
export const EastChakraDialog = memo(function EastChakraDialog({ value, storageKey }: EastChakraDialogProps) {
    // Convert DialogValue to DialogOpenInputValue format (without trigger)
    const openInputValue = useMemo((): DialogOpenInputValue => ({
        body: value.body,
        eyebrow: value.eyebrow,
        title: value.title,
        description: value.description,
        style: value.style,
    }), [value.body, value.eyebrow, value.title, value.description, value.style]);

    return (
        <DialogContent
            value={openInputValue}
            storageKey={storageKey}
            trigger={<EastChakraComponent value={value.trigger} storageKey={`${storageKey}.trigger`} />}
        />
    );
}, (prev, next) => dialogEqual(prev.value, next.value) && prev.storageKey === next.storageKey);

// ============================================================================
// ConfirmDialog - Confirmation modal for destructive / irreversible acts (#1815)
// ============================================================================

/** Props for {@link ConfirmDialog}. */
export interface ConfirmDialogProps {
    open: boolean;
    eyebrow?: string | undefined;
    title: string;
    description: string;
    cancel: string;
    confirm: string;
    size?: "xs" | "sm" | "md" | undefined;
    confirmVariant?: "danger" | "solid" | undefined;
    returnFocus?: (() => HTMLElement | null) | undefined;
    onCancel: () => void;
    onConfirm: () => void;
}

/**
 * Confirmation alertdialog for destructive or irreversible acts — the one
 * sanctioned modal in the design system. Initial focus lands on Cancel so a
 * stray Enter or Space never destroys work.
 */
export function ConfirmDialog({
    open, eyebrow, title, description, cancel, confirm, size = "sm", confirmVariant = "danger", returnFocus, onCancel, onConfirm,
}: ConfirmDialogProps) {
    const cancelRef = useRef<HTMLButtonElement | null>(null);
    const dialogStyles = useSlotRecipe({ key: "dialog" })() as Record<string, SystemStyleObject>;
    const buttonRecipe = useRecipe({ key: "button" });
    return (
        <ChakraDialog.Root
            open={open}
            role="alertdialog"
            size={size}
            lazyMount
            unmountOnExit
            closeOnEscape
            closeOnInteractOutside
            initialFocusEl={() => cancelRef.current}
            finalFocusEl={returnFocus}
            onOpenChange={(details) => { if (!details.open) onCancel(); }}
        >
            <Portal>
                <ChakraDialog.Backdrop />
                <ChakraDialog.Positioner>
                    <ChakraDialog.Content maxW={DIALOG_SIZE_MAX[size]} data-confirm-dialog="">
                        {eyebrow && <ChakraBox css={dialogStyles.eyebrow}>{eyebrow}</ChakraBox>}
                        <ChakraDialog.Title>{title}</ChakraDialog.Title>
                        <ChakraDialog.Description>{description}</ChakraDialog.Description>
                        <ChakraDialog.Footer>
                            <chakra.button ref={cancelRef} type="button" css={buttonRecipe({ variant: "outline", size: "md" })} data-confirm-cancel="" onClick={onCancel}>
                                {cancel}
                            </chakra.button>
                            <chakra.button type="button" css={buttonRecipe({ variant: confirmVariant, size: "md" })} data-confirm-accept="" onClick={onConfirm}>
                                {confirm}
                            </chakra.button>
                        </ChakraDialog.Footer>
                    </ChakraDialog.Content>
                </ChakraDialog.Positioner>
            </Portal>
        </ChakraDialog.Root>
    );
}
