/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Every word the SnapGrid's editing canvas says itself (#990, #995) — ONE
 * typed message table: the end zone, the handles and the remove button, the
 * toolbar's own items and the selection bar, the names a screen reader hears
 * for a tile and for where a drag rests, what its live region says, why an
 * Apply a screen asked for cannot run, and the editing session's own words, so a host translates the canvas's history item
 * where it translates the canvas. What the AUTHOR wrote — a tile's label, its
 * meta, a design width's name — is data, and never passes through it.
 *
 * English is the default. A host overrides any subset for a subtree with
 * {@link SnapGridMessagesProvider}; numbers format in the locale react-aria's
 * `I18nProvider` above the app sets (the browser's otherwise).
 *
 * @packageDocumentation
 */

import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { useLocale } from "@react-aria/i18n";
import { editingMessages, type EditingMessages, type EditingWords } from "../../editing/messages.js";
import { formatters } from "../../format/index.js";

/**
 * The SnapGrid's message table.
 *
 * @remarks
 * Numbers and sizes arrive already formatted for the locale — a size in the
 * canvas's own words, `33%`, `320 px`, `content` or `fill` ({@link SnapGridMessages.sizeShare}
 * and its kin); `label` is a tile's or a group's name, as its author wrote it.
 */
export interface SnapGridMessages extends EditingMessages {
    /** The canvas's accessible name. */
    canvasLabel: () => string;
    /** The end zone at rest, over an empty page's room — what to do there (L11). */
    endZoneRest: () => string;
    /** The end zone while a card that can land is dragged — words only: the canvas draws Font Awesome's caret beside them (#1263). */
    endZoneDragging: () => string;
    /** The end zone while a drop there would land the page's first tile — words only, the caret beside them. */
    endZoneTarget: () => string;
    /** The selected tile's remove button. */
    remove: () => string;
    /** The selected tile's duplicate button (#1672). */
    duplicate: () => string;
    /** The selected tile's edit button, where a host edits what it shows (#1672). */
    edit: () => string;
    /** The selected tile's or group's badge: its name, its width and its height — `Revenue by month · 66% × 320 px` (#1672, BLD-3, #1962). */
    tileBadge: (p: { label: string; width: string; height: string }) => string;
    /** A share's size — `33%`; `p` is the percent, formatted. */
    sizeShare: (p: { p: string }) => string;
    /** A fixed size — `320 px`; `px` is formatted. */
    sizeFixed: (p: { px: string }) => string;
    /** A size that is its content's. */
    sizeContent: () => string;
    /** A size that is the room left. */
    sizeFill: () => string;
    /** A fixed width that gave way to a screen too narrow — `320 px (300 now)`; `size` is the fixed size's words, `now` the px it is laid out at, formatted. */
    sizeSqueezed: (p: { size: string; now: string }) => string;
    /** A tile duplicated. */
    announceDuplicated: (p: { label: string }) => string;
    /** A tile a host asked to be added (#1673). */
    announceAdded: (p: { label: string }) => string;
    /** The right-edge handle: the width. */
    spanHandle: () => string;
    /** The bottom-edge handle: the height. */
    heightHandle: () => string;
    /** The bottom-right corner, which drags both. */
    bothHandle: () => string;
    /** A tile's accessible name — `Revenue trend, 66% wide, 320 px high`. */
    tileName: (p: { label: string; width: string; height: string }) => string;
    /** Where a drag rests beside a tile or a group (L11) — `left of Revenue trend`, `below Revenue trend`. */
    besideTile: (p: { side: "left" | "right" | "above" | "below"; label: string }) => string;
    /** Where a drag rests at the page's edge (L11) — `at the page's left`, `at the page's foot`. */
    pageEdge: (p: { side: "left" | "right" | "above" | "below" }) => string;
    /** A tile selected. */
    announceSelected: (p: { label: string }) => string;
    /** A tile's size changed from the keyboard — `Revenue trend, 66% wide, 320 px high`. */
    announceSize: (p: { label: string; width: string; height: string }) => string;
    /** A tile removed. */
    announceRemoved: (p: { label: string }) => string;
    /** The selection cleared. */
    announceCleared: () => string;
    /** The toolbar's grid chip — `20 px grid · snap on`. */
    gridChip: () => string;
    /** When the source last confirmed a Save — `Saved · 14:32`; `time` is formatted for the locale. */
    saved: (p: { time: string }) => string;
    /** The design width readout — `1440 px`, then ` · one column` where the page is one column, or ` · fixed widths squeezed` where a fixed width gave way (L7, L8); `px` is formatted for the locale. */
    widthReadout: (p: { px: string; column?: boolean | undefined; squeezed?: boolean | undefined }) => string;
    /** The zoom control's accessible name. */
    zoomLabel: () => string;
    /** The zoom-out button. */
    zoomOut: () => string;
    /** The zoom-in button. */
    zoomIn: () => string;
    /** The design widths' accessible name. */
    widthsLabel: () => string;
    /** The View chip a row short of room folds the zoom and the widths into (#1229) — its accessible name. */
    viewLabel: () => string;
    /** The selection bar with nothing selected. */
    noSelection: () => string;
    /** Beside it, what to do. */
    noSelectionHint: () => string;
    /** Shown in the selection bar while the canvas is laid out as one column (e.g. Mobile design width), explaining why dragging and handles are unavailable. */
    stackedReadout: (p: { px?: string | undefined }) => string;
    /** An Apply a screen asked for that cannot run here, when nothing else says why (#998). */
    applyRefused: () => string;
    /** A phone's eyebrow over the tiles of a group — its name. */
    phoneRow: (p: { label: string }) => string;
    /** After it, while the group's shares leave room — `20% free`; `count` is `n` formatted. */
    phoneFree: (p: { n: number; count: string }) => string;
    /** A tile's sizes as a phone's caption reads them — `66% × 320 px`. */
    phoneSpan: (p: { width: string; height: string }) => string;
    /** A tile's caption while a conflict waits. */
    phoneConflict: () => string;
    /** The page's last control, and a card's way in. */
    phoneAdd: () => string;
    /** The tile bar's eyebrow — `Charts · Orders by week`, its group's name first when it sits in one. */
    phoneBarHead: (p: { group?: string | undefined; label: string }) => string;
    /** Closing the tile bar. */
    phoneBarClose: () => string;
    /** The tile bar's Move. */
    phoneMove: () => string;
    /** The tile bar's Remove. */
    phoneRemove: () => string;
    /** The width stepper's name. */
    phoneSpanLabel: () => string;
    /** The stepper's minus: a share 5 less, a fixed width a cell less. */
    phoneNarrower: () => string;
    /** The stepper's plus. */
    phoneWider: () => string;
    /** The height stepper's name. */
    phoneHeightLabel: () => string;
    /** The height stepper's minus: a share 5 less, a fixed height a cell less. */
    phoneShorter: () => string;
    /** The height stepper's plus. */
    phoneTaller: () => string;
    /** What the tile's sizes come to — `66% wide · 320 px high`. */
    phoneColumns: (p: { width: string; height: string }) => string;
    /** The slot of a page of no tiles. */
    phoneNewRow: () => string;
    /** A slot beside a tile, in its group — `Below Revenue trend`, `Right of Revenue trend`. */
    phoneInto: (p: { side: "left" | "right" | "above" | "below"; label: string }) => string;
    /** The place bar's head while moving. */
    phoneMoving: (p: { label: string }) => string;
    /** The place bar's head while adding. */
    phoneAdding: (p: { label: string }) => string;
    /** The place bar's Cancel. */
    phoneCancel: () => string;
    /** What the place bar says while moving. */
    phoneMoveLine: () => string;
    /** What the place bar says while adding. */
    phoneAddLine: () => string;
    /** The place bar's count — `7 slots`. */
    phoneSlots: (p: { n: number; count: string }) => string;
    /** A page of no tiles — its heading; `page` its name, when it has one. */
    phoneEmpty: (p: { page?: string | undefined }) => string;
    /** Under it: what to do first. */
    phoneEmptyFirst: () => string;
    /** Then. */
    phoneEmptyThen: () => string;
    /** The band once a Save lands — `Saved 2 changes`. */
    phoneSaved: (p: { n: number; count: string }) => string;
    /** A phone's inspector's Issues tab. */
    phoneIssues: () => string;
    /** It with nothing to choose. */
    phoneIssuesNone: () => string;
    /** A conflict's eyebrow — `Conflict · Revenue trend`. */
    phoneIssueHead: (p: { label: string }) => string;
    /** My side. */
    phoneMine: () => string;
    /** Theirs. */
    phoneTheirs: () => string;
    /** Takes theirs. */
    phoneKeepTheirs: () => string;
    /** Keeps mine. */
    phoneKeepMine: () => string;
}

/** The SnapGrid's English messages — the default table. */
export const snapGridMessages: SnapGridMessages = {
    ...editingMessages,
    // A node's group and sizes, as a builder's side panel names them; its other fields read as they are named.
    conflictField: ({ field }) => (field === "width" ? "Width" : field === "height" ? "Height" : field === "parent" ? "Group"
        : editingMessages.conflictField({ field })),
    canvasLabel: () => "Page layout",
    endZoneRest: () => "Drag from the library",
    endZoneDragging: () => "Drop here",
    endZoneTarget: () => "Drop component here",
    remove: () => "Remove from page",
    duplicate: () => "Duplicate",
    edit: () => "Edit",
    tileBadge: ({ label, width, height }) => `${label} · ${width} × ${height}`,
    sizeShare: ({ p }) => `${p}%`,
    sizeFixed: ({ px }) => `${px} px`,
    sizeContent: () => "content",
    sizeFill: () => "fill",
    sizeSqueezed: ({ size, now }) => `${size} (${now} now)`,
    announceDuplicated: ({ label }) => `Duplicated ${label}`,
    announceAdded: ({ label }) => `Added ${label}`,
    spanHandle: () => "Drag to change width",
    heightHandle: () => "Drag to change height",
    bothHandle: () => "Drag to change width and height",
    tileName: ({ label, width, height }) => `${label}, ${width} wide, ${height} high`,
    besideTile: ({ side, label }) => `${side === "left" ? "left of" : side === "right" ? "right of" : side} ${label}`,
    pageEdge: ({ side }) => `at the page's ${side === "above" ? "top" : side === "below" ? "foot" : side}`,
    announceSelected: ({ label }) => `Selected ${label}`,
    announceSize: ({ label, width, height }) => `${label}, ${width} wide, ${height} high`,
    announceRemoved: ({ label }) => `Removed ${label}`,
    announceCleared: () => "Selection cleared",
    gridChip: () => "20 px grid · snap on",
    saved: ({ time }) => `Saved · ${time}`,
    widthReadout: ({ px, column, squeezed }) => `${px} px${column === true ? " · one column" : squeezed === true ? " · fixed widths squeezed" : ""}`,
    zoomLabel: () => "Zoom",
    zoomOut: () => "Zoom out",
    zoomIn: () => "Zoom in",
    widthsLabel: () => "Design width",
    viewLabel: () => "View",
    noSelection: () => "No selection",
    noSelectionHint: () => "Click a component on the grid to arrange it",
    stackedReadout: ({ px }) => `${px === undefined ? "One column" : `${px} px · one column`} · switch width to drag or resize`,
    applyRefused: () => "The drafts could not be saved",
    phoneRow: ({ label }) => label,
    phoneFree: ({ count }) => `${count}% free`,
    phoneSpan: ({ width, height }) => `${width} × ${height}`,
    phoneConflict: () => "Conflict",
    phoneAdd: () => "Add a component",
    phoneBarHead: ({ group, label }) => (group === undefined ? label : `${group} · ${label}`),
    phoneBarClose: () => "Clear the selection",
    phoneMove: () => "Move",
    phoneRemove: () => "Remove",
    phoneSpanLabel: () => "Width",
    phoneNarrower: () => "Narrower",
    phoneWider: () => "Wider",
    phoneHeightLabel: () => "Height",
    phoneShorter: () => "Shorter",
    phoneTaller: () => "Taller",
    phoneColumns: ({ width, height }) => `${width} wide · ${height} high`,
    phoneNewRow: () => "New row",
    phoneInto: ({ side, label }) => `${side === "left" ? "Left of" : side === "right" ? "Right of" : side === "above" ? "Above" : "Below"} ${label}`,
    phoneMoving: ({ label }) => `Moving · ${label}`,
    phoneAdding: ({ label }) => `Adding · ${label}`,
    phoneCancel: () => "Cancel",
    phoneMoveLine: () => "Tap a dashed slot to move it there. Nothing moves until you do.",
    phoneAddLine: () => "Tap a dashed slot to add it there. Nothing is added until you do.",
    phoneSlots: ({ n, count }) => `${count} ${n === 1 ? "slot" : "slots"}`,
    phoneEmpty: ({ page }) => (page === undefined ? "No components" : `No components on ${page}`),
    phoneEmptyFirst: () => "Tap Add a component and pick one.",
    phoneEmptyThen: () => "Tap a dashed slot to place it.",
    phoneSaved: ({ n, count }) => `Saved ${count} ${n === 1 ? "change" : "changes"}`,
    phoneIssues: () => "Issues",
    phoneIssuesNone: () => "No issues. Your changes can be saved.",
    phoneIssueHead: ({ label }) => `Conflict · ${label}`,
    phoneMine: () => "Mine",
    phoneTheirs: () => "Theirs",
    phoneKeepTheirs: () => "Keep theirs",
    phoneKeepMine: () => "Keep mine",
};

const SnapGridMessagesContext = createContext<SnapGridMessages>(snapGridMessages);

/**
 * The message table in effect — {@link snapGridMessages} with every
 * {@link SnapGridMessagesProvider} above overriding it.
 *
 * @returns The table
 */
export function useSnapGridMessages(): SnapGridMessages {
    return useContext(SnapGridMessagesContext);
}

/** Props of {@link SnapGridMessagesProvider}. */
export interface SnapGridMessagesProviderProps {
    /** The messages to override — any subset; the rest come from the table above. */
    messages: Partial<SnapGridMessages>;
    /** The subtree the overrides apply to. */
    children?: ReactNode;
}

/**
 * Override the SnapGrid's words for a subtree — a translation, or a house style.
 * Providers nest: each overrides the table the one above it resolved.
 *
 * @remarks
 * The overrides are read by identity: define them once (module scope, or a
 * memo), as below.
 *
 * @param props - The overrides and the subtree
 * @returns The provider
 *
 * @example
 * ```tsx
 * const GERMAN: Partial<SnapGridMessages> = {
 *     remove: () => "Von der Seite entfernen",
 *     endZoneRest: () => "Aus der Bibliothek ziehen",
 * };
 *
 * <I18nProvider locale="de-DE">
 *     <SnapGridMessagesProvider messages={GERMAN}>
 *         <EastChakraComponent value={builder} />
 *     </SnapGridMessagesProvider>
 * </I18nProvider>
 * ```
 */
export function SnapGridMessagesProvider({ messages, children }: SnapGridMessagesProviderProps) {
    const parent = useSnapGridMessages();
    const value = useMemo(() => ({ ...parent, ...messages }), [parent, messages]);
    return createElement(SnapGridMessagesContext.Provider, { value }, children);
}

/** The SnapGrid's words: its message table, and its locale's formatters. */
export interface SnapGridWords extends EditingWords {
    /** The message table in effect. */
    m: SnapGridMessages;
}

/**
 * The canvas's words — its locale (react-aria's `useLocale`) and the message
 * table in effect, resolved once per change.
 *
 * @returns The words
 */
export function useSnapGridWords(): SnapGridWords {
    const { locale } = useLocale();
    const m = useSnapGridMessages();
    return useMemo(() => ({ ...formatters(locale), m }), [locale, m]);
}
