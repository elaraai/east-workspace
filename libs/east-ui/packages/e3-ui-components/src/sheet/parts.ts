/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the Sheet's parts place and are handed (SB4): the parts the root builds from one shared state — the toolbar, the
 * grid, the footer, the loading facts, the history, the inspector's reads and gestures — and what a frame hands them: the
 * viewer's hidden and folded columns, the drops, a host's grid and its rows, header, empty state and strip, the look of
 * its selection and the coming value of a cell the fill handle's drag would write.
 *
 * @packageDocumentation
 */

import type { ComponentType, MouseEvent, ReactNode, RefObject } from "react";
import type { SystemStyleObject } from "@chakra-ui/react";
import type { SortedSet, option } from "@elaraai/east";
import type { EditIssue, HistoryAction, LandingAttributes, ToolbarItem } from "@elaraai/east-ui-components";
import type { PlaceholderKind, SliceRailExtra, SlotStyles } from "@elaraai/east-ui-components/internal";
import type { SheetColumnIndex, SheetColumnMeta, SheetFold, SheetRegisterIndex } from "./model.js";
import type { SheetOutOfSight } from "./places.js";
import type { SheetHeld, SheetHeldLayout, SheetHolds } from "./held.js";
import type { SheetActionCantWord, SheetCellRefusalWord } from "./messages.js";
import type { LinkEditCtx, SheetNotice } from "./sheet-types.js";
import type { RefusedTurn } from "./refusal.js";
import type { EntryVersion, SheetTransactions } from "./transactions.js";
import type { SheetDropHost } from "./drop.js";
import type { LinkCellContext } from "./cells/Cell.js";
import type { SheetActionHost } from "./actions/host.js";
import type { ActionCase } from "./actions/model.js";
import type { StripAction, StripModel } from "./Strip.js";
import type { SheetFooterProps } from "./Footer.js";
import type { DraftPresentation } from "./draft-state.js";
import type { SheetRowColor } from "./colors.js";
import type { SheetToolbarParts } from "./Toolbar.js";
import type { SheetCellValue, SheetContextValue, SheetRowValue, SheetSubRowValue } from "./values.js";
import type { SheetForms } from "./bounds.js";
import type { SheetOptimiseBound } from "./optimise.js";
import type { SelectionLook } from "./SelectionLayer.js";

export type Styles = Record<string, Record<string, unknown>>;

/** What the element the grid is laid in carries: the attributes the rows' styles and the tests key on. */
export interface SheetRootFacts {
    /** A paged source with rows still to load. */
    partial: boolean;
    /** The copilot runs. */
    copilot: boolean;
    /** A narrowing is active. */
    lens: boolean;
    /** The open view tab, if any. */
    view: string | undefined;
    /** Rows slide after a gesture that folds or opens. */
    moving: boolean;
}

/**
 * What the frame places of a run of the app's optimiser (#1409, #1418): the
 * banner the result lands with, for its banners slot, and the landing — on
 * the frame's own root, whose attributes and styles draw the flares, the glow
 * and the totals' flash on the cells and the counts.
 */
export interface SheetOptimiseParts {
    /** The banner, for the frame's banners slot before the session's; nothing with no optimiser. */
    banner: ReactNode;
    /** The landing, for the frame's root: its ref, which the cascade is measured under, its attributes and its styles. */
    landing: { ref: RefObject<HTMLDivElement | null>; attributes: LandingAttributes; css: SystemStyleObject };
}

/**
 * What the sheet's parts place (SB4): everything the root builds before it
 * lays out, from one shared state — the store, the editing session, the
 * lens and the selection.
 */
export interface SheetParts {
    /** The sheet recipe's slot styles. */
    styles: Styles;
    /** What {@link SheetRoot} carries. */
    root: SheetRootFacts;
    /** The toolbar: its items, the same as parts (#1533), and the element the frame places them in. */
    toolbar: {
        items: ReadonlyArray<ToolbarItem | false | undefined>;
        parts: SheetToolbarParts;
        ref: RefObject<HTMLDivElement | null>;
    };
    /** The header, the rows and the strip: what {@link SheetGrid} places. */
    grid: ReactNode;
    /** The footer's props: today's footer, fed from the shared state. */
    footer: SheetFooterProps;
    /** The legend of the colours the rows are drawn in, which the frame places over its footer (east-workspace#2172); `null` with none. */
    legend: ReactNode;
    /** How the frame shows a paged source being read (#1398): its cold load, a read in flight after it, and the rows' pitch. */
    loading: SheetLoadingFacts;
    /** The editing session and its history actions: what the frame's banners report, and what their Retry and Discard run. */
    history: SheetHistory;
    /** What shows in place of the whole sheet when its source failed before any row landed (#853). */
    failure: ReactNode | undefined;
    /** What the inspector pane reads of the sheet, and the gestures it makes (#1188). */
    inspect: SheetInspect;
    /** A library card's ⏎ (#1187, SB45): the card, by its library and its key, taken as a drop below the ring's row. Stable. */
    enter: (library: string, key: string) => void;
    /** What the frame places of a run of the app's optimiser (#1409). */
    optimise: SheetOptimiseParts;
    /** A phone's Library (`Mobile Sheet Spec.md` SH11). */
    phoneLibrary: SheetPhoneLibrary;
    /** What a host's own chrome counts of the rows and changes in them (#1533). */
    entries: SheetEntries;
}

/**
 * The rows as a host's own chrome counts and changes them (#1533) — the
 * Record's title, status line, Add, Delete and footer: the rows drawn and
 * what each one's drafts changed, how many the narrowing shows and the record
 * holds, the last gesture's notice, the gestures recorded, and a gesture that
 * adds a row and one that removes rows.
 */
export interface SheetEntries {
    /** The rows drawn, the drafts applied: the resident rows — under the lens, the narrowing's. */
    rows: readonly SheetRowValue[];
    /**
     * What a row's drafts changed against what the record holds, by its id and the row as drawn — whether it is new
     * among it — as a host's rows are told it; `undefined` for a row no gesture has touched.
     */
    changes: (id: string, row: SheetRowValue) => SheetRowChanges | undefined;
    /** Whether `rows` is every row the narrowing shows: inline rows, or a paged source or a lens with no run left to read. */
    whole: boolean;
    /** How many rows the narrowing shows, and how many the record holds — the drafts applied; `undefined` while not known. */
    count: { shown: number | undefined; total: number | undefined };
    /** The rows' narrowing — its search and its filters — with the source it narrows, as East prints them: it moves as either does. */
    narrowing: string;
    /** What the last gesture left in the footer's line; `null` once a step of the history moved past it. */
    notice: SheetNotice | null;
    /** How many gestures have been recorded — a cell's write, an insert, a removal: it moves with each. */
    gestures: number;
    /**
     * Adds a row, one draft and one undo step: first in the rows where the rows keep an order, and where they are keyed
     * in its key's place — the app's `newKey`'s, else a UUID. The rail's search clears first, so the row is never
     * hidden; the ring lands on the row at `column` — the driver's, else its first editable column, by default — a
     * column that edits out of place opening where the host edits it, and any other its editor. The footer's notice
     * says so. Stable.
     */
    add: (column?: string) => void;
    /**
     * Removes rows by id, one draft and one undo step: those the sheet draws, and those it no longer draws — scrolled out
     * of the rows read — that a host holds ({@link hold}). A new row is simply dropped, and the ring goes with its row.
     * The footer's notice says how many. Stable.
     */
    remove: (ids: readonly string[], held?: ReadonlyMap<string, SheetEntryHold>) => void;
    /**
     * What a host holds of a row it may remove once the sheet no longer draws it (#1579) — a row it ticks: the row's
     * version as it stands now, or `undefined` for a row not read. Stable.
     */
    hold: (id: string) => SheetEntryHold | undefined;
    /**
     * The rows the last gesture to move one put under another key, each by the key it left — over a record whose rows'
     * keys the app builds from them (`rowKey`), or as an Undo or a Redo of such a gesture put them back: the session's
     * map, a new one with each such gesture. What a host keeps by a row's id follows the row by it, as the ring does — a
     * Record's ticks (east-workspace#1737).
     */
    moved: ReadonlyMap<string, string>;
    /**
     * The new rows the last carry-over of the drafts gave another key, each by the key it had (#1583,
     * `EditSession.renumbered`): another Save had taken theirs first, and the row under that key now is that Save's. A
     * new map at each carry-over. What a host keeps by a row's id follows the row by it — a Record's ticks
     * (east-workspace#1738's review).
     */
    renumbered: ReadonlyMap<string, string>;
    /**
     * The drafts that stand at days the sheet is not showing (east-workspace#1844): changes made at another day that
     * its cells at the day shown do not show — how many rows hold them, the days, and the earliest. `undefined` while
     * none stands, and where the host notes no days ({@link SheetHost.draftDays}).
     */
    draftsElsewhere: SheetDraftsElsewhere | undefined;
    /**
     * The conflicts still to choose and the issues that fall only in columns the grid leaves out ({@link SheetHost.hidden},
     * east-workspace#1844 A6-13), and each such column's count: what a host that hides columns flags. Nothing while every
     * column is drawn. A column folded away behind a stand-in the grid draws ({@link SheetHost.folds}) is in sight there:
     * its stand-in's cell wears what it holds (A7-5).
     */
    outOfSight: SheetOutOfSight;
    /**
     * The holds a host asks ({@link SheetHost.held}, east-workspace#1915) as the grid has them at its width: the columns
     * held at each end, and those waiting for a wider frame. One object while they hold; none in force and none waiting
     * with no host's holds, on a grid that fits its frame, and on a phone's.
     */
    holds: SheetHolds;
    /**
     * The range that stands, where it is of more than one cell (east-workspace#1915, B1-8): how many rows it runs over,
     * its columns by key, in the order drawn, and those of them the scroll has put wholly under the held columns.
     * `undefined` with no range, and with the ring's cell alone.
     */
    range: SheetRangeFacts | undefined;
    /**
     * An action taken on rows a host names by their ids (east-workspace#1915, B5) — the Record's, on the rows it ticks —
     * through the sheet's first action column. `undefined` on a sheet with no action column, and on a grouped sheet, whose
     * rows are its groups.
     */
    actions: SheetEntryActions | undefined;
    /**
     * The case whose overlay — its form, or its reasons' menu — hangs open now from the control a host opened it from
     * through {@link actions}, by its name (east-workspace#1915, B5): the host keeps that control in its place while it
     * does, and says it is expanded. `undefined` while none does.
     */
    actionHeld: string | undefined;
    /**
     * The rows from one row to another as the grid draws them, both ends included, in the order from the first to the
     * second — a flat sheet's rows, a grouped sheet's groups (east-workspace#1915, B5-11): what a host's run of ticks
     * takes. `undefined` where either is not drawn, or where rows not read — or whose read failed — stand between them,
     * which rows those are not being known.
     */
    between: (from: string, to: string) => readonly string[] | undefined;
    /**
     * Puts the ring on a row the grid draws, by its id — a flat sheet's row, a grouped sheet's group's band — at the
     * ring's column, as a press on the row puts it there: a range let go, an open editor committed, nothing scrolled — the
     * row is where the host's gesture is — and the keyboard where it is. Nothing for a row the grid does not draw. What a
     * host's own gesture on a row asks — a Record's box pressed, ticking its row (a hand test, ruled 8 Dec 2026): the ring,
     * the row's look and the inspector then name one row. Stable.
     */
    ring: (id: string) => void;
}

/**
 * An action taken on rows a host names by their ids ({@link SheetEntries.actions}, east-workspace#1915, B5): what every
 * one of them is offered, and which may not act and why; and a case taken on them all as one step of the history — its
 * form or its reasons asked once, for every row. A row the sheet no longer draws — scrolled out of the rows read, or out
 * of a narrowing's — acts as the host holds it ({@link SheetEntries.hold}): from its version then, or from its draft
 * where a gesture has drafted it since. Every route refuses alike: a row that may not take the case takes nothing, and
 * neither do the others. Stable: the same object while the column holds.
 */
export interface SheetEntryActions {
    /** The action column the cases are taken through: its key, and its header as the grid draws it. */
    column: { key: string; header: string };
    /**
     * What the rows are offered now, by their ids: the cases each row that may act is offered, in the column's order —
     * every one of them, or, where any row may not act, those the rows that may are all offered, which the host draws
     * off — and each row that may not act, with why. A row the sheet does not draw is read as the host holds it.
     */
    offer: (ids: readonly string[], held?: ReadonlyMap<string, SheetEntryHold>) => SheetEntryOffer;
    /**
     * Takes a case with its value on every row, as one step: whether it was taken. Where a row may not take it now —
     * one that stopped while the case's form was open — nothing is taken, and the footer says which and why. `name`
     * names the rows in the notice the step leaves — `4 presses`, as the host counts them; absent, a lone row is named
     * as a refusal names it ({@link SheetEntryOffer.cant}), and several rows in the sheet's words.
     */
    take: (ids: readonly string[], held: ReadonlyMap<string, SheetEntryHold> | undefined, c: ActionCase, value: unknown, name?: string) => boolean;
    /**
     * Opens a case for the rows, hung from the host's control that asks for it: a button's is taken at once; a form's
     * fields ask once, headed `name` — `Hold · 6 presses` — its answer taken on every row; and a choice's reasons are a
     * menu under that head. Absent, a lone row is named as a refusal names it — `Hold · Press 4` — and several rows go
     * unnamed. Escape, or Cancel, takes nothing.
     */
    open: (ids: readonly string[], held: ReadonlyMap<string, SheetEntryHold> | undefined, c: ActionCase, anchor: HTMLElement, name?: string) => void;
}

/** What rows are offered ({@link SheetEntryActions.offer}): the cases, and each row that may not act, with why. */
export interface SheetEntryOffer {
    /** The cases the rows that may act are all offered, in the column's order: none where they share none. */
    cases: readonly ActionCase[];
    /**
     * Each row that may not act, by its id in the order asked: its name, as a refusal names it — as the host names its
     * rows, a Record's by its title, else by its action column's name rule, its title or its text, else by its id — and
     * why (B5-6).
     */
    cant: readonly { id: string; name: string; why: SheetActionCantWord }[];
}

/** A standing range of more than one cell, as a host's chrome says it ({@link SheetEntries.range}). */
export interface SheetRangeFacts {
    /** How many rows it runs over. */
    rows: number;
    /** Its columns, by key, in the order the grid draws them. */
    columns: readonly string[];
    /**
     * Those of its columns that scroll and lie wholly under the columns the grid holds at an end ({@link SheetHost.held}),
     * in the order drawn: in the range, and not to be seen until the grid scrolls. None where the grid holds none.
     */
    under: readonly string[];
}

/**
 * The drafts that stand at days a sheet is not showing ({@link SheetEntries.draftsElsewhere}, east-workspace#1844): a
 * change made at a day its cells read at, that its cells at the day shown do not show.
 */
export interface SheetDraftsElsewhere {
    /** How many rows hold such a change: a row changed at two such days counts once. */
    count: number;
    /** The days such changes stand at, each by its start at UTC midnight, in East's order. */
    days: SortedSet<Date>;
    /** The day the earliest of them was made at, as the sheet read its cells then: what a way back to them goes to. */
    earliest: Date;
}

/** What a host holds of a row to remove it later ({@link SheetEntries.hold}): its version — its draft, its wire row and its place. */
export type SheetEntryHold = EntryVersion;

/** What a phone's Library reads of the sheet, and the taps it makes (`Mobile Sheet Spec.md` SH11, R7). */
export interface SheetPhoneLibrary {
    /** What a tap on a card of a library acts on, as the hint names it: its row, or its band; `undefined` with nothing to act on. */
    targetOf: (library: string) => string | undefined;
    /** Whether a card of a library is what its target holds now: every cell it sets is there. */
    holds: (library: string, key: string) => boolean;
    /** A tap on a card: its cells set on its target, or a template added below the ring's row, as one transaction. */
    tap: (library: string, key: string) => void;
    /** Pages the window to a column, by the least it must. Stable. */
    goToColumn: (key: string) => void;
}

/**
 * How the frame shows a paged source being read (#1398, CL4, CL5) — what
 * `BuilderFrame` takes as `loading`, `busy` and `loadingPitch`
 * ({@link useSheetLoading}).
 */
export interface SheetLoadingFacts {
    /** Cold load: nothing of a paged source drawn yet, and no failure to say — the frame's skeleton covers it; `undefined` for an inline sheet, which has none. */
    cold: boolean | undefined;
    /** After cold load, a read in flight — a window, a narrowing's rows, the lens's stretch: the grid, the region being read, is busy. */
    busy: boolean;
    /** The rows' pitch, in px: the skeleton's rows draw at it, so it matches what it covers. */
    pitch: number;
}

/** The editing session as the frame reads it ({@link useSheetHistory}). */
export interface SheetHistory {
    /** The session: its status, its issues, its error and whether the source moved under its drafts. */
    session: SheetTransactions;
    /** Runs a history action as the history item does — an open editor commits first. */
    onAction: (action: HistoryAction) => void;
}

/**
 * What the frame hands the parts beside the payload (#1184): the viewer's
 * hidden columns, and the drops the sheet takes.
 */
export interface SheetHost {
    /**
     * The columns the grid leaves out, by key, and the band cells under them
     * (#1186) — a viewer's choice, never the sheet's: a new row still has
     * every declared cell. Hiding every column hides none.
     */
    hidden?: ReadonlySet<string> | undefined;
    /**
     * Columns the grid folds away (east-workspace#1844 A7), a viewer's choice as {@link hidden} is: each fold's columns
     * — those the grid would draw — stand behind one stand-in where the first of them stood, a column of the fold's
     * width under its header that holds no cell and is never written ({@link SheetColumnMeta.fold}). The ring rests on
     * it and a range runs across it as on any column; a paste, a fill and a clear leave it, saying so; ⏎, F2 or a
     * double press on it asks {@link showColumns} for the columns behind it; and Go to on a place behind it asks the
     * same. A column both hidden and folded is hidden. A host's rows and header draw the stand-in. Kept the same array
     * while the folds hold: the columns are made again as it moves. Absent, none.
     */
    folds?: readonly SheetFold[] | undefined;
    /**
     * What the sheet takes dropped (#1187): the surface its rows register
     * on, a library's templates and an author's cards — and its rows' grips
     * move them. Absent, the sheet takes no drop and its rows have no grip.
     */
    drop?: SheetDropHost | undefined;
    /**
     * What the rail counts each source the frame's lists follow in, by the
     * source's name (#1345): a templates list's source, templates; an author's
     * tab's, its cards. A source with a label of its own is counted in that.
     */
    nouns?: ReadonlyMap<string, string> | undefined;
    /**
     * The app's optimiser (#1409, east-workspace#1622), as the payload holds
     * it: the binding of its `e3.function`, the record the sheet saves to, the
     * type of the rows its Save reaches and, over one entry's rows, the
     * entry's key — what the Elara eye calls with the sheet's unsaved edits as
     * a draft of that record. Absent, the sheet has no eye.
     */
    optimise?: SheetOptimiseBound | undefined;
    /**
     * A phone's cell editor (`Mobile Sheet Spec.md` SH10, R9): what the bottom
     * container shows for the ring's cell — the inspector's form at touch size,
     * that cell's field — in the docked strip's place. Absent, or answering
     * `undefined` for a cell its form has no field for, the strip shows. A
     * host's grid asks it for no cell that steps in place or opens where the
     * host edits it.
     */
    cellEditor?: ((at: SheetCellEditorAt) => ReactNode | undefined) | undefined;
    /**
     * Whether the grid is laid out as on a phone's frame: the frame's own judgement, which the grid takes for its own once
     * it is laid out. Main can be narrower than the frame — a pane's rail beside it — and a grid judging by its own width
     * would draw as on a phone under a frame that is not one. Unset, the grid's own width decides: a phone's at 560 or less.
     */
    phone?: boolean | undefined;
    /**
     * What draws the grid's rows and header in the Sheet's place (#1531) — the Record's, in the Table's anatomy, over
     * the Sheet's one machine, session and lens. Such a grid opens with no ring, which a press or the first move key
     * places; its cycles, toggles and booleans step in place, and a title opens through `onOpen`, or with none edits
     * in its cell; its strip shows the cell under the pointer, and the ring's once the pointer leaves; and it has no
     * gutter — no row numbers, seams, insertion strip or padding under the rows. On a phone's frame it is the Sheet's
     * (#1536): its lead goes as the gutter does, the column the sheet's `narrow.pin` names is held at the left, and the
     * pager pages the rest — its rows and its header told so ({@link SheetHostLayout}), and its header which columns
     * are in view as the window pages ({@link SheetColumnWindow}). Absent, the Sheet draws its own.
     */
    grid?: SheetGridHost | undefined;
    /**
     * Told of each step of the history as the history item, a key or a banner asks for it (#1533) — before it is
     * taken, the session as it stands, so a host can read what the step will take back or replay (`nextUndo`,
     * `nextRedo`, the drafts an Apply sends). What it answers is called once the step is taken: an Apply's once its
     * request has been answered, the session then saying how. Absent, nothing is told.
     */
    onHistory?: ((action: HistoryAction, session: SheetTransactions) => (() => void) | undefined) | undefined;
    /**
     * The inspector's forms, as the payload carries them (#1585): the bounds their numbers are held to — a changed row's
     * Save waits while one is outside them, and any row's cell outside them wears the warn wash. Absent, a sheet with no
     * inspector, whose fields have no bounds.
     */
    forms?: SheetForms | undefined;
    /**
     * Whether the Autosave of the builder the sheet is laid in begins on, as its payload carries its author's word: what
     * the editing session's choice begins at, until its viewer chooses. Absent, off.
     */
    autosave?: boolean | undefined;
    /**
     * Whether the toolbar holds Search Records, as the payload of the builder the sheet is laid in carries its author's
     * word (#1889): off, the key search seeks no source, so the toolbar has no box at any width and nothing of it is
     * read or asked of e3; Go to issue still asks where its key is. Absent, on.
     */
    searchRecords?: boolean | undefined;
    /** The colouring the rows start in, as the payload of the builder the sheet is laid in names it (east-workspace#2172). Absent, none. */
    initialColor?: option<string> | undefined;
    /** Whether the colours are the app's alone, as that payload says (east-workspace#2172): a person picks what to colour by, and changes none. Absent, off. */
    colorReadOnly?: boolean | undefined;
    /**
     * The root of the frame a host lays the sheet in itself, its inspector with it — a Record's: a field of that
     * inspector's form with the keyboard is an edit open on the sheet, which holds the day it reads and writes at
     * (east-workspace#1746). Absent, the frame is the Sheet's own.
     */
    frame?: RefObject<HTMLElement | null> | undefined;
    /**
     * Whether the sheet notes the day each change is made at, and says which stand at a day it is not showing
     * (east-workspace#1844, {@link SheetEntries.draftsElsewhere}) — where its host picks the day its cells are read at,
     * and a change made at one day stays a draft as the day moves on. The notes are kept beside the drafts through a
     * reload, and go with them. Absent, off: nothing is noted.
     */
    draftDays?: boolean | undefined;
    /**
     * Chips of the host's own on the toolbar's rail, after the slices' (east-workspace#1844 A6-9, A6-11): each one's
     * descriptor and chip, folding into Filters as one line by the rail's ranks — the Record's hidden columns. They
     * narrow nothing. Kept the same array while they hold: the rail is made again as it moves. Absent, none.
     */
    railExtras?: readonly SliceRailExtra[] | undefined;
    /**
     * Shows columns the grid leaves out (east-workspace#1844 A6-14, A7-7): Go to — a conflict card's, or an issue's —
     * on a place in columns none of which the grid draws, hidden or folded away ({@link folds}), asks the host to show
     * the first, by key, and the cell is gone to once the grid draws it; and ⏎, F2 or a double press on a fold's
     * stand-in asks for every column behind it. They stay shown. Absent, Go to rings the row's first drawn column
     * there, and a stand-in opens nothing.
     */
    showColumns?: ((keys: readonly string[]) => void) | undefined;
    /**
     * Shows a day (east-workspace#1915, B3-5), where the host picks the day the sheet's cells are read at
     * ({@link draftDays}): Go to on a conflict that stands at a day the sheet is not showing — one inside a field that
     * holds its values by day, which changes no cell at the day shown — asks the host for that day, and the cell is gone
     * to once the sheet reads its cells there. A host that leaves the day where it is leaves the conflict where it
     * stands. Absent, Go to goes to the conflict's row.
     */
    showDay?: ((day: Date) => void) | undefined;
    /**
     * How the host names a column where a place is named by its steps (east-workspace#1915, B3-3) — a conflict card's
     * label for a place among the cells from data: the words that lead to the column, outermost first — a Record's
     * column group's label, then the column's header. Absent, the column's header alone.
     */
    columnWords?: ((column: SheetColumnMeta) => readonly string[]) | undefined;
    /**
     * Columns a host's grid holds at its two ends as the rest scroll sideways between them (east-workspace#1915): by
     * key, each side's in the order its holds are kept as the frame narrows, with the least width the scrolling columns
     * keep ({@link holdsInForce}). Held columns are drawn together at their end, each run in the grid's order, so the
     * ring, a range, a paste and a fill run across them in the order drawn; a grid that fits its frame holds none, and
     * a phone's frame holds its pinned column alone. The host's rows and header are told where each stands
     * ({@link SheetHostLayout.held}) and its chrome which hold and which wait ({@link SheetEntries.holds}). Kept the
     * same object while the holds asked stand. Absent, or with no host's grid, none.
     */
    held?: SheetHeld | undefined;
}

/**
 * What a row's drafts changed against what the record holds (#1531): whether it is new, the columns whose cells
 * differ, the cells the record holds, and how many fields the drafts change.
 */
export interface SheetRowChanges {
    /** A new row, never applied. */
    added: boolean;
    /** The columns, by key, whose cells differ from what the record holds — none on a new row. */
    dirty: ReadonlySet<string>;
    /** The cells the record holds for the row: what a changed cell was — none on a new row. */
    held: ReadonlyMap<string, SheetCellValue> | undefined;
    /** How many of the row's fields its drafts change, a field no column shows among them — none on a new row. */
    fields: number;
    /**
     * A new row's fields still missing, by name — what a person must fill before Save: never an option, which is none
     * unset, nor a field a column from data writes, which starts at its type's default. None on a row the record holds.
     */
    missing: ReadonlySet<string>;
}

/**
 * A row-space row a host draws ({@link SheetGridHost.Row}, #1531): its cells, the ring's column, the range, the open
 * editor and its draft, with the Sheet's own pointer calls — so a press, a double press and a hover are the Sheet's
 * gestures, whatever draws them.
 */
export interface SheetHostRowProps {
    /** The sheet recipe's slot styles: what a cell's content draws with. */
    styles: Styles;
    /** Its row-space index. */
    r: number;
    /** The row; `undefined` for a blank padding row. */
    row: SheetRowValue | undefined;
    /** The record the rows are of, as the sheet's editing names it: what a loaded row's tag is read by (east-workspace#2079). */
    sourceId: string;
    /** The columns the grid draws. */
    columns: SheetColumnIndex;
    /** The registers, by name. */
    registers: SheetRegisterIndex;
    /** The driver column's key: a quantity's unit is its driver member's. */
    driverColumn: string | undefined;
    /** The rows' tracks: the host's lead, where it is laid out, then each column's. */
    gridTemplate: string;
    /** How the grid lays the row out: its lead's track, and a phone's frame. */
    layout: SheetHostLayout;
    /** Its height, px, the rule included. */
    rowPx: number;
    /** The grid's id: a cell's id is `{idPrefix}-{r}-{c}`, what the grid names as its active cell. */
    idPrefix: string;
    /** Its place among the grid's rows, the header first. */
    ariaRowIndex: number | undefined;
    /** The ring's column on the ring's row; `undefined` elsewhere, and while no ring is placed. */
    selC: number | undefined;
    /** The range's columns on a row inside it. */
    range: { c0: number; c1: number } | undefined;
    /** The open editor on its row: its column, and the element laid over the cell. */
    editor: { c: number; node: ReactNode } | undefined;
    /** How its draft presents. */
    draft: DraftPresentation | undefined;
    /** What its drafts changed; `undefined` for a row no gesture has touched. */
    changes: SheetRowChanges | undefined;
    /**
     * The last gesture was refused on it, for its key (east-workspace#1709): the refusal's turn, which its mark
     * (`data-refused`) starts over by; `undefined` for any other row, and once another message is left.
     */
    refused: RefusedTurn | undefined;
    /** Whether a gesture may be made now: the sheet writable, and its session taking one. */
    writable: boolean;
    /** A link cell's halves, vocabulary and flags. */
    linkCtx: (row: SheetRowValue | undefined, meta: SheetColumnMeta) => LinkCellContext | undefined;
    /** Row wire context factory for live variant `summary` evaluation. */
    wireCtxFor?: ((r: number) => SheetContextValue) | undefined;
    /** What its action cells ask of the sheet; absent with no action column. Stable. */
    actions: SheetActionHost | undefined;
    /** Its colour while Colour by is on (east-workspace#2172): what the host's row draws it by (`colors.ts`). One object while it holds. */
    color: SheetRowColor | undefined;
    /**
     * Its share of the grid's selection and of the fill handle's drag (east-workspace#1915): the outline of a range over
     * it, the handle on the corner it ends at, the dashed extent of a drag, the coming value of each cell it fills, and
     * the foot of the handle on the row above, where it reaches past that row onto this one — drawn by the grid, under
     * the Sheet's rows and a host's alike. The row places it as its last child, over its own box: `position: relative`,
     * its rule under it. The same element while its share holds, which draws nothing while it has nothing to draw, so
     * it moves no row's memo.
     */
    layer: ReactNode;
    onCellDown: (r: number, c: number, e: MouseEvent) => void;
    onCellDouble: (r: number, c: number) => void;
    onCellEnter: (r: number, c: number) => void;
}

/**
 * A cell the fill handle's drag would write ({@link SheetGridHost.FillPreview}, east-workspace#1915): its row as the
 * drag would leave it, and its column — what a host draws its coming value from, as its rows draw a cell.
 */
export interface SheetFillPreviewProps {
    /** The sheet recipe's slot styles: what a cell's content draws with. */
    styles: Styles;
    /** The row's row-space index. */
    r: number;
    /** The row as the drag would leave it: its own cells, each the drag writes holding what it would write. */
    row: SheetRowValue;
    /** The cell's column. */
    column: SheetColumnMeta;
    /** Its place among the columns the grid draws. */
    c: number;
    /** The columns the grid draws. */
    columns: SheetColumnIndex;
    /** How the grid lays its rows out: whether the lead has a track — what a cell's padding at the grid's edge follows. */
    layout: SheetHostLayout;
    /** The registers, by name. */
    registers: SheetRegisterIndex;
    /** The driver column's key: a quantity's unit is its driver member's. */
    driverColumn: string | undefined;
    /** A link cell's halves, vocabulary and flags. */
    linkCtx: (row: SheetRowValue | undefined, meta: SheetColumnMeta) => LinkCellContext | undefined;
    /** Row wire context factory for live variant `summary` evaluation. */
    wireCtxFor?: ((r: number) => SheetContextValue) | undefined;
}

/** The header a host draws over its rows ({@link SheetGridHost.Header}, #1531). */
export interface SheetHostHeaderProps {
    /** The columns the grid draws. */
    columns: readonly SheetColumnMeta[];
    /** The rows' tracks: the host's lead, where it is laid out, then each column's. */
    gridTemplate: string;
    /** How the grid lays the header out: its lead's track, and a phone's frame. */
    layout: SheetHostLayout;
    /** A row's height, px: the header row's. */
    rowPx: number;
    /** The rows shown, by id: the resident rows, in order. */
    rowIds: readonly string[];
    /** Whether `rowIds` is every row the narrowing shows: inline rows, or a paged source or a lens with no run left to read. */
    whole: boolean;
    /** A phone's window of columns as it pages (#1536): which are in view; `undefined` off a phone, where every one is. */
    columnWindow: SheetColumnWindow | undefined;
    /**
     * The element the grid scrolls in, both ways — what a header whose parts follow the sideways scroll reads it off
     * (east-workspace#1915: a group's label over the part of its group in view); `null` until the rows are laid out.
     */
    frame: HTMLElement | null;
    /**
     * The grid's selection layer over the header (east-workspace#1915): what lies on the rule under it, which is the
     * rule over the body's first row — the top of a square on a top corner of a range beginning there. The header places
     * it as its last child, over its own box: `position: relative`, its rule under it. The same element while what it
     * draws holds, which draws nothing while it has nothing to draw.
     */
    layer: ReactNode;
}

/**
 * A phone's window of columns as it rests (`Mobile Sheet Spec.md` SH1, #1536): the first in view among the columns the
 * pager pages — every one but a pinned one — how many show at once, and a column's slot.
 */
export interface SheetColumnWindow {
    /** The first column in view, counted among the paged columns. */
    first: number;
    /** How many columns show at once. */
    inView: number;
    /** A column's slot, px: the frame's width less the pinned column, shared by those in view. */
    slotPx: number;
}

/**
 * How the grid lays a host's rows and header out (#1536): whether its lead has a track, and a phone's frame
 * (`Mobile Sheet Spec.md`) — its columns a window the pager pages, any column the sheet's `narrow.pin` names held at
 * the left. One object while it holds, so no row's memo sees it change.
 */
export interface SheetHostLayout {
    /** Whether the lead track is laid out: the host's lead, where it has one — never on a phone's frame, as the gutter is not (R5). */
    lead: boolean;
    /** A phone's frame: the columns a window of slots, which the pager pages (SH1). */
    phone: boolean;
    /** The width of the column a phone's frame holds at the left, px — the first column; `0` with none (SH4). */
    pinPx: number;
    /**
     * Where the columns held at the grid's ends stand (east-workspace#1915, {@link SheetHost.held}): how many of the
     * columns drawn at each end, and where each sticks. `undefined` while none is held — a grid that fits its frame,
     * a phone's, and one whose holds all wait.
     */
    held: SheetHeldLayout | undefined;
}

/** What a host shows when the narrowing leaves no row to show ({@link SheetGridHost.Empty}, #1531). */
export interface SheetHostEmptyProps {
    /** The rail's search narrows the rows — else its filters alone. */
    query: boolean;
    /** Clears what narrows them: the search, else the filters. */
    onClear: () => void;
}

/** The cell a host's strip speaks of ({@link SheetHostStripProps.at}, #1533): its row, its column and what its drafts changed. */
export interface SheetHostStripCell {
    /** Its row-space index. */
    r: number;
    /** Its row. */
    row: SheetRowValue;
    /** Its column. */
    column: SheetColumnMeta;
    /** What the row's drafts changed; `undefined` for a row no gesture has touched. */
    changes: SheetRowChanges | undefined;
    /**
     * The row's wire context, made when asked: what a variant's form case is summed up over, its drafts as they stand
     * (east-workspace#1955) — the row's projected summary is the record's.
     */
    wireContext: () => SheetContextValue;
}

/**
 * The strip a host draws under its rows ({@link SheetGridHost.Strip}, #1533): the Sheet's own strip as it stands, and
 * the cell the host's words would speak of.
 */
export interface SheetHostStripProps {
    /** The sheet recipe's slot styles: what the Sheet's own strip draws with. */
    styles: Styles;
    /** The Sheet's own strip as it stands: an editor's, a suggestion's, an action's, a cell's detail — or off. */
    model: StripModel;
    /** A chip of the Sheet's strip, taken. */
    onAction: (action: StripAction) => void;
    /** Whether the Sheet's strip speaks of what is in hand — an open editor, a range, a suggestion, an action: the host draws it then. */
    own: boolean;
    /** The cell under the pointer, else the ring's — `undefined` with neither, and over a row that is not drawn yet. */
    at: SheetHostStripCell | undefined;
    /** The columns the grid draws. */
    columns: SheetColumnIndex;
    /** The registers, by name. */
    registers: SheetRegisterIndex;
    /** Whether a gesture may be made now: the sheet writable, and its session taking one. */
    writable: boolean;
}

/**
 * A host's grid ({@link SheetHost.grid}, #1531): its rows' pitch and lead, and what draws its rows, its header and,
 * when the narrowing leaves nothing to show, its empty state — over the Sheet's machine, session, lens and paging.
 */
export interface SheetGridHost {
    /** A row's height, px, the rule included: the host's density's. */
    rowPx: number;
    /** The lead track before the columns, px — a Record's select column; `0` for none. */
    leadPx: number;
    /** What a run of rows not drawn yet shows in the lead track: a select column's box. */
    leadRun: PlaceholderKind;
    /** The slot styles a run of rows not drawn yet draws with — `run`, `runRow`, `runGutter` (the lead), `runCell`, `runActionCell`. */
    runStyles: SlotStyles;
    /** Draws a row-space row. */
    Row: ComponentType<SheetHostRowProps>;
    /** Draws the header over the rows: it sticks with them. */
    Header: ComponentType<SheetHostHeaderProps>;
    /** Shown under the header when the narrowing leaves no row to show; absent, nothing is. */
    Empty?: ComponentType<SheetHostEmptyProps> | undefined;
    /**
     * Draws the strip docked under the rows in the Sheet's place (#1533): the host's words for the cell it is over, or
     * for none, and the Sheet's own strip while it speaks of what is in hand. Absent, the Sheet's. A phone's action bar
     * and cell editor take the strip's place either way.
     */
    Strip?: ComponentType<SheetHostStripProps> | undefined;
    /**
     * A press, ⏎ or F2 on a cell that edits out of place — a title: the host opens it where it edits it. Absent, a title
     * edits in its cell, as a text does.
     */
    onOpen?: ((r: number, columnKey: string) => void) | undefined;
    /**
     * How the footer's messages name a row (east-workspace#1915) — a Record's as its box and its strip name it, by its
     * title: the row a fill down copies, `Filled down 5×4 from Press 1`. Absent, a row by its number.
     */
    name?: ((row: SheetRowValue, columns: SheetColumnIndex) => string) | undefined;
    /**
     * The look the grid draws its selection over the host's rows in (east-workspace#1915): `sheet`, the design system's
     * sheet cell — a range's 1px ink edge on the gridlines — for rows ruled as the Sheet's are; `table`, a range ringed
     * as one cell is, inside its cells, for rows with no gridlines between their cells. Absent, `table`.
     */
    selection?: SelectionLook | undefined;
    /**
     * Draws the coming value of a cell the fill handle's drag would write (east-workspace#1915): the cell as the host's
     * rows draw it, from its row as the drag would leave it. The grid lays it over the cell on the row's paper, every
     * mark of it muted, and it takes no pointer. Absent, a drag draws its dashed extent alone.
     */
    FillPreview?: ComponentType<SheetFillPreviewProps> | undefined;
}

/** The cell a phone's bottom container edits ({@link SheetHost.cellEditor}). */
export interface SheetCellEditorAt {
    /** Its row-space row: a row, a line or a band. */
    r: number;
    /** Its row's id — a line's, a band's group's: what the editor stays with while the rows move under it. */
    id: string;
    /** Its column's key — on a band, its band cell's. */
    columnKey: string;
    /** On a group's band: its group's form. */
    band: boolean;
    /** How the row names itself where an action column names it — `step 10 · Cut tube stock`, as its action bar's head does; else `undefined`. */
    name: string | undefined;
    /** ⌄ close: the container goes until a cell is pressed again. */
    onClose: () => void;
}

/**
 * Where a row, a line or a band the inspector pane shows stands (#1188):
 * its place, its number, its group and its sub rows — all read off the
 * body, never from the source.
 */
export interface SheetInspectPlace {
    /** Its row-space index. */
    r: number;
    /** A flat or loose row, a group's line, or a group's band. */
    kind: "row" | "line" | "band";
    /** The entry it is — a line's, its group's. */
    entry: string;
    /** A line's key in its group. */
    child: string | undefined;
    /** A line's place among its group's lines — what an issue addresses it by. */
    index: number | undefined;
    /** Its wire row: a row's or a band's group row, or a line's cells as a row. */
    row: SheetRowValue;
    /** Its number: a row's in the sheet, a line's in its group, a band's group's. */
    number: number;
    /** A line's group, or a band's own: its title and its line count. */
    group: { title: string | undefined; lines: number } | undefined;
    /** Owned upstream: its stamped cells are read only. */
    owned: boolean;
    /** Locked whole — external composite source or app lock predicate: its reason string, or `undefined` when unlocked. */
    locked?: string | undefined;
    /** The read-only rows under it (#844). */
    subRows: readonly SheetSubRowValue[];
}

/**
 * A row, a line or a band the inspector pane shows (#1188): its place,
 * its draft as its struct's values, what the record holds, and how its draft
 * presents — the source's entry read once while the resident rows stand.
 */
export interface SheetInspectTarget extends SheetInspectPlace {
    /** Its draft as its struct's values, by field: a field's value, `undefined` while it is missing or unreadable; `undefined` while its entry is not read yet. */
    value: Readonly<Record<string, unknown>> | undefined;
    /** What the record holds for it, as `value` holds the draft — `undefined` for a row never applied. */
    baseline: Readonly<Record<string, unknown>> | undefined;
    /** Its complete value — every field given and read — or `undefined` until it is: what an author's inspector is given (SB58). */
    complete: unknown;
    /** How its draft presents: pending, never applied, and its issues by field. */
    presentation: DraftPresentation;
}

/**
 * What the ring and the range select, as the inspector shows it (SB47–SB51): one place — its target read by
 * {@link SheetInspect.targetAt} — or several rows, or nothing.
 */
export type SheetSelected =
    | { kind: "none" }
    | { kind: "one"; place: SheetInspectPlace }
    | { kind: "several"; rs: readonly number[]; r0: number; r1: number };

/** How a host's Duplicate makes its copies ({@link SheetInspect.duplicate}, #1534) — a Record's: its title left empty, the ring on it. */
export interface SheetDuplicateOptions {
    /** A field each copy leaves empty: missing on its draft, and blank under the column over it, which its key names — a Record's title. */
    empty?: string | undefined;
    /** The column the ring lands on in the first copy, once the body holds it: a cell that edits out of place opens where the host edits it, as a host's Add's does. */
    ring?: string | undefined;
}

/** One row's write from the inspector — beside the others, one transaction (SB52). */
export interface SheetInspectWrite {
    /** The row-space row it lands on: a row, a line, or a band. */
    r: number;
    /** Cells by column key (a band's: by band cell key), as the grid writes them. */
    cells?: ReadonlyMap<string, SheetCellValue> | undefined;
    /** Text by column key, read as typing in the cell reads it — a custom column's. */
    texts?: ReadonlyMap<string, string> | undefined;
    /** Fields no column shows, by name: their new values, set on the draft. */
    fields?: ReadonlyMap<string, unknown> | undefined;
}

/** What the inspector pane reads of the sheet, and the gestures it makes (#1188). */
export interface SheetInspect {
    /** What the ring and the range select. */
    selected: SheetSelected;
    /** The target at a row-space index, if one stands there: its draft, what the record holds, and how it presents — the one call that reads the source. */
    targetAt: (r: number) => SheetInspectTarget | undefined;
    /** A gesture may be made now: the sheet is writable and its session takes one. */
    writable: boolean;
    /** Whether rows (a grouped sheet's lines), groups may be inserted, and rows removed. */
    can: { insertRows: boolean; insertGroups: boolean; removeRows: boolean; removeGroups: boolean };
    /** The sheet's rows (not blank padding), the entries its drafts change, and the batch's issues. */
    counts: { rows: number; pending: number; issues: number };
    /**
     * Every issue of the batch: the drafts' and the author's checks', then an Apply's conflicts and refusals, then a stored
     * row's numbers outside their bounds, which hold no Save (#1585).
     */
    issues: readonly EditIssue[];
    /**
     * What an issue refuses its entry for: a field still missing, or one refused — an Apply's conflicts and refusals among
     * them; or a stored row's number outside its bounds, which warns (#1585).
     */
    kindOf: (issue: EditIssue) => "incomplete" | "invalid" | "warning";
    /**
     * Write rows: every cell, text and field as one transaction, the copilot asked again for a row whose trigger column
     * changed. A write that `joins` the last one — given the same key — is one step of the history with it. Each cell
     * asks the grid's one check (#1560): a cell its mark locks takes none, nor one with no blank a clear (#1561).
     * Returns why the first cell it left as it was is left, as the footer says it; `undefined` where none was.
     */
    write: (writes: readonly SheetInspectWrite[], joins?: string) => SheetCellRefusalWord | undefined;
    /**
     * Put the ring on a row's cell under a column the grid shows — under one a host folds away ({@link SheetHost.folds}),
     * on its stand-in's, where ⏎ unfolds — and focus the grid; `false` when the grid shows neither.
     */
    editInSheet: (r: number, key: string) => boolean;
    /** Delete the rows (or lines) from `r0` to `r1`, as ⌫ on them does. */
    remove: (r0: number, r1: number) => void;
    /** Duplicate rows, lines or bands — a band with its lines — each just after its source, as one transaction; a host's copies as its options say. Returns whether the session recorded it. */
    duplicate: (rs: readonly number[], options?: SheetDuplicateOptions) => boolean;
    /** Add a line at the end of the band's group. */
    addLine: (bandR: number) => void;
    /** Delete a band's group with its lines, as one transaction. */
    removeGroup: (bandR: number) => void;
    /** The column — on a band, the band cell — a key names at a row. */
    columnAt: (r: number, key: string) => SheetColumnMeta | undefined;
    /** The cell under a column at a row. */
    cellAt: (r: number, key: string) => SheetCellValue | undefined;
    /** Whether the cell under a column at a row takes an edit, as the grid's one check has it: its column writes, and no mark locks it. */
    writableAt: (r: number, key: string) => boolean;
    /** What a row's drafts changed against what the record holds, as the grid tints its cells by it (#1561); `undefined` for a row no gesture has touched, and for a line or a band. */
    changesAt: (r: number) => SheetRowChanges | undefined;
    /** A quantity's unit at a row: its driver member's. */
    unitAt: (r: number, key: string) => string | undefined;
    /** A date column's level at a row (#844). */
    levelAt: (r: number, key: string) => "week" | "day" | "range" | "time" | undefined;
    /** The register members a column's options rule offers a row; `undefined` offers every one. */
    allowedAt: (r: number, key: string) => ReadonlySet<string> | undefined;
    /**
     * The link editor's context for a row's link or set cell under a column the grid draws (east-workspace#1741): what
     * typing in the cell resolves members by, the members the row is offered, and the cell for the halves — `undefined`
     * for any other column, one the grid does not draw, and a band, whose cells take no link editor.
     */
    linkAt: (r: number, key: string) => LinkEditCtx | undefined;
    /** A cell drawn as the grid draws it — a link's halves and their chips. */
    drawCell: (r: number, key: string) => ReactNode;
    /** An action field as Details draws it (#1478): its state, the cases its row is offered, and a choice's or a form's inline. */
    drawAction: (r: number, key: string) => ReactNode;
    /** The row's wire context (`calculate`, `initial`, dynamic notes and readouts for calculated columns). */
    wireContextAt: (r: number) => SheetContextValue;
    /** Go to an issue's cell — seeking its row on a paged sheet, and, where the rail's filters hide it, clearing them (the hidden pick). */
    goToIssue: (issue: EditIssue) => void;
    /** What an issue's line says of its row while the rail's filters hide it — which, once e3 has said — or `undefined` while they do not, or it is not yet known. */
    hiddenNote: (issue: EditIssue) => string | undefined;
    /** Ask e3 whether the rail's filters hide the rows of some issues the sheet does not draw, and by which: what their lines then say. */
    askHidden: (issues: readonly EditIssue[]) => void;
    /** Where an issue's row stands among the rows drawn — a line by its place in its group — or `undefined` where the sheet does not draw it: hidden by the narrowing, or not read yet (#1534). */
    placeOf: (issue: EditIssue) => SheetInspectPlace | undefined;
    /**
     * Steps Details to the row before (`-1`) or after (`1`) the one they show (a hand test, 8 Dec 2026): the ring moved
     * there as ↑ and ↓ move it — a range let go, a run not read yet crossed through its pages — at its column, from the
     * row Details show. The keyboard stays where it is. Nothing where {@link stepsTo} says no row stands there.
     */
    step: (by: -1 | 1) => void;
    /**
     * Whether a row stands before and after the one Details show, as ↑ and ↓ reach it — a row, a line, a band, or one a
     * run not read yet stands for; never a blank, a sub row or a proposal. Neither while they show no one place.
     */
    stepsTo: { previous: boolean; next: boolean };
}
