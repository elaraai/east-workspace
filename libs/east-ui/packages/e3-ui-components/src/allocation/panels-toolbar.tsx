/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the toolbar (`toolbar.tsx`) says of the board (#2093): the period
 * beside the layouts, and the navigator stepping it; the rail counting every
 * kind's bookings and every slot's rows, each in its own noun; Search Records
 * over every kind (`panels-find.ts`); and what the selection's resources take
 * that day, whichever layout shows them.
 *
 * @packageDocumentation
 */

import { useMemo, type ReactElement } from "react";
import type { EditIssue, HistoryAction, ToolbarItem } from "@elaraai/east-ui-components";
import type { scheduleConflictValue } from "../shared/schedule/conflict-names.js";
import type { AllocationData } from "./data.js";
import { lower, other } from "./nouns.js";
import { focusText, type PanelsBoard } from "./panels-board.js";
import { bookingWords, usePanelsFind } from "./panels-find.js";
import { useLeftOut } from "./panels-hidden.js";
import type { PanelLayout } from "./panels.js";
import { useAllocationToolbar } from "./toolbar.js";

/** What the toolbar takes beside the board. */
export interface PanelsToolbarArgs {
    readonly setLayout: (layout: PanelLayout) => void;
    readonly publishing: boolean;
    readonly onPublish: () => void;
    /** The period's status in words, where the board keeps periods, and whether it is published. */
    readonly status: string | undefined;
    readonly published: boolean;
    readonly picker: AllocationData["picker"];
    readonly onPickerWeeks: (weeks: readonly Date[]) => void;
    readonly onIssues: () => void;
    readonly onAction: (action: HistoryAction) => void;
    readonly onIssue: (issue: EditIssue) => void;
    readonly onConflict: (issue: EditIssue) => void;
    readonly where: (issue: EditIssue) => string;
    /** A conflict's value in the board's words; `undefined` for a board that takes no edit. */
    readonly conflictValue?: ReturnType<typeof scheduleConflictValue> | undefined;
    readonly onClearFocus: () => void;
    /** A run of the app's optimiser (#1409): the eye, and its entry in the View where the row's floor folds it; whether one is out, which locks the history; and whether its highlight flashes the issues chip. */
    readonly optimise: ToolbarItem | undefined;
    readonly optimiseEntry: ReactElement | undefined;
    readonly locked: boolean;
    readonly issuesFlash: boolean;
}

/**
 * What the rail counts each of the board's sources in (§5.14): a kind's bookings in the kind's noun, its own name before it
 * where another kind's is the same, and a slot's rows in the slot's.
 *
 * @param board - The board's kinds and slots
 * @returns Each source's noun, in the plural, by its name in the slice; and the kinds' sources
 */
export function railCounts({ kinds, slots }: Pick<PanelsBoard, "kinds" | "slots">): { readonly nouns: Readonly<Record<string, string>>; readonly kinds: readonly string[] } {
    const booked = kinds.map(({ slot, value }) => ({ slot, noun: other(value.labels.booking), name: lower(value.booking.kind.name) }));
    const shared = (noun: string) => booked.filter(kind => kind.noun === noun).length > 1;
    return {
        kinds: booked.map(({ slot }) => slot),
        nouns: Object.fromEntries([
            ...[...slots.values()].map(({ slot, noun }) => [slot, other(noun)] as const),
            ...booked.map(({ slot, noun, name }) => [slot, shared(noun) ? `${name} ${noun}` : noun] as const),
        ]),
    };
}

/**
 * The toolbar's items.
 *
 * @param board - The board
 * @param args - What each item does
 * @returns The items, in their order
 */
export function usePanelsToolbar(board: PanelsBoard, args: PanelsToolbarArgs): ReadonlyArray<ToolbarItem | false | undefined> {
    const { kinds, slots, window, editable } = board, { view, layouts, periods, change, step } = window, { value } = kinds[0]!;
    const rail = useMemo(() => railCounts({ kinds, slots }), [kinds, slots]);
    const search = usePanelsFind(board), focused = board.focus;
    const hidden = useLeftOut(board, focused?.slot, focused?.keys.size === 1 ? [...focused.keys][0] : undefined);
    return useAllocationToolbar({
        value, view, layouts, step, rail, search, colorBy: board.color.item,
        // The navigator moves the day alone: a gesture's other changes stand.
        setDate: date => change(was => ({ ...was, date })), setLayout: args.setLayout,
        period: { shown: view.period, offered: periods, pick: period => change(was => ({ ...was, period })) },
        searches: bookingWords(kinds, "and", other),
        styles: board.styles, editing: board.editing, words: board.words,
        commands: { canEdit: () => editable, publish: args.onPublish },
        status: args.status, published: args.published, unread: !board.current, publishing: args.publishing, picker: args.picker, onPickerWeeks: args.onPickerWeeks,
        issues: board.issues.map(({ issue }) => issue), refused: board.refusals.length, onIssues: args.onIssues,
        onIssue: args.onIssue, onConflict: args.onConflict, where: args.where, conflictValue: args.conflictValue, onAction: args.onAction,
        focus: focusText(board, hidden), onClearFocus: args.onClearFocus,
        optimise: args.optimise, optimiseEntry: args.optimiseEntry, locked: args.locked, issuesFlash: args.issuesFlash,
    });
}
