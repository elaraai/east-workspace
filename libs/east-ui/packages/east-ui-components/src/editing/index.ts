/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The editing session (#879) — one transaction session for every editable
 * collection, over the `Editing` contract of `@elaraai/east-ui`: drafts, one
 * undoable transaction per gesture, and Apply as one checked, idempotent
 * batch. A collection projects its entries (`W`) and supplies its gestures;
 * the session, its React hook and its history bar are the same everywhere. A
 * builder whose entries live in several sources keeps a session per source
 * and one history over them (`EditHistory`, `useEditHistory`, #1194).
 *
 * @packageDocumentation
 */

export {
    EditSession,
    type EditPoint,
    type EditSessionBinding,
    type HeldRows,
    type LandedEntry,
    type EntryVersion,
    type EntryUpdate,
    type EditIssue,
    type Placement,
    type Origin,
    type DraftedEntry,
    type SessionDrafts,
    type EntryConflicts,
    type ConflictChoice,
    type ConflictRange,
    type ConflictTogether,
    type ConflictPart,
    type SettledConflict,
    conflictPartOf,
} from "./session.js";
export { EntryMerger, conflictSteps, type ConflictKind, type ConflictPoint, type ConflictStep, type MergedEntry } from "./merge.js";
export { EditHistory, type EditHistoryPart } from "./history.js";
export {
    useEditHistory,
    useKeptHistory,
    type EditHistorySource,
    type EditHistoryPaged,
    type EditHistoryJoined,
    type EditHistoryOptions,
    type EditHistoryState,
} from "./use-edit-history.js";
export { historyKeyOf } from "./kept.js";
export { EntryRefType } from "./keep.js";
export { drawnFromKeys, madeFromKeys, nextIntegerKeys, onceKeys, pastKeys, placeholderKeys, randomKeys, type EntryKeys, type KnownKeys } from "./keys.js";
export {
    liftDraft,
    normalizeDraft,
    presentDraft,
    CLEAN_DRAFT,
    type BatchReadiness,
    type DraftPresentation,
    conflictMarks,
    type ConflictMarks,
    type DraftToPresent,
} from "./draft.js";
export {
    useEditSession,
    type EditingValue,
    type EditSource,
    type EditWindow,
    type EditSessionOptions,
} from "./use-edit-session.js";
export { HistoryBar, type HistoryAction, type HistoryBarProps } from "./HistoryBar.js";
export { EditingScope, useEditingScope } from "./scope.js";
export { historyToolbarItem, HISTORY_RANK } from "./history-item.js";
export { SessionBanners, type SessionBannersProps } from "./banners.js";
export { useConflictsOpener, type ConflictPlaceOf, type ConflictPlaceWords } from "./conflicts.js";
export { historyShortcut, typedInto, takeKey, composingKey, type HistoryKeyPress, type TakenKey, type ComposedKeyPress } from "./shortcuts.js";
export {
    editingMessages,
    DRAFT_ISSUE_TEXT,
    SESSION_TEXT,
    sessionErrorText,
    type EditingMessages,
    type EditingWords,
    type EditHistoryWord,
} from "./messages.js";
