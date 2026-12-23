/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { cloneElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Popover as ChakraPopover, Portal, Box, chakra, usePopoverContext } from "@chakra-ui/react";
import { useSliceDensity } from "../density";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { POPOVER_GUTTER } from "../../overlays/popover/gutter.js";
import { frameBounds, ownHeight, roomAround, sideThatFits, sideToHold, type PopoverSide } from "../../overlays/popover/frame-bounds.js";
import { FOCUSABLE } from "../../primitives/focusable.js";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faChevronDown, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FrameOverlaySlot } from "../../layout/builder-frame/overlay-slot.js";
import { FrameBottomPanel } from "../../layout/builder-frame/bottom-panel.js";
import { escapeTakenWithin, layerOpen, layerOpenOver, useTopViewEscape } from "../../layout/builder-frame/view-escape.js";
import { composingKey } from "../../editing/shortcuts.js";

/** What a {@link SliceEditPopover} hangs from: its trigger, or an anchor. */
export type SliceEditPopoverAnchor =
    | {
        /**
         * The compact trigger the popover anchors to: ONE button — a chip, a
         * pill, an icon — that the popover's trigger props land on (#1231), so the
         * keyboard reaches it and Enter or Space opens it. It holds no other
         * control: a clause chip's ×, which is the pointer's alone, is a span.
         */
        trigger: ReactElement;
        anchor?: undefined;
    }
    | {
        trigger?: undefined;
        /**
         * What it hangs from when something other than a trigger opens it — the
         * chip whose menu item opened it (#1229): wrapped in an element of its
         * own, the popover's anchor, and given none of a trigger's props, so a
         * menu's trigger in it stays the menu's. Its host opens it and holds the
         * toolbar item it sits in while it is open; as it closes, the focus goes
         * back to the first control in it.
         */
        anchor: ReactNode;
    };

/** What the sectioned editor's disclosure sets on its trigger (#1253). */
interface DisclosureTriggerProps {
    onClick?: ((e: MouseEvent<HTMLElement>) => void) | undefined;
    "aria-expanded"?: boolean;
    "aria-controls"?: string;
}

/** Props of {@link SliceEditPopover}: what it hangs from, and the rest. */
export type SliceEditPopoverProps = SliceEditPopoverAnchor & {
    /** Controlled open state (seeded from the affordance's `editOpen` IR flag). */
    open: boolean;
    /** Fired on Esc / click-outside / trigger toggle. Apply / Cancel call this with `false`. */
    onOpenChange: (open: boolean) => void;
    /** Mono head label naming the edit target. */
    label: ReactNode;
    /**
     * What a screen reader calls it, where its host gives it a name: its head's label is drawn, never read as its
     * name, so a popover found by its name — a cell's editor, named for its column — is given one here. A phone's
     * view and the bottom panel are called this over their label's own words.
     */
    ariaLabel?: string | undefined;
    /** `sm` (320px) for chip / range editors, `lg` (380px) for predicate editors, `xl` (460px) for a filter's rows of conditions. */
    size?: "sm" | "lg" | "xl";
    /**
     * Drop the body's own padding and gap, for a body that is a LIST.
     *
     * @remarks
     * The default body is shaped for form content — clause rows and fields —
     * so it insets 14px and gaps its children 12px. A list wants the opposite:
     * rows that run edge to edge, with their own rhythm and hairlines spanning
     * the full width. Without this the list is padded twice and its rules stop
     * short of the border.
     */
    flush?: boolean;
    /** Left foot slot — the contextual link (`Save as cohort →`, `Remove cohort`, …). */
    footLeft?: ReactNode;
    /** Right foot cluster — the action grammar (`Cancel · Apply`, `Done`, …). */
    footActions?: ReactNode;
    /**
     * Whether its head draws its close ×. `false` for an editor whose foot holds what closes it — a filter's or an
     * alert's Cancel — so no × stands in its head over the ×s of its rows; Esc and a press outside it close it as
     * before, and its head is as tall as with one. Drawn unless given. A phone's view keeps its ← back, and the bottom
     * panel its ⌄.
     */
    headClose?: boolean | undefined;
    /** The element the focus goes to as it opens — the first focusable in it (its head's ×) when omitted, or when
     *  this finds none; with no × in its head ({@link editorFocus}), its body's first control, else its foot's first
     *  action. */
    initialFocusEl?: (() => HTMLElement | null) | undefined;
    /**
     * Whether it stays open as the focus leaves it — for one whose action
     * moves the focus to what it is about, as a conflict's Go to does — while
     * a press outside it, Escape and its × still close it. It closes as the
     * focus leaves it by default.
     */
    keepOnFocusOut?: boolean | undefined;
    /**
     * A rect it hangs from in place of its trigger or anchor, read at every
     * placement — `null` for theirs — and with no arrow: the conflicts popover
     * hangs by its frame's other side where it would cover the item a Go to
     * showed. Another function places it again; none, it hangs from its
     * trigger.
     */
    hangFrom?: (() => DOMRectInit | null) | undefined;
    /**
     * Initial placement relative to the trigger, anchor, or `hangFrom` rect (defaults to `"bottom"`).
     * When `hangFrom` is omitted, `HoldSide` owns the vertical side (`top*` vs `bottom*`) based on frame room.
     */
    placement?: "bottom" | "bottom-start" | "bottom-end" | "top" | "top-start" | "top-end" | undefined;
    /** Main/cross-axis offset in px applied before Floating UI's `shift()` clamps inside the boundary (`mainAxis` defaults to `POPOVER_GUTTER`). */
    offset?: { readonly mainAxis?: number | undefined; readonly crossAxis?: number | undefined } | undefined;
    /**
     * The popover's box as it floats open: what its host reads where it lies —
     * the conflicts popover's, which a Go to tells the collection, so the item
     * it shows lands beside the popover rather than under it. A phone's view
     * and the sectioned editor's disclosure float over nothing: they give it
     * no box.
     */
    contentRef?: Ref<HTMLDivElement> | undefined;
    /** It appears and goes at once, with no fade or scale. */
    still?: boolean | undefined;
    /**
     * What it shows, for one that shows one thing and then another while it is open — its list, then the editor of one
     * of its rows (`+N more`'s, a visual's alerts'). As it changes, the side the popover holds is weighed again by its
     * height now: kept while what it shows fits there, else chosen as when it opened — an editor too tall for the room
     * under what it hangs from opens over it, where it fits. One that shows one thing gives none.
     */
    view?: string | undefined;
    /** Keep open on outside pointer interaction when the host manages its own outside-click dismissal (e.g., `VariantEditor`). Defaults to `true`. */
    closeOnInteractOutside?: boolean | undefined;
    /** The editor body. */
    children: ReactNode;
};

/**
 * Where the focus goes in an editor whose head holds no close × (`headClose: false`): its body's first control — else
 * its foot's first action, as Cancel is. Never the link at its foot's start, which may take what it edits away
 * (Remove filter), and which the first control of the whole popover would be once its body holds none.
 *
 * @param editor - The editor's element: the popover's content, a phone's view, or the bottom panel
 * @returns The control, or `null` where it holds none the focus can go to
 */
export function editorFocus(editor: Element | null | undefined): HTMLElement | null {
    if (editor === null || editor === undefined) return null;
    return editor.querySelector("[data-slice-edit-body]")?.querySelector<HTMLElement>(FOCUSABLE)
        ?? editor.querySelector("[data-slice-edit-actions]")?.querySelector<HTMLElement>(FOCUSABLE)
        ?? null;
}

/** Places an open popover again as what it hangs from changes: Zag places it again only as its anchor or the page moves. */
function Rehang({ from }: { from: unknown }) {
    const popover = usePopoverContext();
    const last = useRef(from);
    useLayoutEffect(() => {
        if (Object.is(last.current, from)) return;
        last.current = from;
        if (popover.open) popover.reposition();
    });
    return null;
}

/**
 * Chooses the side an open popover opens on once its content is there, and lets it go as it shuts (#1701). Its content
 * is there by the frame after it opens — the draws its opening asks for, a field's list opened as it mounts, done by
 * then — where Zag places it too: chosen, it is placed again at once, on the side it holds.
 *
 * As what it shows changes while it is open (`view`: its list for the editor of one of its rows), the side it holds is
 * weighed again the frame after, what it shows now there: moved, it is placed again.
 */
function HoldSide({ choose, weigh, release, view }: { choose: () => boolean; weigh: () => boolean; release: () => void; view: string | undefined }) {
    const popover = usePopoverContext();
    const { open } = popover;
    const place = useRef(popover.reposition);
    place.current = popover.reposition;
    useLayoutEffect(() => {
        if (!open) {
            release();
            return undefined;
        }
        const frame = requestAnimationFrame(() => {
            if (choose()) place.current();
        });
        return () => cancelAnimationFrame(frame);
    }, [open, choose, release]);
    const shown = useRef(view);
    useLayoutEffect(() => {
        if (shown.current === view) return undefined;
        shown.current = view;
        if (!open) return undefined;
        const frame = requestAnimationFrame(() => {
            if (weigh()) place.current();
        });
        return () => cancelAnimationFrame(frame);
    }, [open, view, weigh]);
    return null;
}

/**
 * The single overlay shape every compact `Slice.*` affordance opens to edit.
 * Anchored to its trigger, fixed width, body scrolls internally (`maxH 50vh`);
 * head + foot stay pinned. Floats over content — opening it never resizes the
 * parent. Styled entirely by the `sliceEdit` slot recipe; only the foot's
 * action grammar varies per edit case. See `design/slice.html#slice-edit`.
 *
 * The trigger is the affordance's own button, the popover's trigger props
 * merged onto it (#1231): a tab stop that Enter or Space opens, its
 * `aria-expanded` the popover's. A popover something else opens — a toolbar
 * chip's menu item (#1229) — hangs from an `anchor` instead. Inside the
 * sectioned editor the same button opens an inline disclosure, its
 * `aria-expanded` the disclosure's (#1253).
 *
 * Inside a builder's frame — a rail's chip, its Filters — the popover keeps to
 * the frame's sides while it fits between them (#1393): it slides along its
 * trigger's edge rather than hang past the frame's side, as it slides inside
 * the page anywhere else, and in a frame narrower than it — a phone's — inside
 * the page. Down the page it opens under its trigger, or over it where its own
 * height does not fit under it and there is more room over it: the side is
 * chosen once its content is there and held while it is open, so an edit that
 * grows or shrinks it moves it to neither side (#1701, {@link frameBounds}).
 * One that shows one thing and then another says which (`view`): as its list
 * gives way to the editor of one of its rows, the side it holds is weighed
 * again — kept while the editor fits there, else chosen as when it opened, so
 * an editor is never left the room its list took.
 *
 * Esc closes it from the moment it opens. Its own dismissal begins to listen a
 * frame after it opens, so an Esc pressed in that frame — a press that follows
 * the one that opened it at once — was heard by nothing, and the popover
 * stayed. It is heard here first and taken, and a layer open over it, a field's
 * list or a popover of its own, keeps its own — as does a control in its body
 * that takes Esc itself and says so (`data-escape-layer`: a Chooser laid in
 * it, #1673, which closes; a tags box holding words, which puts them back,
 * east-workspace#1779), while the popover stays. A phone's view does the same.
 *
 * In a phone's frame (560px or narrower), a popover its toolbar opens is a
 * view over the whole builder instead, in the frame's overlay slot, as the
 * rail's Filters view is (ruled 3 Nov 2026): ← back and its label at its
 * head, the same body, its foot's actions at its end ({@link FramePhoneView}).
 * One that main or an open pane opens, in a frame that takes it (`phonePanel`:
 * the cards of actions of the Calendar, the Roster and the Allocation), is the
 * bottom panel over the pane strip, as the Sheet's action bar is, what is above
 * giving way to it ({@link FramePanelView}).
 */
export function SliceEditPopover({
    open, onOpenChange, trigger, anchor, label, ariaLabel, size = "sm", flush, footLeft, footActions, headClose = true, initialFocusEl, keepOnFocusOut = false, closeOnInteractOutside = true, hangFrom, placement, offset, contentRef: hostContent, still = false, view, children,
}: SliceEditPopoverProps) {
    // Its styles made once for the theme and its variants (#1398, CL9): its trigger draws again with what it shows — a
    // timeline's date navigator's with each day its view crosses — and its recipe would work every slot out again.
    const styles = useSlotStyles("sliceEdit", { size, ...(flush === true && { flush: true }) });
    const density = useSliceDensity();
    // A phone's frame's overlay slot, where its toolbar's popovers open as views over the builder.
    const overlay = useContext(FrameOverlaySlot);
    // A phone's frame's bottom panel, where main's and a pane's popovers open.
    const panel = useContext(FrameBottomPanel);
    const anchored = trigger === undefined;
    const anchorRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const hangRef = useRef(hangFrom);
    hangRef.current = hangFrom;
    // The side it opens on (#1701): chosen once its content is there ({@link HoldSide}) — by its own height and the room
    // under and over what it hangs from — and held while it is open, so an edit that grows or shrinks it moves it to
    // neither side; let go as it shuts. One that hangs from a rect of its host's keeps to the page's. Whether it chose.
    const sideRef = useRef<PopoverSide | undefined>(undefined);
    const choose = useCallback((): boolean => {
        const content = contentRef.current;
        const origin = anchored ? anchorRef.current : triggerRef.current;
        if (sideRef.current !== undefined || hangRef.current !== undefined || content === null || origin === null || content.offsetHeight === 0) return false;
        sideRef.current = sideThatFits(ownHeight(content), roomAround(origin, POPOVER_GUTTER));
        return true;
    }, [anchored]);
    const release = useCallback(() => { sideRef.current = undefined; }, []);
    // What it shows changed (`view`): the side it holds weighed again by its own height now. Whether it moved.
    const weigh = useCallback((): boolean => {
        const content = contentRef.current;
        const origin = anchored ? anchorRef.current : triggerRef.current;
        const held = sideRef.current;
        if (held === undefined || hangRef.current !== undefined || content === null || origin === null || content.offsetHeight === 0) return false;
        sideRef.current = sideToHold(held, ownHeight(content), roomAround(origin, POPOVER_GUTTER));
        return sideRef.current !== held;
    }, [anchored]);
    // Where the focus goes as it opens: its host's choice; else its body's first control or foot's first action (falling back to Close if none).
    const ownFocus = useCallback(() => editorFocus(contentRef.current), []);
    const firstFocus = initialFocusEl ?? ownFocus;
    // The box its bounds read, and its host's ref given it too.
    const setContent = useCallback((el: HTMLDivElement | null) => {
        contentRef.current = el;
        if (typeof hostContent === "function") hostContent(el);
        else if (hostContent !== null && hostContent !== undefined) hostContent.current = el;
    }, [hostContent]);
    // Below its trigger — or above it, on the side it holds — kept across the page to the builder's frame it opens in —
    // its trigger's or its anchor's — while it fits there, read at every placement; below the rect it hangs from in their
    // place, where it is given one. Its bounds are made as it is placed: Zag copies the positioning it is given as the
    // popover draws, which would keep what the bounds read then — the page's, the first time it opens, its content not
    // there yet.
    const offsetMain = offset?.mainAxis;
    const offsetCross = offset?.crossAxis;
    const hasHang = hangFrom !== undefined;
    const positioning = useMemo(() => ({
        placement: placement ?? ("bottom" as const),
        ...(offsetMain !== undefined || offsetCross !== undefined
            ? { offset: { mainAxis: offsetMain ?? POPOVER_GUTTER, ...(offsetCross !== undefined && { crossAxis: offsetCross }) } }
            : { gutter: POPOVER_GUTTER }),
        ...(hasHang ? { fitViewport: true, flip: true, slide: true, overflowPadding: 8 } : {}),
        boundary: () => frameBounds(() => (anchored ? anchorRef.current : triggerRef.current), () => contentRef.current, () => sideRef.current),
        getAnchorRect: () => hangRef.current?.() ?? null,
    }), [anchored, placement, offsetMain, offsetCross, hasHang]);
    const regionId = useId();
    // As a popover closes, return focus to its trigger (or its anchor's first control)
    // when focus stayed inside the popover or dropped to the document body — never
    // stealing focus when the user clicked another focusable control outside.
    const wasOpen = useRef(open);
    useEffect(() => {
        const opened = wasOpen.current;
        wasOpen.current = open;
        if (open || !opened) return undefined;
        const frame = requestAnimationFrame(() => {
            const active = document.activeElement;
            if (active !== null && active !== document.body && contentRef.current?.contains(active) !== true) return;
            const target = anchored
                ? anchorRef.current?.querySelector<HTMLElement>(FOCUSABLE)
                : triggerRef.current;
            if (target?.isConnected === true) target.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [open, anchored]);
    // Esc, heard from the commit that opens it: ahead of its own dismissal, which leaves a key already taken.
    const floats = density !== "editor" && overlay === null && panel === null;
    const close = useRef(onOpenChange);
    close.current = onOpenChange;
    useLayoutEffect(() => {
        if (!open || !floats) return undefined;
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            if (event.key !== "Escape" || composingKey(event) || event.defaultPrevented) return;
            if (layerOpenOver(contentRef.current, anchored ? anchorRef.current : triggerRef.current)) return;
            if (escapeTakenWithin(event, contentRef.current)) return;
            event.preventDefault();
            close.current(false);
        };
        document.addEventListener("keydown", onKeyDown, true);
        return () => document.removeEventListener("keydown", onKeyDown, true);
    }, [open, floats, anchored]);
    if (density === "editor") {
        // Inside the sectioned editor the popover is forbidden — the editor
        // is the terminal surface. The same trigger toggles an inline
        // disclosure in flow instead (the editor body scrolls as it grows):
        // the trigger is the button itself, its own click kept, so Enter and
        // Space open it and it says it expands (#1253).
        const own = trigger as ReactElement<DisclosureTriggerProps> | undefined;
        const toggle = own === undefined ? anchor : cloneElement(own, {
            "aria-expanded": open,
            ...(open && { "aria-controls": regionId }),
            onClick: (e: MouseEvent<HTMLElement>) => {
                own.props.onClick?.(e);
                onOpenChange(!open);
            },
        });
        // The trigger keeps its own width; the disclosure under it spans the
        // column. On a touch screen its row is 44px tall, the trigger in its
        // middle: the triggers the editor stacks one to a row each keep a whole
        // 44px target, which their halos fill (#1253).
        return (
            <Box css={styles.disclosure}>
                {toggle}
                {open && (
                    <Box id={regionId} css={styles.disclosureRegion}>
                        <Box as="span" css={styles.disclosureLabel}>{label}</Box>
                        <Box css={[styles.body, styles.disclosureBody]}>{children}</Box>
                        {(footLeft !== undefined || footActions !== undefined) && (
                            <Box css={[styles.foot, styles.disclosureFoot]}>
                                {footLeft}
                                <Box css={styles.footActions}>{footActions}</Box>
                            </Box>
                        )}
                    </Box>
                )}
            </Box>
        );
    }
    if (overlay !== null) {
        return (
            <FramePhoneView slot={overlay} open={open} onOpenChange={onOpenChange} toggle={trigger === undefined ? anchor : trigger} anchored={anchored}
                label={label} ariaLabel={ariaLabel} footLeft={footLeft} footActions={footActions} initialFocusEl={initialFocusEl}>
                {children}
            </FramePhoneView>
        );
    }
    if (panel !== null) {
        return (
            <FramePanelView slot={panel} open={open} onOpenChange={onOpenChange} toggle={trigger === undefined ? anchor : trigger} anchored={anchored}
                label={label} ariaLabel={ariaLabel} flush={flush === true} footLeft={footLeft} footActions={footActions} initialFocusEl={initialFocusEl}>
                {children}
            </FramePanelView>
        );
    }
    return (
        <ChakraPopover.Root
            open={open}
            onOpenChange={(d) => onOpenChange(d.open)}
            positioning={positioning}
            closeOnInteractOutside={closeOnInteractOutside}
            lazyMount
            {...(firstFocus !== undefined && { initialFocusEl: firstFocus })}
            onInteractOutside={(e) => {
                // Portalled select / combobox / date-picker listboxes render at body level;
                // interacting with them must not dismiss the editor.
                const target = e.detail.originalEvent?.target as Element | null | undefined;
                if (target?.closest?.('[data-scope="select"], [data-scope="combobox"], [data-scope="date-picker"]')) e.preventDefault();
            }}
            {...(keepOnFocusOut && { onFocusOutside: (e: { preventDefault: () => void }) => { e.preventDefault(); } })}
            // Its own dismissal leaves an Esc a control in its body takes itself to that control.
            onEscapeKeyDown={(e) => { if (escapeTakenWithin(e, contentRef.current)) e.preventDefault(); }}
        >
            {anchored
                ? <ChakraPopover.Anchor ref={anchorRef} css={styles.anchor}>{anchor}</ChakraPopover.Anchor>
                : <ChakraPopover.Trigger ref={triggerRef} asChild>{trigger}</ChakraPopover.Trigger>}
            <Rehang from={hangFrom} />
            <HoldSide choose={choose} weigh={weigh} release={release} view={view} />
            <Portal>
                <ChakraPopover.Positioner>
                    <ChakraPopover.Content ref={setContent} css={styles.content} data-still={still ? "" : undefined} {...(ariaLabel !== undefined && { "aria-label": ariaLabel })}>
                        {hangFrom === undefined && (
                            <ChakraPopover.Arrow>
                                <ChakraPopover.ArrowTip />
                            </ChakraPopover.Arrow>
                        )}
                        <Box css={styles.head} data-slice-edit-head="">
                            <Box as="span" css={styles.headLabel} data-slice-edit-label="">{label}</Box>
                            {headClose && (
                                <ChakraPopover.CloseTrigger asChild>
                                    <chakra.button type="button" css={styles.headClose} aria-label="Close">
                                        <FontAwesomeIcon icon={faXmark} />
                                    </chakra.button>
                                </ChakraPopover.CloseTrigger>
                            )}
                        </Box>
                        <Box css={styles.body} data-slice-edit-body="">{children}</Box>
                        {(footLeft !== undefined || footActions !== undefined) && (
                            <Box css={styles.foot}>
                                {footLeft}
                                <Box css={styles.footActions} data-slice-edit-actions="">{footActions}</Box>
                            </Box>
                        )}
                    </ChakraPopover.Content>
                </ChakraPopover.Positioner>
            </Portal>
        </ChakraPopover.Root>
    );
}

/** Props of {@link FramePhoneView}. */
interface FramePhoneViewProps {
    /** The frame's overlay slot it is drawn in. */
    slot: HTMLElement;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The trigger, which toggles it — or the anchor, which its host opens it from. */
    toggle: ReactNode;
    anchored: boolean;
    label: ReactNode;
    /** The name its host gives it: what it is called, over its label's own words. */
    ariaLabel: string | undefined;
    footLeft: ReactNode;
    footActions: ReactNode;
    initialFocusEl: (() => HTMLElement | null) | undefined;
    children: ReactNode;
}

/** What a phone's view or the bottom panel is called: its host's name for it, else its label's words where they are plain text. */
const viewName = (ariaLabel: string | undefined, label: ReactNode): string | undefined =>
    ariaLabel ?? (typeof label === "string" ? label : undefined);

/**
 * What a phone view's trigger keeps: the trigger, toggling it and saying so, or
 * the anchor as it is, held in an element of no box; and the focus, moved into
 * the view as it opens and back to the trigger, or the anchor's first control,
 * as it closes.
 *
 * @param view - What it moves the focus into, and the trigger's and its props
 * @returns The hold's ref, and the trigger to draw in it
 */
function useViewTrigger({ open, onOpenChange, toggle, anchored, initialFocusEl, viewRef }: Pick<FramePhoneViewProps, "open" | "onOpenChange" | "toggle" | "anchored" | "initialFocusEl"> & { viewRef: RefObject<HTMLDivElement | null> }) {
    const holdRef = useRef<HTMLSpanElement | null>(null);
    const wasOpen = useRef(open);
    useEffect(() => {
        const opened = wasOpen.current;
        wasOpen.current = open;
        if (open === opened) return undefined;
        const frame = requestAnimationFrame(() => {
            if (open) (initialFocusEl?.() ?? viewRef.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus({ preventScroll: true });
            else {
                const active = document.activeElement;
                if (active !== null && active !== document.body && active.isConnected) return;
                holdRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [open, initialFocusEl, viewRef]);
    const own = anchored ? undefined : toggle as ReactElement<DisclosureTriggerProps>;
    const trigger = own === undefined ? toggle : cloneElement(own, {
        "aria-expanded": open,
        onClick: (e: MouseEvent<HTMLElement>) => {
            own.props.onClick?.(e);
            onOpenChange(!open);
        },
    });
    return { holdRef, trigger };
}

/**
 * A toolbar's popover in a phone's frame (ruled 3 Nov 2026): a view over the
 * whole builder in the frame's overlay slot — ← back and its label at its
 * head, its body, its foot's actions at its end. Its trigger toggles it, as
 * the popover's does; ←, Esc and the foot's actions close it — but an Esc a
 * control in it takes itself and says so, which is the control's; the focus
 * moves in as it opens and back to its trigger, or its anchor's first control,
 * as it closes.
 */
function FramePhoneView({ slot, open, onOpenChange, toggle, anchored, label, ariaLabel, footLeft, footActions, initialFocusEl, children }: FramePhoneViewProps) {
    const styles = useSlotStyles("frameView");
    const viewRef = useRef<HTMLDivElement | null>(null);
    // Esc from anywhere closes it — but for one a control in it takes itself and says so: a tags box putting back what
    // is typed (east-workspace#1779).
    useTopViewEscape(open, () => onOpenChange(false), () => viewRef.current);
    const { holdRef, trigger } = useViewTrigger({ open, onOpenChange, toggle, anchored, initialFocusEl, viewRef });
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
    };
    return (
        <>
            <chakra.span ref={holdRef} css={styles.hold}>{trigger}</chakra.span>
            {open && createPortal(
                <Box ref={viewRef} css={styles.root} role="dialog" aria-label={viewName(ariaLabel, label)} data-frame-view="" onKeyDown={onKeyDown}>
                    <Box css={styles.head}>
                        <chakra.button type="button" css={styles.back} aria-label="Back" data-frame-view-back="" onClick={() => onOpenChange(false)}>
                            <FontAwesomeIcon icon={faArrowLeft} aria-hidden />
                        </chakra.button>
                        <Box as="span" css={styles.title}>{label}</Box>
                    </Box>
                    <Box css={styles.body} data-slice-edit-body="">{children}</Box>
                    {(footLeft !== undefined || footActions !== undefined) && (
                        <Box css={styles.foot}>
                            {footLeft}
                            <Box css={styles.footActions} data-slice-edit-actions="">{footActions}</Box>
                        </Box>
                    )}
                </Box>,
                slot,
            )}
        </>
    );
}

/**
 * A popover main or an open pane opens in a phone's frame that takes the bottom
 * panel (FR9): in the flow above the pane strip, as the Sheet's action bar
 * stands — its label and ⌄ close at its head, its body, its foot's actions —
 * the trigger scrolled back into what gives way to it. ⌄, Esc, the foot's
 * actions and a press anywhere else close it; a scroll of main does not, nor a
 * press in a list one of its fields portals. Esc is heard ahead of the view it
 * lies in, which closes after it.
 */
function FramePanelView({ slot, open, onOpenChange, toggle, anchored, label, ariaLabel, flush, footLeft, footActions, initialFocusEl, children }: FramePhoneViewProps & { flush: boolean }) {
    const styles = useSlotStyles("frameView");
    const viewRef = useRef<HTMLDivElement | null>(null);
    const { holdRef, trigger } = useViewTrigger({ open, onOpenChange, toggle, anchored, initialFocusEl, viewRef });
    const close = useRef(onOpenChange);
    close.current = onOpenChange;
    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            if (event.key !== "Escape" || layerOpen() || escapeTakenWithin(event, viewRef.current)) return;
            event.preventDefault();
            event.stopPropagation();
            close.current(false);
        };
        const onClick = (event: globalThis.MouseEvent) => {
            const path = event.composedPath();
            const within = (el: Element | null) => el !== null && path.includes(el);
            if (within(viewRef.current) || within(holdRef.current)) return;
            if (event.target instanceof Element && event.target.closest('[data-part="positioner"]') !== null) return;
            close.current(false);
        };
        document.addEventListener("keydown", onKeyDown, true);
        // After the press that opened it, which is still on its way to the document.
        const later = setTimeout(() => document.addEventListener("click", onClick));
        // What gave way to it may have taken its trigger out of sight.
        const frame = requestAnimationFrame(() => holdRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.scrollIntoView({ block: "nearest" }));
        return () => {
            clearTimeout(later);
            cancelAnimationFrame(frame);
            document.removeEventListener("keydown", onKeyDown, true);
            document.removeEventListener("click", onClick);
        };
    }, [open, holdRef]);
    return (
        <>
            <chakra.span ref={holdRef} css={styles.hold}>{trigger}</chakra.span>
            {open && createPortal(
                <Box ref={viewRef} css={styles.panel} role="dialog" aria-label={viewName(ariaLabel, label)} data-frame-panel="">
                    <Box css={styles.panelHead}>
                        <Box as="span" css={styles.panelTitle}>{label}</Box>
                        <chakra.button type="button" css={styles.panelClose} aria-label="Close" data-frame-panel-close="" onClick={() => onOpenChange(false)}>
                            <FontAwesomeIcon icon={faChevronDown} aria-hidden />
                        </chakra.button>
                    </Box>
                    <Box css={styles.panelBody} data-flush={flush ? "" : undefined} data-slice-edit-body="">{children}</Box>
                    {(footLeft !== undefined || footActions !== undefined) && (
                        <Box css={styles.panelFoot}>
                            {footLeft}
                            <Box css={styles.footActions} data-slice-edit-actions="">{footActions}</Box>
                        </Box>
                    )}
                </Box>,
                slot,
            )}
        </>
    );
}
