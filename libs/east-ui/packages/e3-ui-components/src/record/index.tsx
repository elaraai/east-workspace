/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraRecord` — the renderer of the `Record` extension declared in
 * `@elaraai/e3-ui` (`Record - DX Proposal.md` FR1): a system of records'
 * table in the Table's anatomy, laid out in `BuilderFrame`, over the Sheet's
 * one shared state — its machine, its editing session, its lens and its
 * paging — whose grid draws the Record's rows, header, select column and
 * empty state through its host (decision 8, `grid.tsx`).
 *
 * The frame's regions:
 *
 * - **the toolbar** — the title and the count of the record's rows, the day
 *   picker where the Record reads its cells at a day and the page gives it
 *   `onDayChange` (east-workspace#1844), the rail over the record's slice,
 *   Colour by where the page lists ways to colour its rows
 *   (east-workspace#2172), the status line, the cases offered to the ticked rows where the Record has an
 *   action column (east-workspace#1915, B5), Add and Delete, and the history
 *   bar (`toolbar.tsx`, FR2–FR7); the status line says the last gesture's
 *   words, a step of the history's, how many rows are ticked — and how many of
 *   them can't act, or that nothing is offered to them all (B5-6, B5-8) — or the range
 *   of cells that stands, with the columns of it under the held ones
 *   (`status.ts`, FR5, AD1–AD7, east-workspace#1915 B1-8) — a refused gesture's in the danger tone,
 *   the row it was refused on flashing in the grid — and where the row has no
 *   room for its words, the footer says them whole; the app's own items
 *   (`toolbarItems`, east-workspace#1844) stand among them, a start item
 *   after the title and an end item before the Elara eye and the history
 *   (`../shared/toolbar-items.tsx`);
 * - **the banners** — the session's, then an `entry` the record does not
 *   hold;
 * - **main** — the grid, filling the room the inspector leaves and scrolling
 *   its own rows, the strip docked under it. Beside the inspector it keeps
 *   more than a phone's frame, and where it could not the inspector overlays
 *   it. The grid draws as on a phone only in a phone's frame: the frame's
 *   width decides, never the room an overlaid inspector's rail leaves main;
 * - **the Columns pane**, the start pane, 272 wide and collapsed at first,
 *   unless the page leaves it out (`columnsPane: "none"`) — where the viewer
 *   hides columns from the grid and shows them again, kept per viewer under
 *   the Record's name and never in its record (`columns.tsx`,
 *   east-workspace#1844, A6); while any is hidden, a chip after the slices' on
 *   the toolbar's rail says how many and what they hold, and Go to on a place
 *   in hidden columns shows the first of them. A column group folds from its
 *   label in the grid, from its row in the pane and — to unfold — from its
 *   stand-in's header (A7), whether or not the page draws the pane: which
 *   groups are folded is kept with the columns hidden, Show all unfolds none,
 *   and ⏎ on a stand-in or Go to on a place behind one unfolds its group.
 *   A column's row there holds it at an end of the grid, or lets it go — the
 *   title's too — and says which holds wait for a wider frame
 *   (east-workspace#1915, B1); what a viewer chose is kept with the columns
 *   hidden, only where it differs from what the page asks;
 * - **the inspector**, the end pane, 320 wide, when the Record is given one,
 *   or taken to the frame's whole body by the control beside its collapse, its
 *   fields then on a grid, each column group a band across it (a hand test,
 *   8 Dec 2026) — Details for the ring's row (`inspector.tsx`, IN1–IN8), which
 *   its head's steps move to the row before or after, and a box pressed to the
 *   row it ticks (ruled 8 Dec 2026, `ticks.ts`) — and the batch's
 *   Issues, each naming its row by its title — a new row with none yet as
 *   `New person`, a row not drawn by its key (IN9) — and
 *   an empty field a new row needs `Required` in both, the Record's word; a
 *   press, ⏎ or F2 on a title opens it on Details with the keyboard in the
 *   title's field, as Add and Duplicate do — and the history bar's Issues and
 *   an issue's line, in the field the issue names — its open tab kept per
 *   viewer;
 * - **the footer** — under the legend of the colours its rows are drawn in,
 *   while Colour by is on — the rows shown of the record's, the record's last save,
 *   the stale note and the legend (`footer.tsx`, FT1, FT2); and, beside a day
 *   picker, while drafts stand at days it does not show, how many and where,
 *   with a way to the earliest that moves the picker and nothing else; and,
 *   over that, while ticked rows can't act, how many, which and why, with a
 *   way to untick exactly those (east-workspace#1915, B5-6, B5-7).
 *
 * A Record wider than its frame, in any frame wider than a phone's, holds its
 * select column and its title at the left as its grid scrolls sideways, with
 * the columns the page names at either end (`hold`) and those its viewer holds
 * (east-workspace#1915, B1): the Sheet's grid is asked for them
 * (`../sheet/held.ts`), each side's in the order they are kept as the frame
 * narrows, and says which are in force and which wait; the Record's rows and
 * header draw them held (`grid.tsx`).
 *
 * A change made at one day stays a draft as the day moves: each gesture is
 * noted at the day it was made at (`../sheet/draft-days.ts`), Save writes
 * every day's drafts and Discard discards them, and Undo and Redo take the
 * last step whatever day it was made at, leaving the picker where it is.
 *
 * A conflict inside a family from data rings the cells it changes at the
 * Record's day (east-workspace#1915, B3, `../sheet/conflict-cells.ts`). Its
 * card names the place as the grid's header does — the column group's label,
 * the member's, then the day — and one that stands at a day the Record is not
 * showing says so, its Go to asking the page for that day; the cell is ringed
 * once the Record reads it there.
 *
 * Add drafts a row — first in the rows, in its key's place where they are
 * keyed — the rail's search cleared so it shows, and the ring on its title,
 * which opens it on Details (AD1). With no inspector a title edits in its
 * cell, as a text does, and Add opens its editor there. Delete takes the
 * ticked rows out as one draft, and the ticks with them (AD5) — a row a paged
 * record has dropped as the grid scrolled on among them (#1579); Discard drops
 * the ticks with every draft (AD6), and a new search or filter drops them, so
 * Delete never takes a row the narrowing hides.
 *
 * The select column shows where its ticks are acted on: Delete; the app's
 * `onTick`, which hears every ticked row's key after each change of the ticks
 * — Add and Delete on or off, read only too (east-workspace#1737); or the
 * cases of the Record's action column, read only too, where a ticked row says
 * why it can't act (east-workspace#1915, B5-1). With none of them, there is no
 * select column, as there is none on a phone. A box pressed that ticks its row
 * puts the ring on it, at the ring's column, so the ring, the row's look and
 * Details name one row (a hand test, ruled 8 Dec 2026, over P5); a box that
 * unticks its row, and the header's box, leave the ring where it is. A press
 * on a box with ⇧ held ticks the rows from the box last pressed to it, as the
 * grid draws them — or unticks them, where it is ticked (B5-11) — and the box
 * pressed keeps the focus ring until the grid's next press or key, or the
 * keyboard leaving it.
 *
 * The ticked rows are acted on through the Record's first action column (B5):
 * the toolbar draws the cases every ticked row that may act is offered, off
 * while any of them can't, and a case pressed is taken on every ticked row as
 * one step of the history — a form's fields or a choice's reasons asked once
 * for them all, hung from the button and headed by how many rows — those the
 * grid no longer draws among them as the Record holds them
 * (`../sheet/use-actions.tsx`). Where a row may not take it, none does, and
 * the status line says which and why in the danger tone. Taken, the ticks
 * stay, and the toolbar offers what comes next.
 *
 * A value pasted over a range fills it, and ⌘D fills the range down from its
 * first row, as the Sheet's do (east-workspace#1915): one step of the history,
 * the range kept and washed, and the footer naming the row a fill down copies
 * as the strip names it, by its title. The selection carries the fill handle,
 * the Sheet's shared selection layer in the table's look: a square on the
 * corner of the ring's cell, or of a range ringed once around as one cell is,
 * which a fine pointer drags down or up over the rows to fill — a dashed box
 * over them, each cell it would write showing its coming value muted, as
 * the Record draws the cell (`grid.tsx`' `RecordFillPreview`) — and lets go
 * of to fill them, one step of the history; Escape, or letting go on the
 * start, fills nothing. A range repeats its rows in order, and a cell that
 * takes no edit is passed over, the footer saying how many and why. No
 * square on a phone, under a coarse pointer, on a read-only Record or while
 * a cell is edited.
 *
 * On a phone — the frame 560 wide or less — the frame is the BuilderFrame's
 * phone frame, the inspector its drawer, and the grid the Sheet's on a phone:
 * the title column pinned at the left, the Sheet's pager stepping through the
 * other columns, and no select column (`grid.tsx`). Its toolbar is the title,
 * the rail and Add; the status line's words are its footer's band. A press on
 * a cell of the Sheet's kinds edits it in the bottom container, the
 * inspector's field at touch size (SH10), and the drawer holds the Record's
 * own Details.
 *
 * Its rows are 36, 32 or 28 tall, the rule included — the Record's own
 * density, else the one it is placed in, else comfortable — at the theme's
 * `sizes.row` tokens, and its header row the same. Its ages count to one
 * clock, the browser's, read again each minute, and their days and weeks to
 * one day, the one its cells from data are read and written at: the page's
 * `day`, else the viewer's own (`clock.tsx`). ⌘Z undoes and
 * ⇧⌘Z redoes from anywhere in the frame, as the Sheet's do. It fills its
 * parent and draws no border.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import { Box, useRecipe, useToken, type SystemStyleObject } from "@chakra-ui/react";
import { SortedSet, StringType, compareFor, equalFor, equivalentFor, fromEastTypeValue, type ValueTypeOf } from "@elaraai/east";
import { RecordComponent, RecordPayloadType, type sheetKeys } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, NARROW_FRAME, SessionBanners, getSomeorUndefined, historyShortcut, implementUIComponent, takeKey, typedInto, useContainerWidth,
    useDataStable, useFormatters, usePersistedState, type BuilderFramePanes, type EditIssue, type HistoryAction,
} from "@elaraai/east-ui-components";
import {
    FOLD_WIDTH, HELD_MIN_SCROLL, LoadingReveal, keptRead, useDensity, useSlotStyles, type LoadingLineValue, type SlotStyles,
} from "@elaraai/east-ui-components/internal";
import {
    SheetGrid, SheetProvider, useSheetEntries, useSheetFooter, useSheetHistory, useSheetInspect, useSheetLegend, useSheetLoading, useSheetToolbarParts, useSheetToolbarRef,
    type SheetEntryHold, type SheetHost,
} from "../sheet/index.js";
import { actionColumnOf, type ActionCase } from "../sheet/actions/model.js";
import { sheetDayOf } from "../sheet/day.js";
import { draftChanges } from "../sheet/draft-state.js";
import { SheetMessagesProvider, type SheetMessages } from "../sheet/messages.js";
import { useLastCommit } from "../sheet/frame/index.js";
import { sheetCellEditor, useSheetInspector, type SheetInspectorHost } from "../sheet/frame/inspector.js";
import { useSheetKeys } from "../sheet/key-order.js";
import { indexColumns, indexRegisters } from "../sheet/model.js";
import type { SheetTransactions } from "../sheet/transactions.js";
import { issueText, useSheetWords } from "../sheet/words.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { useAppToolbar } from "../shared/toolbar-items.js";
import type { RecordPressStyles } from "./cells.js";
import { RecordClock, useRecordTime } from "./clock.js";
import { RecordOutOfSight, columnsHiddenExtra, useRecordColumnsPane, type RecordColumnsKeep } from "./columns.js";
import {
    columnsLayout, foldedAmong, foldsOf, heldAmong, hiddenAmong, holdsAsked, pressEye, pressFold, pressHold, showAgain, unfoldFor, type ColumnsHeldKept,
    type ColumnsHoldSide,
} from "./columns-view.js";
import { RecordFooter, legendOf, staleNoteOf } from "./footer.js";
import { RecordEmpty, RecordFillPreview, RecordGridProvider, RecordHeader, RecordRow, nameOf, titleColumnOf, useRecordGrid, type RecordGrid } from "./grid.js";
import { RecordDetails, RecordInspectorProvider, recordIssueWhere, type RecordFocus, type RecordInspector } from "./inspector.js";
import { recordMessages as rm } from "./messages.js";
import { createRecordStatus, stepOf, useRecordStatusLine, type RecordNoun, type RecordStatus, type RecordTicksOffer } from "./status.js";
import { RecordStrip } from "./strip.js";
import { createRecordTicks, type RecordTicks } from "./ticks.js";
import { RECORD_TITLE_ITEM, useRecordToolbarItems, type RecordCases, type RecordDayPicker } from "./toolbar.js";

/** The renderer's payload, decoded. */
export type RecordValue = ValueTypeOf<typeof RecordPayloadType>;

/** The names a Record keeps its viewer's state under. */
type RecordKeys = ReturnType<typeof sheetKeys>;

/** The payload's equivalence: its data, and its functions by their IR and what they capture. */
const payloadEquivalent = equivalentFor(RecordPayloadType);
/** Whether two payloads start with one colouring. */
const sameChoice = equalFor(RecordPayloadType.fields.initialColor);

/** The select column's width, px (SL1): 20 in, the 14 box, 12 out. */
const SELECT_PX = 46;

/** The order of a set of row ids, as East orders their Strings. */
const compareIds = compareFor(StringType);

/** The keys whose press alone says nothing to the grid — ⇧ held for a run of ticks among them: a box keeps its ring (B5-11). */
const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta"]);

/**
 * Past this many ticked rows that can't act, the footer's line names none of them — how many alone, and the way to untick
 * them: a line naming more would not fit one rail (east-workspace#1915, B5-6).
 */
const CANT_NAMED = 3;

/**
 * The rows ticked, as an action or Delete takes them (east-workspace#1915, B5; #1579): their ids, in the order ticked,
 * and what the Sheet held of each as it was ticked — of a row not read, nothing.
 *
 * @param ticks - The ticks
 * @returns Their ids, and what is held of them
 */
function tickedRows(ticks: RecordTicks): { ids: string[]; held: Map<string, SheetEntryHold> } {
    const ticksHeld = ticks.held();
    const held = new Map<string, SheetEntryHold>();
    for (const [id, version] of ticksHeld) if (version !== undefined) held.set(id, version);
    return { ids: [...ticksHeld.keys()], held };
}

/**
 * The narrowest main gets beside a pinned inspector, px: wider than a phone's
 * frame, so a pinned inspector never leaves the grid less room than a phone's.
 */
const MIN_MAIN_PX = NARROW_FRAME + 1;

/** The Sheet's words the Record says its own way (IN3, IN9): an empty field a new row needs. */
const RECORD_SHEET_MESSAGES: Partial<SheetMessages> = { issueRequired: rm.fieldRequired };

/** No column hidden: a page that draws no Columns pane hides none. */
const NO_COLUMN_HIDDEN: ReadonlySet<string> = new Set();

/** The inspector's tab, as storage holds it. */
const readTab = keptRead.record({ tab: keptRead.string });

/**
 * What the Columns pane keeps per viewer (east-workspace#1844, A6-12): the columns hidden, by key, the column groups
 * folded, by id (A7-8), and the viewer's own holds (east-workspace#1915, B1-10) — beside the Record's other view
 * state, never in its record, never saved and no step of its history.
 */
interface ColumnsKept {
    readonly hidden: readonly string[];
    /** The groups folded; absent in what a store kept before a group could fold. */
    readonly folded?: readonly string[] | undefined;
    /** The columns the viewer holds at each end and those they let go, where that is not what the page asks; absent while they chose nothing. */
    readonly held?: ColumnsHeldKept | undefined;
}

/** Nothing kept: every column shown. */
const NO_COLUMNS_KEPT: ColumnsKept = { hidden: [] };

/** What the Columns pane keeps, as storage holds it. */
const readColumns = keptRead.record({
    hidden: keptRead.texts,
    folded: keptRead.optional(keptRead.texts),
    held: keptRead.optional(keptRead.record({ start: keptRead.texts, end: keptRead.texts, free: keptRead.texts })),
});

/**
 * The names a Record keeps its viewer's state under, as a Sheet's are named —
 * apart from a Sheet's of the same name.
 *
 * @param name - The Record's `name`, if it has one
 * @returns Its frame's, its columns', its library's and its surface's names
 */
function recordKeys(name: string | undefined): RecordKeys {
    const suffix = name === undefined ? "" : `.${name}`;
    return { frame: `record${suffix}.frame`, columns: `record${suffix}.columns`, library: `record.library${suffix}`, surface: `record${suffix}.surface` };
}

/** Props of {@link EastChakraRecord}. */
export interface EastChakraRecordProps {
    /** The payload, decoded. */
    value: RecordValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * Renders the Record — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The Record, in its frame
 */
export const EastChakraRecord = memo(function EastChakraRecord({ value, storageKey }: EastChakraRecordProps) {
    const words = useSheetWords();
    const name = getSomeorUndefined(value.name);
    const keys = useMemo(() => recordKeys(name), [name]);
    // The Columns pane (east-workspace#1844, A6): the columns the viewer hides, kept per viewer under the Record's name; a
    // page that draws no pane hides none (A6-1). Nothing hides the title, and hiding every column hides none (A6-4).
    const columnsPane = value.columnsPane.type === "start";
    const sheetColumns = useMemo(() => indexColumns(value.sheet.columns), [value.sheet.columns]);
    const layout = useMemo(() => columnsLayout(sheetColumns, value.columnGroups, titleColumnOf(sheetColumns)), [sheetColumns, value.columnGroups]);
    const { state: columnsKept, setState: setColumnsKept } = usePersistedState<ColumnsKept>(keys.columns, NO_COLUMNS_KEPT, readColumns);
    const hidden = useMemo(() => (columnsPane ? hiddenAmong(layout, columnsKept.hidden) : NO_COLUMN_HIDDEN), [columnsPane, layout, columnsKept.hidden]);
    // An eye pressed (A6-3); Show all, the foot's or the rail's chip's × (A6-9, A6-10); and Go to on a place every column
    // of which is hidden, which shows its first (A6-14). Each one change of what is kept, read as it stands then.
    const onEye = useCallback((acts: readonly string[]) => setColumnsKept((was) => ({ ...was, hidden: pressEye(layout, hiddenAmong(layout, was.hidden), acts) })),
        [layout, setColumnsKept]);
    const onShowAll = useCallback(() => setColumnsKept((was) => ({ ...was, hidden: showAgain(was.hidden, undefined) })), [setColumnsKept]);
    // Columns shown by name — Go to's place (A6-14, A7-7), a stand-in opened (A7-4): shown again, and their groups
    // unfolded. What a viewer who never folded a group keeps says nothing of folds, as before a group could fold.
    const showColumns = useCallback((shown: readonly string[]) => setColumnsKept((was) => {
        const still = showAgain(was.hidden, shown);
        return was.folded === undefined ? { ...was, hidden: still } : { ...was, hidden: still, folded: unfoldFor(layout, was.folded, shown) };
    }), [layout, setColumnsKept]);
    // The groups folded (east-workspace#1844, A7): kept with the columns hidden (A7-8), and folded whether or not the page
    // draws the pane — a group's label in the grid folds it. The grid is handed one fold a folded group with a column shown.
    const folded = useMemo(() => foldedAmong(layout, columnsKept.folded), [layout, columnsKept.folded]);
    const onFold = useCallback((id: string, fold: boolean) => setColumnsKept((was) => ({ ...was, folded: pressFold(layout, foldedAmong(layout, was.folded), id, fold) })),
        [layout, setColumnsKept]);
    const folds = useMemo(() => foldsOf(layout, folded, hidden, FOLD_WIDTH, (n) => rm.foldKind({ n, total: words.number(n) })), [layout, folded, hidden, words]);
    // A column is shown by name where one may be out of the grid: hidden in the pane, or folded with its group.
    const foldable = columnsPane || layout.groups.length > 0;
    // The columns held at each end of the grid (east-workspace#1915, B1): the page's — the title at the start — as the
    // viewer changed them in the pane, kept with the columns hidden (B1-10); a page that draws no pane holds its own. The
    // grid is asked for them in the order they are kept as the frame narrows: one object while they stand.
    const pageHold = value.hold;
    const held = useMemo(() => heldAmong(sheetColumns, pageHold, columnsPane ? columnsKept.held : undefined), [sheetColumns, pageHold, columnsPane, columnsKept.held]);
    const onHold = useCallback((key: string, side: ColumnsHoldSide | undefined) => setColumnsKept((was) => ({ ...was, held: pressHold(sheetColumns, pageHold, was.held, key, side) })),
        [sheetColumns, pageHold, setColumnsKept]);
    const holdsOf = useMemo(() => holdsAsked(held, titleColumnOf(sheetColumns), HELD_MIN_SCROLL), [held, sheetColumns]);
    const columns = useMemo((): RecordColumnsKeep | undefined => (columnsPane ? { layout, hidden, onEye, onShowAll, folded, onFold, held, onHold } : undefined),
        [columnsPane, layout, hidden, onEye, onShowAll, folded, onFold, held, onHold]);
    // The rows' density (GR1): the Record's own, else the one it is placed in, else comfortable — its height the theme's.
    const placed = useDensity();
    const density = getSomeorUndefined(value.sheet.density)?.type ?? placed ?? "comfortable";
    const [rowHeight] = useToken("sizes", [`row.${density}`]);
    const rowPx = Number.parseInt(rowHeight ?? "", 10);
    const styles = useSlotStyles("record", { density });
    const readOnly = (getSomeorUndefined(value.sheet.readOnly) ?? false) || value.sheet.editing.onApply.type === "none";
    const [ticks] = useState(createRecordTicks);
    // The select column shows where its ticks are acted on: Delete, the app's `onTick` (east-workspace#1737), or the cases
    // of an action column — read only too, where a ticked row says why it can't act (east-workspace#1915, B5-1).
    const onTick = getSomeorUndefined(value.sheet.onTick);
    const hasActions = useMemo(() => sheetColumns.list.some((meta) => actionColumnOf(meta) !== undefined), [sheetColumns]);
    const tickable = onTick !== undefined || hasActions || (!readOnly && value.sheet.editing.edits.removeRows);
    // The app hears the ticks: after each change, every ticked row's id — which the payload's function reads back as its
    // key — in a microtask, as the Sheet calls `onSelect`. A change that leaves the same rows ticked says nothing.
    const onTickRef = useRef(onTick);
    onTickRef.current = onTick;
    useEffect(() => {
        let heard: ReadonlySet<string> = new Set();
        const stop = ticks.subscribe(() => {
            const ids = [...ticks.held().keys()];
            if (ids.length === heard.size && ids.every((id) => heard.has(id))) return;
            heard = new Set(ids);
            const call = onTickRef.current;
            if (call === undefined) return;
            const ticked = new SortedSet(ids, compareIds);
            queueMicrotask(() => call(ticked));
        });
        // The Record let go, its ticks go with it: an app that heard some hears none (east-workspace#1738's review).
        return () => {
            stop();
            const call = onTickRef.current;
            if (heard.size === 0 || call === undefined) return;
            const none = new SortedSet<string>([], compareIds);
            queueMicrotask(() => call(none));
        };
    }, [ticks]);
    const [status] = useState(createRecordStatus);
    // The grid is a phone's as its frame is, 560 wide or less — never as main is, which an overlaid inspector's rail
    // leaves narrower than the frame. Until the frame is laid out, the grid's own width decides.
    const frameRef = useRef<HTMLDivElement | null>(null);
    const frameWidth = useContainerWidth(frameRef);
    const phone = frameWidth > 0 ? frameWidth <= NARROW_FRAME : undefined;
    // A tick no box shows goes (east-workspace#1738's review): in a phone's frame, which draws no select column, and where
    // nothing acts on the ticks — the person could neither see them nor untick them, and the app hears that none stand.
    useEffect(() => { if (phone === true || !tickable) ticks.clear(); }, [phone, tickable, ticks]);
    // A title opens where it edits (P4): the inspector, on Details — its open tab kept per viewer — opened through the
    // frame's panes, as the Record's own code opens them.
    const { state: pane, setState: setPane } = usePersistedState<{ tab: string }>(`${keys.frame}.inspector.tab`, { tab: "details" }, readTab);
    const panes = useRef<BuilderFramePanes>(null);
    const openDetails = useCallback(() => {
        setPane({ tab: "details" });
        panes.current?.open("end");
    }, [setPane]);
    // …with the keyboard in the title's field (AD1), as a copy's (IN7) and an issue's once it is gone to (IN9): asked of
    // the row's Details, which answer once their form has given it.
    const [focus, setFocus] = useState<RecordFocus | undefined>(undefined);
    const focusSeq = useRef(0);
    const onOpen = useCallback((r: number, key: string) => {
        focusSeq.current += 1;
        setFocus({ r, key, seq: focusSeq.current });
        openDetails();
    }, [openDetails]);
    const focused = useCallback((seq: number) => setFocus((was) => (was !== undefined && was.seq === seq ? undefined : was)), []);
    // Each step of the history, told to the status line in the Record's words once it is taken (AD4–AD7): what it
    // will take back or send read before it is taken — after it, the session holds none of it. Discard drops the ticks
    // with the drafts (AD6); an Apply is told once its batch is written and read back — while the session reads it
    // back the history bar says so, and the toolbar says one thing at a time — a refusal saying itself in the banners.
    const fields = useMemo(() => draftChanges(fromEastTypeValue(value.sheet.editing.draftType)), [value.sheet.editing.draftType]);
    // An Apply's words waiting for its batch to be read back: what stops the wait, as the Record is let go.
    const reading = useRef<(() => void) | undefined>(undefined);
    useEffect(() => () => reading.current?.(), []);
    const onHistory = useCallback((action: HistoryAction, session: SheetTransactions) => {
        const step = stepOf(action, session, fields);
        if (step === undefined) return undefined;
        // The rows an Undo or a Redo puts under other keys: a new map where the step moves one (`EditSession.rekeyed`).
        const rekeyedBefore = session.rekeyed;
        return () => {
            if (step.id !== "applied") {
                if (step.id === "discarded") ticks.clear();
                // An Undo or a Redo that takes ticked rows away takes their ticks (east-workspace#1738's review): a row it
                // leaves with no draft — removed, or a new row taken back — stands no more. A ticked row it puts under
                // another key goes on ticked there, followed first: its tick never left with the key it had.
                else {
                    if (session.rekeyed !== rekeyedBefore) ticks.follow(session.rekeyed);
                    ticks.drop((id) => {
                        const version = session.entries.get(id) ?? session.originals.get(id);
                        return version !== undefined && version.draft === undefined;
                    });
                }
                status.say(step);
                return;
            }
            // Written, the session reads the batch back and leaves it idle; refused, or its outcome unknown, it is never told.
            const told = (): boolean => {
                if (session.status === "reconciling") return false;
                if (session.status === "idle" && session.error === undefined) status.say(step);
                return true;
            };
            if (told()) return;
            reading.current?.();
            const stop = session.subscribe(() => {
                if (!told()) return;
                stop();
                if (Object.is(reading.current, stop)) reading.current = undefined;
            });
            reading.current = stop;
        };
    }, [fields, ticks, status]);
    // A phone's cell editor (SH10): a cell of the Sheet's kinds edits in the bottom container, its inspector's field at
    // touch size; a cycle, a toggle and a boolean step where they are pressed, and a title opens its Details — or, with
    // no inspector, edits there as a text does.
    const cellEditor = useMemo(() => sheetCellEditor(value, words, hidden), [value, words, hidden]);
    // With no inspector a title opens nowhere: it edits in its cell, as a text does, and Add opens its editor there.
    const inspector = value.inspector.type === "some";
    // The inspector's forms: the bounds a row's numbers are held to (#1585).
    const forms = getSomeorUndefined(value.inspector)?.forms;
    // Where the Record reads its cells at a day and the page gives it a way to change the day, the sheet notes the day of
    // each of its drafts, for the picker and the footer to say where they stand (east-workspace#1844).
    const draftDays = value.sheet.cellsAt.type === "some" && value.onDayChange.type === "some";
    // …and Go to on a conflict that stands at a day not shown asks the page for that day (east-workspace#1915, B3-5), in a
    // microtask, as the picker asks it.
    const onDayChange = useMemo(() => getSomeorUndefined(value.onDayChange), [value.onDayChange]);
    const showDay = useCallback((at: Date) => { if (onDayChange !== undefined) queueMicrotask(() => onDayChange(at)); }, [onDayChange]);
    // A column named where a conflict's card names its place among the cells from data (B3-3): as the grid's header
    // names it — its group's label, where it stands under one, then its own header.
    const columnWords = useMemo(() => {
        const labelOf = new Map<string, string>();
        for (const group of layout.groups) for (const meta of group.columns) labelOf.set(meta.key, group.label);
        return (meta: { key: string; header: string }): readonly string[] => {
            const label = labelOf.get(meta.key);
            return label === undefined ? [meta.header] : [label, meta.header];
        };
    }, [layout]);
    // While columns are hidden, a chip on the toolbar's rail after the slices' (A6-9 – A6-11): its press opens the Columns
    // pane, its × shows every column. Made again only as how many are hidden moves; what they hold it reads where drawn.
    const hiddenCount = hidden.size;
    const openColumns = useCallback(() => panes.current?.open("start"), []);
    const railExtras = useMemo(() => (hiddenCount === 0 ? undefined : [columnsHiddenExtra(hiddenCount, words.number(hiddenCount), onShowAll, openColumns)]),
        [hiddenCount, words, onShowAll, openColumns]);
    const rowKeys = useSheetKeys(value.sheet.editing);
    const initialColor = useDataStable(value.initialColor, sameChoice);
    const host = useMemo((): SheetHost => ({
        grid: {
            rowPx, leadPx: tickable ? SELECT_PX : 0, leadRun: "check", runStyles: styles, Row: RecordRow, Header: RecordHeader, Empty: RecordEmpty,
            Strip: RecordStrip, onOpen: inspector ? onOpen : undefined,
            // The footer names a row as its box and its strip do (east-workspace#1915): `Filled down 5×4 from Press 1`.
            name: (row, drawn) => nameOf(row, drawn, rowKeys),
            // Its selection in the table's look — a range ringed once around as one cell is, the fill handle on its corner —
            // and a drag's coming values drawn as its rows draw them (east-workspace#1915).
            selection: "table",
            FillPreview: RecordFillPreview,
        },
        phone,
        onHistory,
        cellEditor,
        forms,
        // Whether its Autosave begins on, as its author says.
        autosave: value.autosave,
        // The frame it lays the sheet in: a field of its Details with the keyboard holds the day (`useEditDay`).
        frame: frameRef,
        draftDays,
        // The columns the viewer hides, the rail's chip while any is, the groups folded, and the way a place in a hidden
        // column or behind a stand-in is shown: Go to's, and a stand-in opened.
        hidden,
        railExtras,
        folds,
        showColumns: foldable ? showColumns : undefined,
        // The day a conflict stands at, shown, where the page gives the Record a way to change its day; and how a
        // conflict's card names a column from data.
        showDay: draftDays ? showDay : undefined,
        columnWords,
        // The columns held at the grid's ends as the rest scroll between them.
        held: holdsOf,
        // The colouring its rows start in, and whether its colours are the app's alone (east-workspace#2172).
        initialColor,
        colorReadOnly: value.colorReadOnly,
    }), [rowPx, tickable, phone, styles, inspector, onOpen, onHistory, cellEditor, forms, value.autosave, draftDays, hidden, railExtras, folds, foldable, showColumns,
        showDay, columnWords, holdsOf, initialColor, value.colorReadOnly, rowKeys]);
    const noun = useMemo((): RecordNoun => getSomeorUndefined(value.noun) ?? rm.rowNoun(), [value.noun]);
    const title = getSomeorUndefined(value.title);
    // A button cell's control (east-workspace#1915, B4-4): the design system's ghost button at `xs` — an icon alone's, the
    // ghost icon button at `xs` — under the record recipe's `press`, resolved here once for every row.
    const buttonRecipe = useRecipe({ key: "button" });
    const iconButtonRecipe = useRecipe({ key: "iconButton" });
    const press = useMemo((): RecordPressStyles => ({
        label: [buttonRecipe({ variant: "ghost", size: "xs" }), styles.press] as SystemStyleObject[],
        icon: [iconButtonRecipe({ variant: "ghost", size: "xs" }), styles.press] as SystemStyleObject[],
    }), [buttonRecipe, iconButtonRecipe, styles]);
    const grid = useMemo((): RecordGrid => ({ styles, density, ticks, groups: value.columnGroups, layout, folded, onFold, noun, rowKeys, title, inspector, press }),
        [styles, density, ticks, value.columnGroups, layout, folded, onFold, noun, rowKeys, title, inspector, press]);
    const inspection = useMemo((): RecordInspector => ({ focus, focused, status, ticks, readOnly }), [focus, focused, status, ticks, readOnly]);
    const onTab = useCallback((tab: string) => setPane({ tab }), [setPane]);
    // The day the page sets, where it sets one: what the Record's clock gives its cells from data and its ages.
    const day = getSomeorUndefined(value.day);
    return (
        <SheetMessagesProvider messages={RECORD_SHEET_MESSAGES}>
            <RecordClock day={day}>
                <RecordGridProvider value={grid}>
                    <SheetProvider value={value.sheet} storageKey={storageKey} host={host}>
                        <RecordInspectorProvider value={inspection}>
                            <RecordFrame value={value} keys={keys} styles={styles} frameRef={frameRef} panesRef={panes} tab={pane.tab} onTab={onTab} onOpen={onOpen}
                                openDetails={openDetails} ticks={ticks} status={status} readOnly={readOnly} columns={columns} />
                        </RecordInspectorProvider>
                    </SheetProvider>
                </RecordGridProvider>
            </RecordClock>
        </SheetMessagesProvider>
    );
}, (prev, next) => payloadEquivalent(prev.value, next.value) && prev.storageKey === next.storageKey);

/** Props of {@link RecordFrame}. */
interface RecordFrameProps {
    value: RecordValue;
    keys: RecordKeys;
    /** The record recipe's slot styles. */
    styles: SlotStyles;
    /** The frame's root, whose width says whether the grid is a phone's. */
    frameRef: RefObject<HTMLDivElement | null>;
    /** The frame's panes: where a title's press opens the inspector. */
    panesRef: RefObject<BuilderFramePanes | null>;
    /** The inspector's open tab. */
    tab: string;
    /** Opens an inspector tab. */
    onTab: (tab: string) => void;
    /** Opens the inspector on a row's Details, with the keyboard in a field: its row-space index, and the field's key. */
    onOpen: (r: number, key: string) => void;
    /** Opens the inspector on Details. */
    openDetails: () => void;
    /** The rows ticked. */
    ticks: RecordTicks;
    /** The steps of the history the status line is told of. */
    status: RecordStatus;
    /** No gesture changes the Record: no Add, no Delete. */
    readOnly: boolean;
    /** The Columns pane's parts, the columns hidden and the ways to change them; `undefined` where the page draws no pane. */
    columns: RecordColumnsKeep | undefined;
}

/** The frame, its regions holding the Sheet's parts and the Record's grid. */
function RecordFrame({ value, keys, styles, frameRef, panesRef, tab, onTab, onOpen, openDetails, ticks, status, readOnly, columns: columnsKeep }: RecordFrameProps) {
    const words = useSheetWords();
    const { m } = words;
    const parts = useSheetToolbarParts();
    const toolbarRef = useSheetToolbarRef();
    const entries = useSheetEntries();
    const footer = useSheetFooter();
    const colorLegend = useSheetLegend();
    const loading = useSheetLoading();
    const { session, onAction } = useSheetHistory();
    const inspect = useSheetInspect();
    const time = useRecordTime();
    const lastCommit = useLastCommit(value.history, words);
    const saved = lastCommit === undefined ? undefined : m.savedAt({ when: lastCommit.when });
    const { noun, rowKeys, title } = useRecordGrid();
    const columns = useMemo(() => indexColumns(value.sheet.columns), [value.sheet.columns]);
    const registers = useMemo(() => indexRegisters(value.sheet.registers), [value.sheet.registers]);
    // An issue's row named by its title — a new one with none yet in the Record's word for its rows — else by its key
    // (IN9): in the Issues tab's lines and the banners alike.
    const changesAt = inspect.changesAt;
    const issueWhere = useMemo(() => recordIssueWhere(columns, noun, rowKeys, (r) => changesAt(r)?.added === true), [columns, noun, rowKeys, changesAt]);
    // The inspector's Details the Record's (IN1–IN8), and its issues' rows named as above.
    const inspectorHost = useMemo((): SheetInspectorHost => ({ Details: RecordDetails, where: issueWhere }), [issueWhere]);
    // The inspector reads the columns hidden as the grid does: a field whose column is hidden has no Edit in sheet.
    const inspector = useSheetInspector({ value, keys, words, hidden: columnsKeep?.hidden ?? NO_COLUMN_HIDDEN, lastCommit, host: inspectorHost });
    // The inspector may be taken to the frame's whole body, its sections laid out across it (a hand test, 8 Dec 2026).
    const end = inspector === undefined ? undefined : { ...inspector, tab, onTabChange: onTab, whole: true };
    // A Save that takes rows out of the `rows` source's narrowing says so in the footer.
    const rowsPart = useMemo(() => sourcePart(getSomeorUndefined(value.sheet.slice), "rows"), [value.sheet.slice]);
    // The rows ticked: what Delete deletes, the cases act on and the status line counts — a row a paged record has
    // dropped as the grid scrolled on among them, its tick holding what the Sheet held of it (#1579); and a run of ticks
    // takes the rows between two boxes as the grid draws them (east-workspace#1915, B5-11).
    ticks.holdWith(entries.hold);
    ticks.runWith(entries.between);
    // …and a box pressed that ticks its row puts the ring on it (ruled 8 Dec 2026).
    ticks.ringWith(entries.ring);
    // A ticked row a gesture moves under another key keeps its tick, under the key it stands under now (east-workspace#1737);
    // and a ticked new row the drafts' carry-over gives another key, another Save having taken its own — never the row
    // that took it (east-workspace#1738's review).
    const moved = entries.moved;
    useEffect(() => { ticks.follow(moved); }, [moved, ticks]);
    const renumbered = entries.renumbered;
    useEffect(() => { ticks.follow(renumbered); }, [renumbered, ticks]);
    const tickVersion = useSyncExternalStore(ticks.subscribe, ticks.version);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tickVersion moves with every tick: the ticks are a store read by its version.
    const ticked = useMemo(() => ticks.size(), [ticks, tickVersion]);
    // A tick is of the rows a narrowing shows: a new search or filter starts with none ticked, so Delete never takes a row it hides.
    const narrowing = entries.narrowing;
    useEffect(() => { ticks.clear(); }, [narrowing, ticks]);
    // What the ticked rows are offered through the Record's first action column (east-workspace#1915, B5): the cases every
    // one that may act is offered, and each that can't, with why. Asked again as the ticks move, as the rows and their
    // drafts do — `changes` moves with every change of the session, an Undo or a Redo of a take on rows not drawn among
    // them too — and as the day does.
    const actions = entries.actions;
    const changes = entries.changes;
    const offer = useMemo(() => {
        if (actions === undefined || ticked === 0) return undefined;
        const { ids, held } = tickedRows(ticks);
        return actions.offer(ids, held);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tickVersion moves with every tick, the rows and `changes` with the drafts, and the day with what a row's gate is handed.
    }, [actions, ticks, ticked, tickVersion, entries.rows, changes, time.day]);
    // A case pressed is taken on every ticked row as one step — its form or its reasons hung from its button, headed by how
    // many rows, a lone row named as the Sheet names it (B5-3, B5-4); and every case is off while any ticked row can't act,
    // or the rows take no gesture (B5-6).
    const writable = session.writable && inspect.writable;
    const onCase = useCallback((c: ActionCase, anchor: HTMLElement) => {
        if (actions === undefined) return;
        const { ids, held } = tickedRows(ticks);
        actions.open(ids, held, c, anchor, ids.length > 1 ? rm.severalRows({ count: words.number(ids.length), nouns: noun.plural }) : undefined);
    }, [actions, ticks, words, noun]);
    const actionHeld = entries.actionHeld;
    const cases = useMemo((): RecordCases | undefined => (actions === undefined || offer === undefined ? undefined
        : { cases: offer.cases, off: offer.cant.length > 0 || !writable, column: actions.column.header, held: actionHeld, onCase }),
    [actions, offer, writable, actionHeld, onCase]);
    const ticksOffer = useMemo((): RecordTicksOffer | undefined => (offer === undefined ? undefined : { cant: offer.cant.length, common: offer.cases.length }),
        [offer]);
    // The footer's line while ticked rows can't act (B5-6, B5-7): how many, which and why — past a few, how many alone —
    // and the way to untick exactly those.
    const cantActLine = useMemo((): LoadingLineValue | undefined => {
        const cant = offer?.cant ?? [];
        if (cant.length === 0) return undefined;
        const n = words.number(cant.length);
        const short = rm.cantActShort({ cant: n });
        return {
            kind: "note",
            text: cant.length > CANT_NAMED ? short : rm.cantAct({ cant: n, rows: cant.map((each) => ({ name: each.name, why: m.actionCant(each.why) })) }),
            short,
            action: { label: rm.untickThese({ n: cant.length, cant: n }), onAction: () => ticks.untick(cant.map((each) => each.id)) },
        };
    }, [offer, words, m, ticks]);
    // The box a run of ticks was pressed from keeps the focus ring until the grid's next press or key — ⇧ held for the
    // next run among them — or the keyboard leaving the grid (B5-11): heard as they pass on their way to the grid, and no
    // gesture of the Record's.
    const unringOnPress = useCallback(() => ticks.unring(), [ticks]);
    const unringOnKey = useCallback((event: KeyboardEvent<HTMLDivElement>) => { if (!MODIFIER_KEYS.has(event.key)) ticks.unring(); }, [ticks]);
    const unringOnLeave = useCallback((event: FocusEvent<HTMLDivElement>) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) ticks.unring();
    }, [ticks]);
    const shown = entries.count.shown;
    const total = entries.count.total;
    // Every issue holding Apply, as the history bar counts them: what an issue gone to says it is one of (AD3).
    const readiness = session.readiness;
    const issues = readiness.type === "ready" ? session.issues : readiness.value;
    // A range's columns under the held ones are named by their headers (B1-8).
    const headerOf = useCallback((key: string) => columns.byKey.get(key)?.header ?? key, [columns]);
    const statusLine = useRecordStatusLine({
        status, notice: entries.notice, gestures: entries.gestures, ticks, ticked, of: shown ?? entries.rows.length, offer: ticksOffer, issues, words, noun,
        range: entries.range, header: headerOf,
    });
    // Issues takes the ring to the first issue's field, its row opened on Details with the keyboard in the field (AD3, IN9),
    // as the Issues tab's lines do. Where the row stands is read as the notice comes, never again as the rows move.
    const notice = entries.notice;
    const placeOf = useRef(inspect.placeOf);
    placeOf.current = inspect.placeOf;
    useEffect(() => {
        if (notice?.id !== "issue") return;
        const place = placeOf.current(notice.issue);
        const field = getSomeorUndefined(notice.issue.field);
        if (place !== undefined && field !== undefined) onOpen(place.r, field);
        else openDetails();
    }, [notice, onOpen, openDetails]);
    // Add drafts a row, its ring on the title (AD1); Delete the ticked rows (AD5), the ticks going with them.
    const capabilities = value.sheet.editing.edits;
    const titleKey = useMemo(() => titleColumnOf(columns)?.key, [columns]);
    // The Columns pane, the frame's start pane (A6-1): its rail's mark and the rail's chip say what the hidden columns hold,
    // and its rows, its foot and its rail which holds wait for a wider frame, as the grid has them at its width (B1-25).
    const outOfSight = entries.outOfSight;
    const start = useRecordColumnsPane(columnsKeep, outOfSight, titleKey, entries.holds.waiting);
    const add = entries.add;
    const remove = entries.remove;
    const onAdd = useCallback(() => add(titleKey), [add, titleKey]);
    const onDelete = useCallback(() => {
        const { ids, held } = tickedRows(ticks);
        remove(ids, held);
        ticks.clear();
    }, [remove, ticks]);
    // The day picker (east-workspace#1844), where the Record reads its cells at a day and the page gives it a way to change
    // the day: a day chosen, an arrow, Today and the footer's link each ask the page in a microtask, as a payload's every
    // callback is called, and the page hands the day back as the Record's.
    const onDayChange = useMemo(() => getSomeorUndefined(value.onDayChange), [value.onDayChange]);
    const picksDay = onDayChange !== undefined && value.sheet.cellsAt.type === "some";
    const goToDay = useCallback((at: Date) => { if (onDayChange !== undefined) queueMicrotask(() => onDayChange(at)); }, [onDayChange]);
    // The viewer's today as the Record's clock reads it: one Date while it holds, however often the clock moves.
    const todayMs = sheetDayOf(time.now).getTime();
    const today = useMemo(() => new Date(todayMs), [todayMs]);
    const elsewhere = entries.draftsElsewhere;
    const dayPicker = useMemo((): RecordDayPicker | undefined => (picksDay ? { day: time.day, today, elsewhere, onChange: goToDay } : undefined),
        [picksDay, time.day, today, elsewhere, goToDay]);
    // The footer's line while drafts stand at days the picker does not show: how many, at which day — or at how many —
    // and the way to the earliest, which moves the picker there and changes nothing else.
    const format = useFormatters();
    const draftsLine = useMemo((): LoadingLineValue | undefined => {
        if (!picksDay || elsewhere === undefined) return undefined;
        const count = words.number(elsewhere.count);
        const days = elsewhere.days.size;
        const at = elsewhere.earliest;
        const monthDay = format.monthDay(at);
        return {
            kind: "drafts",
            text: days > 1 ? rm.dayUnsavedDays({ count, days: words.number(days) }) : rm.dayUnsaved({ count, day: format.weekdayDate(at) }),
            short: days > 1 ? rm.dayUnsavedDaysShort({ count, days: words.number(days) }) : rm.dayUnsavedShort({ count, day: monthDay }),
            action: { label: rm.dayGoTo({ day: monthDay }), short: rm.dayGoToShort(), onAction: () => goToDay(at) },
        };
    }, [picksDay, elsewhere, words, format, goToDay]);
    // Add and Delete are off while the rows take no gesture — a narrowing standing in, a far jump held — as the session's
    // add and remove would refuse it then.
    const { items, statusCut } = useRecordToolbarItems({
        styles, parts, title, count: total === undefined ? undefined : words.number(total), status: statusLine.text, refused: statusLine.refused, noun,
        onAdd: readOnly || !capabilities.insertRows ? undefined : onAdd,
        onDelete: readOnly || !capabilities.removeRows ? undefined : onDelete,
        ticked, tickedCount: words.number(ticked), writable, day: dayPicker, cases,
    });
    // The footer (FT1, FT2): the rows shown of the record's, the stale note over every row shown but a new one, and the legend.
    const count = shown === undefined || total === undefined ? undefined
        : rm.shownOf({ shown: words.number(shown), total: words.number(total), n: total, noun: noun.singular, nouns: noun.plural });
    const stale = entries.whole ? staleNoteOf(columns, entries.rows, entries.changes, time, words) : undefined;
    const legend = useMemo(() => legendOf(columns, registers), [columns, registers]);
    // An issue's place in a banner: its row, named as the Issues tab names it — a Record's rows have no lines.
    const where = useCallback((issue: EditIssue) => issueWhere(issue, placeOf.current(issue)), [issueWhere]);
    const readIssue = useCallback((message: string) => issueText(message, words), [words]);
    // The history keys from anywhere in the frame: the grid's own it has answered already.
    const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (event.defaultPrevented || typedInto(event.target)) return;
        const action = historyShortcut(event);
        if (action === undefined) return;
        takeKey(event);
        onAction(action);
    }, [onAction]);
    const missing = getSomeorUndefined(value.missing);
    // The app's own items in their places (east-workspace#1844): a start item after the title, an end item before the eye
    // and the history. The Record's own items themselves while the app gives none.
    const withApp = useAppToolbar(items, value.toolbarItems, keys.frame, RECORD_TITLE_ITEM);
    // No control to show — read only, no title, no slice, no item of the app's — no toolbar.
    const toolbar = value.toolbarItems.length > 0 || items.some((item) => item !== undefined && item !== false && item.key !== "record-status") ? withApp : undefined;
    const banners = (
        <>
            <SessionBanners session={session} words={words} onAction={onAction} where={where} issueText={readIssue} />
            {missing !== undefined && (
                <Box data-record-banner="missing">
                    <BannerView status="neutral" title={m.entryMissing({ key: missing })} />
                </Box>
            )}
        </>
    );
    // One reveal clock, as the Sheet's: the footer's line and the runs' placeholders show once a read the view waits for has passed the delay.
    const waiting = footer.loading !== undefined && footer.loading.kind !== "failed";
    return (
        <LoadingReveal waiting={waiting}>
            <RecordOutOfSight.Provider value={outOfSight}>
                <BuilderFrame
                    ref={frameRef}
                    panesRef={panesRef}
                    storageKey={keys.frame}
                    toolbar={toolbar}
                    toolbarRef={toolbarRef}
                    banners={banners}
                    start={start}
                    end={end}
                    minMain={MIN_MAIN_PX}
                    // The colours' legend stands over the footer, whose own says the cells' tones (east-workspace#2172).
                    footer={<>{colorLegend}<RecordFooter styles={styles} count={count} saved={saved} stale={stale} recordSlice={rowsPart} legend={legend} live={statusLine.text}
                        refused={statusLine.refused} band={statusCut} loading={footer.loading} noun={footer.noun} onRetry={footer.onRetry} drafts={draftsLine}
                        cantAct={cantActLine} /></>}
                    loading={loading.cold}
                    busy={loading.busy}
                    loadingPitch={loading.pitch}
                    liveFooter
                    onKeyDown={onKeyDown}
                >
                    <Box css={styles.root} data-record="">
                        <Box css={styles.grid} onMouseDownCapture={unringOnPress} onKeyDownCapture={unringOnKey} onBlur={unringOnLeave}>
                            <SheetGrid />
                        </Box>
                    </Box>
                </BuilderFrame>
            </RecordOutOfSight.Provider>
        </LoadingReveal>
    );
}

implementUIComponent(RecordComponent, EastChakraRecord);
