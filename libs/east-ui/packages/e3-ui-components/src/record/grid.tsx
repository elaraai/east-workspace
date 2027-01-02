/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Record's grid (`Record - DX Proposal.md` GR1–GR4, HD1–HD4, SL1, EM1,
 * ST1–ST9), in the Table's anatomy, drawn by the Sheet's grid through
 * its host (decision 8): the Sheet's one machine, session, lens and paging
 * under it, and here what a row, the header and the empty state look like.
 *
 * - **A row** — its select column's box, then a cell for each column: a
 *   Record kind's its own (`cells.tsx`, C1–C10), counting an age to the
 *   Record's clock, a button's control drawn with the shared ghost recipes
 *   resolved once for the grid (east-workspace#1915, B4) — an icon alone's
 *   column centred, its header drawing no words — and a Sheet kind's the
 *   Sheet's (C11). The ring's row and
 *   a ticked row are selected, and so is each row of a range, whose cells but
 *   its anchor wear the range wash under their words (east-workspace#1915); a
 *   row holding drafts takes the draft wash;
 *   the ring's cell is active; a cell its drafts changed is tinted until
 *   Apply; a new row's empty cell a person must fill is washed and says so on
 *   hover, as is any row's number its field's bounds don't hold; a cycle, a toggle or a boolean a person may step lights under the
 *   pointer; an owned row, and every row of a read-only Record, takes no
 *   hover. A cell's mark (#1560) draws its words: a note after the value, or
 *   in an empty cell in its place; a lock the design system's Tag, after the
 *   value or alone, and the cell it locks takes no hover and no gesture. A
 *   row a load wrote names its source (east-workspace#2079): its tag at the
 *   end of the row's first cell that holds data, after a mark's words, and
 *   not where that cell has no room for both. A
 *   conflict not yet chosen rings its cell in the warn colour — a column from
 *   data's where the conflict changes what the cell reads at the day shown
 *   (east-workspace#1915, B3), or, where the Sheet's reads cannot say, where it
 *   falls on its member's place in the field — or the row's edge, where the row
 *   itself is one — as the Sheet's rows draw it, and the cell says so on hover, in the
 *   words the Issues list says a conflict in, where no issue of its own speaks first; a row
 *   with a field still missing is marked incomplete, and a cell's issue is
 *   its description to a screen reader. A row the last gesture was refused
 *   on — its fields would have moved it under a key another row holds — is
 *   marked so (`data-refused`), and flashes: it holds what it held.
 *   While Colour by is on (east-workspace#2172) a row shows its colour as a
 *   Sheet's does (`../sheet/colors.ts`): in the cell of the colouring's own
 *   column, a value as its swatch before the words or a number's step as the
 *   cell's fill — or, where that column isn't drawn or draws colours of its
 *   own, as a swatch before the words of the row's first cell that holds data.
 *   A chip keeps its register's tone, a cell a state fills keeps that fill,
 *   and nothing else of the row is coloured.
 * - **The header** — the column groups' row, each group's label over a rule
 *   under its columns, the columns before the first group and an unlabelled
 *   group drawing neither, then the header row, the select column's box
 *   ticking every row shown, or unticking them once every one is — drawn only
 *   while every row the narrowing shows is read: a paged record's not read
 *   whole has none, so it never ticks the rows read so far for all (#1579).
 * - **A folded column group** (east-workspace#1844, A7) — the Sheet draws one
 *   stand-in column in the place of the group's columns shown. Its cell says
 *   how many of the row's cells it stands for hold a value (`3 of 4`) and
 *   wears what any of them wears: a change, a field to fill, a bound broken, a
 *   conflict, each once and with no mark of its own; it edits nothing, and a
 *   double press, ⏎ or F2 on it unfolds. Its header is a button that unfolds,
 *   the fold's icon and how many columns it stands for. The label of a group
 *   its page lets fold (`foldable`, the default) is a button that folds the
 *   group and unfolds it, a chevron after its words while it is folded; the
 *   label of one its page keeps unfolded is its words alone. Neither button is
 *   a tab stop, as no control in the grid is, and a press on either leaves the
 *   keyboard where it is.
 * - **Held columns** (east-workspace#1915) — where the Sheet holds columns at
 *   the grid's two ends (its layout's `held`), each one's cell, its header
 *   cell and its segment of the group row say so (`data-held`, and where it
 *   sticks, `--record-held`), and the last held at the start and the first
 *   held at the end carry that side's edge (`data-held-edge`), which the
 *   recipe draws only while a column is scrolled under it. A held column's
 *   part of its group is a segment of its own under the group's label, the
 *   select column's with the first where that has none.
 * - **The selection** (east-workspace#1915) — the Sheet's grid lays its
 *   selection layer over each row as the row's last child, in the table's
 *   look: a range of more than one cell ringed once around the whole range as
 *   one cell is — its anchor's own ring giving way — the fill handle on the
 *   corner of what it ends, a drag's dashed extent, and over each cell the
 *   drag would write its coming value, drawn here as a row draws the cell
 *   (`RecordFillPreview`), muted. The header lays one over itself too, last:
 *   what lies on the rule under it — the top of the handle on a top corner of
 *   a range beginning on the first row.
 * - **A group's label** — its words whole, centred over the part of its group
 *   in view and clear of the held columns, and not drawn where that part is
 *   narrower than they are (`group-labels.ts`): never cut.
 * - **The empty state** — the narrowing leaves no row to show: it says so,
 *   and clears the search, or the filters.
 *
 * A press anywhere in the select column's cell ticks, not only on its box; one
 * that ticks its row puts the ring on it, at the ring's column (a hand test,
 * ruled 8 Dec 2026, over P5) — one that unticks it, and the header's box,
 * leave the ring where it is — and the ring never ticks. A press with ⇧ held
 * ticks every row from the box last pressed to this one, as the grid draws
 * them, or unticks them where this one is ticked (east-workspace#1915,
 * B5-11): they take the ticked look together, with no look of their own; where
 * rows not read stand between the two, or the box last pressed is scrolled out
 * of the rows read, it ticks this box alone. A press brings the keyboard to the
 * grid where it is not already, and the box pressed keeps the focus ring
 * (`data-focus`) until the grid's next press elsewhere or key, or until the
 * keyboard leaves the grid. The select column stays at the left as the columns
 * scroll sideways. It shows where the ticks are acted on — Delete, the app's
 * `onTick`, or an action column's cases in the toolbar, read only too — and a
 * Record with none of them has none (east-workspace#1737, #1915 B5-1).
 *
 * On a phone's frame the grid is the Sheet's (#1536): no select column — a row
 * is picked by its title, and its ticks are not shown — the title held at the
 * left behind a strong rule, and the other columns a window the Sheet's pager
 * pages; over them, the pinned title's segment of the group row its own,
 * drawing nothing, and each group's label held over its columns in view,
 * never wider than them, as the Sheet says which are in view.
 *
 * @packageDocumentation
 */

import { createContext, memo, useContext, useId, useMemo, useRef, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faChevronRight, faMinus, faUpRightAndDownLeftFromCenter } from "@fortawesome/free-solid-svg-icons";
import type { ValueTypeOf } from "@elaraai/east";
import type { DensityLiteral } from "@elaraai/east-ui";
import type { RecordPayloadType } from "@elaraai/e3-ui/internal";
import { useSlotStyles, type SlotStyles } from "@elaraai/east-ui-components/internal";
import { useItemDescription } from "../shared/color/describe.js";
import { lockText } from "../shared/lock.js";
import type { KindKeys } from "../shared/schedule/kind-keys.js";
import { rowLockReason } from "../sheet/lock.js";
import type { SheetFillPreviewProps, SheetHeldLayout, SheetHostEmptyProps, SheetHostHeaderProps, SheetHostRowProps } from "../sheet/index.js";
import { cellIsBlank, cellWritable, driverKeyOf, markOf, resolveMember, unitOf, type SheetColumnIndex, type SheetColumnMeta, type SheetStandIn } from "../sheet/model.js";
import { conflictedAt, conflictsAmongAt } from "../sheet/places.js";
import { SheetCellContent } from "../sheet/cells/Cell.js";
import { VariantCell } from "../sheet/cells/VariantCell.js";
import { calculatedKindOf, isCalculatedNumeric } from "../sheet/calculated.js";
import { variantInvalidText, variantKindOf, variantSubcellIsBlank } from "../sheet/variant.js";
import { cellDetail } from "../sheet/detail.js";
import { namesMember, probeSheetRowRender } from "../sheet/Rows.js";
import { RowSource, tagColumnOf } from "../sheet/RowSource.js";
import { ColorSwatch } from "../sheet/ColorSwatch.js";
import { cellColorOf, withColorWords } from "../sheet/colors.js";
import { stepsInPlace } from "../sheet/steps.js";
import { ActionCellSlot } from "../sheet/actions/ActionCell.js";
import { actionColumnOf } from "../sheet/actions/model.js";
import { SESSION_TEXT, issueText, useSheetWords } from "../sheet/words.js";
import type { SheetRowValue } from "../sheet/values.js";
import { chipWidths, recordCell, type RecordPressStyles } from "./cells.js";
import { useRecordTime } from "./clock.js";
import { foldGroupOf, groupLabelOf, groupOfColumns, type ColumnsLayout } from "./columns-view.js";
import { useGroupLabels } from "./group-labels.js";
import { recordMessages as m } from "./messages.js";
import type { RecordNoun } from "./status.js";
import type { RecordTicks } from "./ticks.js";

/** The Record's column groups, decoded. */
type RecordColumnGroups = ValueTypeOf<typeof RecordPayloadType>["columnGroups"];

/**
 * What the Record's grid parts read beside the Sheet's: the record recipe's styles, the ticks, the column groups and
 * which of them are folded, the rows' word and their keys, the title and whether there is an inspector.
 */
export interface RecordGrid {
    /** The record recipe's slot styles, at the Record's density. */
    styles: SlotStyles;
    /** The Record's density: how tall a trace's steps stand in its rows. */
    density: DensityLiteral;
    /** The rows ticked. */
    ticks: RecordTicks;
    /** The column groups, in order. */
    groups: RecordColumnGroups;
    /** The groups a viewer may fold, as the Columns pane lists them: which of them each column stands under (east-workspace#1844, A7). */
    layout: ColumnsLayout;
    /** The groups folded, by their id among `layout`'s. */
    folded: ReadonlySet<string>;
    /** Folds a group, or unfolds it, by its id. */
    onFold: (id: string, fold: boolean) => void;
    /** The rows' word, one and many — `person`, `people`: what the empty state and the strip say. */
    noun: RecordNoun;
    /** The rows' keys (`useSheetKeys`): how each is drawn where a row is named by it. */
    rowKeys: KindKeys;
    /** The Record's title: what the strip over nothing names (SP1). */
    title: string | undefined;
    /** Whether the Record has an inspector: where the strip sends a row's details (SP1, SP3). */
    inspector: boolean;
    /** What a button cell's control is drawn with (east-workspace#1915): the shared recipes under the record recipe's `press`, resolved once. */
    press: RecordPressStyles;
}

const RecordGridContext = createContext<RecordGrid | undefined>(undefined);

/** Provides what the Record's grid parts read beside the Sheet's. */
export const RecordGridProvider = RecordGridContext.Provider;

/**
 * Reads what the Record's grid parts read beside the Sheet's; a part outside a {@link RecordGridProvider} is a
 * mistake of the frame's, and throws.
 *
 * @returns The Record's grid facts
 */
export function useRecordGrid(): RecordGrid {
    const grid = useContext(RecordGridContext);
    if (grid === undefined) throw new Error("A Record grid part is drawn outside a RecordGridProvider");
    return grid;
}

/**
 * Whether a column's cells draw an icon alone (east-workspace#1915, B4-5): a button column that shows its icon, and has
 * one — its header draws no words, and its cells are centred.
 */
function iconOnly(meta: SheetColumnMeta): boolean {
    const kind = meta.raw.kind;
    return kind.type === "button" && kind.value.shows.type === "icon" && kind.value.icon.type === "some";
}

/**
 * How a column's cells and its header sit in them (GR2): a cycle's, a toggle's, a boolean's and an icon alone's
 * centred; an age's and a number's at the end, a number's header over its figures; every other at the start — a
 * trace's filling its cell.
 */
function alignOf(meta: SheetColumnMeta): "center" | "end" | undefined {
    return meta.kind === "cycle" || meta.kind === "toggle" || meta.kind === "boolean" || iconOnly(meta) ? "center"
        : meta.kind === "age" || meta.kind === "quantity" || meta.kind === "integer"
            || (meta.kind === "calculated" && isCalculatedNumeric(calculatedKindOf(meta))) ? "end" : undefined;
}

/**
 * The Record's title column — the one a phone pins: its first title column but one made from data, whose cells title a
 * member's value, never the row. What the head of a row's Details names, and where Add and Duplicate put the ring.
 *
 * @param columns - The columns drawn
 * @returns The title column, or `undefined` for a Record with none
 */
export function titleColumnOf(columns: SheetColumnIndex): SheetColumnMeta | undefined {
    return columns.list.find((meta) => meta.kind === "title" && meta.raw.from.type === "none");
}

/**
 * A row's title as it reads: its title column's text, else — with no title column — its first text's but one made
 * from data; `undefined` where that is empty.
 *
 * @param row - The row
 * @param columns - The columns drawn
 * @returns The title, or `undefined`
 */
export function titleOf(row: SheetRowValue, columns: SheetColumnIndex): string | undefined {
    const named = titleColumnOf(columns) ?? columns.list.find((meta) => meta.kind === "text" && meta.raw.from.type === "none");
    const cell = named === undefined ? undefined : row.cells.get(named.key);
    return cell?.type === "String" && cell.value.trim().length > 0 ? cell.value : undefined;
}

/**
 * A row as its box and the strip name it: its title, else its first text, else its key.
 *
 * @param row - The row
 * @param columns - The columns drawn
 * @param keys - The rows' keys
 * @returns The name
 */
export function nameOf(row: SheetRowValue, columns: SheetColumnIndex, keys: KindKeys): string {
    return titleOf(row, columns) ?? keys.drawnOfText(row.id);
}

/**
 * How many of a row's cells a folded group's stand-in stands for hold a value (east-workspace#1844, A7-2): not blank,
 * not absent.
 *
 * @param fold - The stand-in: the columns it stands for
 * @param row - The row
 * @returns The count
 */
export function foldFilled(fold: SheetStandIn, row: SheetRowValue): number {
    return fold.columns.filter((held) => !cellIsBlank(row.cells.get(held.key))).length;
}

/** A press on a control of the grid's own leaves the keyboard where it is, and is no press on a cell. */
function keepKeyboard(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
}

/** A held column's place as its cell and its header cell carry it (east-workspace#1915): its side, that side's edge, and where it sticks. */
interface HeldPlace {
    /** The end of the grid it is held at: `data-held`. */
    side: "start" | "end";
    /** Its side's, on the last column held at the start and the first held at the end: `data-held-edge`. */
    edge: "start" | "end" | undefined;
    /** Where it sticks, from its side: `--record-held`. */
    style: CSSProperties;
}

const NONE_HELD: readonly (HeldPlace | undefined)[] = [];

/** Each layout's places, made once: every row and the header read the same. */
const heldPlacesOf = new WeakMap<SheetHeldLayout, readonly (HeldPlace | undefined)[]>();

/**
 * Each drawn column's held place (east-workspace#1915), by its place among the columns drawn; `undefined` for a
 * column that scrolls.
 *
 * @param held - Where the Sheet holds columns; `undefined` while it holds none
 * @returns The places — none while none is held
 */
function heldPlaces(held: SheetHeldLayout | undefined): readonly (HeldPlace | undefined)[] {
    if (held === undefined) return NONE_HELD;
    const made = heldPlacesOf.get(held);
    if (made !== undefined) return made;
    const firstAtEnd = held.offsets.length - held.end;
    const places = held.offsets.map((offset, c): HeldPlace | undefined => {
        const side = c < held.start ? "start" : c >= firstAtEnd ? "end" : undefined;
        if (side === undefined) return undefined;
        const edge = side === "start" ? (c === held.start - 1 ? "start" : undefined) : c === firstAtEnd ? "end" : undefined;
        return { side, edge, style: { "--record-held": `${offset}px` } as CSSProperties };
    });
    heldPlacesOf.set(held, places);
    return places;
}

/**
 * A row (GR1–GR3, SL1, ST1–ST9): its select column's box, then its cells, the
 * Sheet's gestures on each — see the module docs.
 */
export const RecordRow = memo(function RecordRow(props: SheetHostRowProps) {
    const { styles: sheetStyles, r, row, columns, registers, gridTemplate, layout, rowPx, idPrefix, selC, range, editor, draft, changes, refused, writable } = props;
    probeSheetRowRender(r);
    const { styles, ticks, density, press, rowKeys } = useRecordGrid();
    const words = useSheetWords();
    // Each cell's issue, read out as its description: `{issuePrefix}-{c}`.
    const issuePrefix = useId();
    // The select column, where the grid lays it out: none where nothing acts on the ticks — no Delete, no `onTick`, no
    // action column (east-workspace#1915, B5-1) — nor in a phone's frame.
    const lead = layout.lead;
    const pinned = layout.pinPx > 0;
    // The clock and the day, read once for the row's every age; the row draws again as either moves.
    const time = useRecordTime();
    const chips = useMemo(() => chipWidths(columns, registers), [columns, registers]);
    const id = row?.id;
    // A tick shows where the select column does: on a phone a row is picked by its title. The box last pressed keeps the
    // focus ring (east-workspace#1915, B5-11).
    const ticked = useSyncExternalStore(ticks.subscribe, () => lead && id !== undefined && ticks.has(id));
    const ringed = useSyncExternalStore(ticks.subscribe, () => lead && id !== undefined && ticks.rings(id));
    // An owned or locked row, and a Record no gesture may change, takes no hover and steps nothing (ST9).
    const owned = row?.owned === true;
    const rowLocked = rowLockReason(row);
    const still = owned || rowLocked !== undefined || !writable;
    const lockSays = rowLocked === undefined ? undefined : lockText(rowLocked, words.m);
    // The cell its source's tag stands in, for a row a load wrote (east-workspace#2079).
    const tagC = rowLocked === undefined ? -1 : tagColumnOf(columns);
    const driverKey = driverKeyOf(row, props.driverColumn);
    const last = columns.list.length - 1;
    // The columns the grid holds at its ends (east-workspace#1915): each one's cell says where it sticks.
    const places = heldPlaces(layout.held);
    const name = row === undefined ? "" : nameOf(row, columns, rowKeys);
    // The one check every gesture asks (#1560): the row is unlocked, the column writes, and no mark locks the cell.
    const editableAt = (at: SheetColumnMeta): boolean =>
        writable && rowLocked === undefined && cellWritable(at, row?.cells) && at.kind !== "stamped" && at.kind !== "action";
    // A new row's empty cell a person must fill (ST8) — its field still missing: never an option's, nor a column
    // from data's — washed, empty, and saying so on hover.
    const requiredAt = (at: SheetColumnMeta): boolean =>
        changes?.added === true && editableAt(at) && cellIsBlank(row?.cells.get(at.key)) && changes.missing.has(at.key);
    // An issue of a cell's: text its type could not read, or what its draft raised.
    const invalidOf = (at: SheetColumnMeta): string | undefined => {
        const cell = row?.cells.get(at.key);
        return cell?.type === "Invalid" ? cell.value : variantInvalidText(cell);
    };
    const issueOf = (at: SheetColumnMeta): string | undefined => {
        const text = invalidOf(at);
        return text !== undefined ? words.m.issueInvalid({ value: text }) : draft?.issues.get(at.key);
    };
    const selected = selC !== undefined || range !== undefined || ticked;
    // Its colour (east-workspace#2172): the cell it shows in, which a state of the row's or its own may fill, and the words
    // that say it there — after the issue that describes the cell, where it has one.
    const wornColor = useSlotStyles("itemColor");
    const { color } = props;
    const colorC = color?.look === undefined ? undefined : color.place.c;
    const colorMeta = colorC === undefined ? undefined : columns.list[colorC];
    const colored = cellColorOf(color, colorMeta !== undefined && (
        selected || draft?.pending === true || changes?.dirty.has(colorMeta.key) === true || draft?.bounds?.has(colorMeta.key) === true
        || invalidOf(colorMeta) !== undefined || requiredAt(colorMeta) || editor?.c === colorC));
    const colorMark = colored?.look.props ?? color?.mark;
    const colorSaid = colored?.look.said;
    const described = useItemDescription(colorSaid,
        colorMeta !== undefined && issueOf(colorMeta) !== undefined ? { "aria-describedby": `${issuePrefix}-${colorC}` } : undefined, colorSaid);
    return (
        <Box
            {...colorMark}
            css={color === undefined ? styles.row : [styles.row, wornColor.dim]}
            style={{ gridTemplateColumns: gridTemplate, height: `${rowPx}px`, ...colorMark?.style }}
            data-slot="row"
            data-row={r}
            data-row-id={id}
            data-selected={selected ? "" : undefined}
            data-ticked={ticked ? "" : undefined}
            data-draft={draft?.pending === true ? "" : undefined}
            data-conflict={draft?.conflicts?.whole === true ? "" : undefined}
            data-incomplete={draft?.incomplete === true ? "" : undefined}
            data-refused={refused}
            data-still={still ? "" : undefined}
            data-locked={rowLocked !== undefined ? "" : undefined}
            title={lockSays}
            role="row"
            aria-rowindex={props.ariaRowIndex}
            aria-selected={selC !== undefined || ticked}
        >
            {lead && (
                // The whole cell ticks, its box the checkbox a screen reader names; ⇧ held, it ticks the run from the box last
                // pressed (B5-11). A press brings the keyboard to the grid where it is not already; one that ticks its row puts
                // the ring on it (ruled 8 Dec 2026), and the box keeps the focus ring until the grid's next press elsewhere or key.
                <Box css={styles.cell} data-pick="" data-first="" role="gridcell" aria-colindex={1}
                    onMouseDown={row !== undefined ? keepKeyboard : undefined}
                    onClick={row !== undefined ? (event) => {
                        event.stopPropagation();
                        const card = event.currentTarget.closest<HTMLElement>("[data-sheet-card]");
                        if (card !== null && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
                        ticks.press(row.id, event.shiftKey);
                    } : undefined}>
                    {row !== undefined && (
                        // Out of the tab order, as every control in the grid is: the grid is one tab stop.
                        <chakra.button type="button" css={styles.tick} tabIndex={-1} role="checkbox" aria-checked={ticked}
                            aria-label={m.tickRow({ name, ticked })} title={m.tickRow({ name, ticked })} data-on={ticked ? "" : undefined}
                            data-focus={ringed ? "" : undefined}>
                            {ticked && <FontAwesomeIcon icon={faCheck} />}
                        </chakra.button>
                    )}
                </Box>
            )}
            {columns.list.map((meta, c) => {
                // A cell of the range (east-workspace#1915): every one but the anchor, which keeps the ring, wears its wash.
                const inRange = range !== undefined && c >= range.c0 && c <= range.c1;
                if (meta.fold !== undefined) {
                    // A folded group's stand-in (east-workspace#1844, A7): how many of the row's cells it stands for hold a
                    // value, wearing what any of them wears — each state once, with no mark of its own — and editing nothing.
                    const held = meta.fold.columns;
                    const count = row === undefined ? undefined
                        : m.foldCount({ filled: words.number(foldFilled(meta.fold, row)), total: words.number(held.length) });
                    const unsaved = held.filter((each) => changes?.dirty.has(each.key) === true).length;
                    const needed = held.filter(requiredAt);
                    const outside = held.filter((each) => draft?.bounds?.has(each.key) === true);
                    const conflicts = conflictsAmongAt(held, draft);
                    const holds = [
                        ...(unsaved > 0 ? [m.foldUnsaved({ count: words.number(unsaved) })] : []),
                        ...(outside.length > 0 ? [m.foldOutside({ headers: outside.map((each) => each.header) })] : []),
                        ...(needed.length > 0 ? [m.foldRequired({ headers: needed.map((each) => each.header) })] : []),
                        ...(conflicts > 0 ? [m.foldConflicts({ n: conflicts, count: words.number(conflicts) })] : []),
                    ];
                    return (
                        <Box
                            key={meta.key}
                            css={styles.cell}
                            data-slot="cell"
                            data-key={meta.key}
                            data-fold={meta.fold.id}
                            data-active={selC === c ? "" : undefined}
                            data-dirty={unsaved > 0 ? "" : undefined}
                            data-required={needed.length > 0 ? "" : undefined}
                            data-bounds={outside.length > 0 ? "" : undefined}
                            data-first={!lead && c === 0 ? "" : undefined}
                            data-last={c === last ? "" : undefined}
                            data-pinned={pinned && c === 0 ? "" : undefined}
                            data-align="center"
                            data-conflict={conflicts > 0 ? "" : undefined}
                            data-in-range={inRange ? "" : undefined}
                            title={count === undefined ? undefined : m.foldTitle({ group: meta.header, count, holds })}
                            aria-readonly
                            role="gridcell"
                            id={`${idPrefix}-${r}-${c}`}
                            aria-colindex={c + (lead ? 2 : 1)}
                            aria-selected={selC === c || inRange}
                            onMouseDown={(event) => props.onCellDown(r, c, event)}
                            onDoubleClick={() => props.onCellDouble(r, c)}
                            onMouseEnter={() => props.onCellEnter(r, c)}
                        >
                            {inRange && selC !== c && <Box as="span" css={styles.rangeWash} data-slot="rangeWash" aria-hidden="true" />}
                            {count}
                        </Box>
                    );
                }
                const cell = row?.cells.get(meta.key);
                const editing = editor?.c === c;
                const mark = markOf(meta, row?.cells);
                const locked = rowLocked !== undefined || mark?.lock === true;
                const editable = editableAt(meta);
                const required = requiredAt(meta);
                const variantIncomplete = variantSubcellIsBlank(variantKindOf(meta), cell);
                // A number its field's bounds don't hold (#1585), whatever row holds it: washed as a missing field is, saying the bound.
                const bounded = draft?.bounds?.has(meta.key) === true;
                const invalidText = invalidOf(meta);
                const issue = issueOf(meta);
                const issueId = `${issuePrefix}-${c}`;
                const detail = row !== undefined ? cellDetail(meta, row.cells, words) : undefined;
                const member = namesMember(meta) && cell?.type === "String" ? resolveMember(registers, meta.register, cell.value) : undefined;
                const actualCell = meta.kind === "date" && meta.actual !== undefined ? row?.cells.get(meta.actual) : undefined;
                const when = meta.kind === "date" && meta.level !== undefined && row !== undefined
                    ? { level: meta.level(row.cells), actual: actualCell?.type === "DateTime" ? actualCell.value : undefined }
                    : undefined;
                // An action cell (#1475): its state, its summary and the controls of what it offers, over the Sheet's host.
                const action = meta.kind === "action" && props.actions !== undefined && row !== undefined ? actionColumnOf(meta) : undefined;
                const summary = action !== undefined ? row?.cells.get(action.summary) : undefined;
                // A Record kind's cell, and what it says on hover; a Sheet kind's is the Sheet's (C11).
                const view = row === undefined || required ? undefined
                    : recordCell({ styles, press, name, keys: rowKeys, meta, row, cell, registers, changes, time, words, chip: chips.get(meta.key), density });
                // A mark's words: in an empty cell in its place — but an action cell's, whose state draws whatever it holds — else
                // after the value; a lock's as the Tag either way.
                const alone = mark !== undefined && action === undefined && cellIsBlank(cell);
                // The colour the row shows here, where this is the cell it shows in.
                const shows = c === colorC ? colored : undefined;
                const painted = shows?.fills === true;
                const marked = mark === undefined || (mark.words === "" && !locked) ? null
                    : locked ? <Box as="span" css={styles.lock} data-slot="lock" data-alone={alone ? "" : undefined} data-item-ground={painted ? "" : undefined}>{mark.words}</Box>
                        : <Box as="span" css={alone ? styles.absent : styles.note} data-slot="note" data-alone={alone ? "" : undefined}>{mark.words}</Box>;
                // A conflict not yet chosen says so on hover, as the Issues list words it (east-workspace#1915, B3): a ring that
                // says nothing of itself reads as a fault. An issue of the cell's own, which typing mends, speaks first.
                const conflicted = conflictedAt(meta, draft);
                const said = required ? m.required({ header: meta.header })
                    : issue ?? (conflicted ? issueText(SESSION_TEXT.conflict, words) : view?.title ?? detail?.title);
                const held = places[c];
                // A required cell's one issue is that it is empty: it says so in the Record's words. A mark's words follow, then
                // on a line of their own the colour's.
                const ownTitle = mark === undefined ? said : m.marked({ text: said, words: mark.words, lock: locked });
                return (
                    <Box
                        key={meta.key}
                        css={painted ? [styles.cell, wornColor.cell] : styles.cell}
                        style={held?.style}
                        data-slot="cell"
                        data-item-color={painted ? shows.look.props["data-item-color"] : undefined}
                        data-key={meta.key}
                        data-kind={meta.kind}
                        data-active={selC === c && !editing ? "" : undefined}
                        data-steps={editable && !owned && stepsInPlace(meta) ? "" : undefined}
                        data-dirty={changes?.dirty.has(meta.key) === true ? "" : undefined}
                        data-required={required || variantIncomplete ? "" : undefined}
                        data-bounds={bounded ? "" : undefined}
                        data-invalid={invalidText !== undefined ? "" : undefined}
                        data-first={!lead && c === 0 ? "" : undefined}
                        data-last={c === last ? "" : undefined}
                        data-pinned={pinned && c === 0 ? "" : undefined}
                        data-held={held?.side}
                        data-held-edge={held?.edge}
                        data-align={alignOf(meta)}
                        data-still={still || locked ? "" : undefined}
                        data-locked={locked ? "" : undefined}
                        data-conflict={conflicted ? "" : undefined}
                        data-in-range={inRange ? "" : undefined}
                        title={shows?.look.said === undefined ? ownTitle : withColorWords(ownTitle ?? lockSays, shows.look.said)}
                        aria-invalid={issue !== undefined ? true : undefined}
                        aria-describedby={shows !== undefined ? described.describedBy : issue !== undefined ? issueId : undefined}
                        aria-readonly={locked ? true : undefined}
                        role="gridcell"
                        id={`${idPrefix}-${r}-${c}`}
                        aria-colindex={c + (lead ? 2 : 1)}
                        aria-selected={selC === c || inRange}
                        onMouseDown={(event) => props.onCellDown(r, c, event)}
                        onDoubleClick={() => props.onCellDouble(r, c)}
                        onMouseEnter={() => props.onCellEnter(r, c)}
                    >
                        {inRange && selC !== c && <Box as="span" css={styles.rangeWash} data-slot="rangeWash" aria-hidden="true" />}
                        {issue !== undefined && <Box as="span" css={sheetStyles.cellIssue} id={issueId}>{issue}</Box>}
                        {shows !== undefined && <ColorSwatch swatch={shows.swatch} place={sheetStyles.colorSwatch} />}
                        {alone ? null : (required && meta.kind !== "variant" && meta.kind !== "calculated") ? null : action !== undefined && props.actions !== undefined ? (
                            <ActionCellSlot host={props.actions} r={r} columnKey={meta.key} column={action} row={row} cell={cell}
                                summary={summary?.type === "String" ? summary.value : ""} selected={selC === c} />
                        ) : meta.kind === "variant" ? (
                            <VariantCell
                                styles={styles as unknown as Record<string, Record<string, unknown>>}
                                sheetStyles={sheetStyles}
                                meta={meta}
                                cell={cell}
                                rowBlank={row === undefined}
                                editable={editable && !owned}
                                row={row}
                                rowCells={row?.cells}
                                registers={registers}
                                driverKey={driverKey}
                                linkCtx={props.linkCtx}
                                wireCtx={cell?.type === "Variant" && cell.value.value.type === "Blob" ? props.wireCtxFor?.(r) : undefined}
                                renderRecordSubcell={row === undefined ? undefined : (subMeta, subCell) =>
                                    recordCell({ styles, press, name, keys: rowKeys, meta: subMeta, row, cell: subCell, registers, changes, time, words, chip: undefined, density })?.content}
                            />
                        ) : view !== undefined ? view.content : (
                            <SheetCellContent
                                styles={sheetStyles}
                                meta={meta}
                                cell={cell}
                                rowBlank={row === undefined}
                                unit={unitOf(meta, driverKey)}
                                member={member}
                                ghost={undefined}
                                link={meta.kind === "link" ? props.linkCtx(row, meta) : undefined}
                                when={when}
                                editable={editable && !owned}
                            />
                        )}
                        {marked}
                        {c === tagC && <RowSource room={styles["tagRoom"]} sourceId={props.sourceId} reason={rowLocked} says={lockSays} onColor={painted} />}
                        {editing && editor.node}
                        {shows !== undefined && described.words}
                    </Box>
                );
            })}
            {props.layer}
        </Box>
    );
});

/**
 * The coming value of a cell the fill handle's drag would write (east-workspace#1915): the cell as a row draws it — a
 * Record kind's its own, a Sheet kind's the Sheet's — from its row as the drag would leave it, at its cell's padding and
 * alignment, and with no state of the cell's own: no ring, no change, no mark. The grid's selection layer lays it over
 * the cell, muted.
 */
export const RecordFillPreview = memo(function RecordFillPreview(props: SheetFillPreviewProps) {
    const { styles: sheetStyles, row, column: meta, c, columns, registers, layout } = props;
    const { styles, density, press, rowKeys } = useRecordGrid();
    const words = useSheetWords();
    const time = useRecordTime();
    const chips = useMemo(() => chipWidths(columns, registers), [columns, registers]);
    const cell = row.cells.get(meta.key);
    const view = recordCell({ styles, press, name: nameOf(row, columns, rowKeys), keys: rowKeys, meta, row, cell, registers, changes: undefined, time, words, chip: chips.get(meta.key), density });
    const member = namesMember(meta) && cell?.type === "String" ? resolveMember(registers, meta.register, cell.value) : undefined;
    const actualCell = meta.kind === "date" && meta.actual !== undefined ? row.cells.get(meta.actual) : undefined;
    const when = meta.kind === "date" && meta.level !== undefined
        ? { level: meta.level(row.cells), actual: actualCell?.type === "DateTime" ? actualCell.value : undefined }
        : undefined;
    return (
        <Box css={styles.cell} data-slot="previewCell" data-key={meta.key} data-kind={meta.kind} data-align={alignOf(meta)}
            data-first={!layout.lead && c === 0 ? "" : undefined} data-last={c === columns.list.length - 1 ? "" : undefined}>
            {meta.kind === "variant" ? (
                <VariantCell styles={styles as unknown as Record<string, Record<string, unknown>>} sheetStyles={sheetStyles} meta={meta} cell={cell}
                    rowBlank={false} editable={false} row={row} rowCells={row.cells} registers={registers} driverKey={driverKeyOf(row, props.driverColumn)}
                    linkCtx={props.linkCtx} wireCtx={cell?.type === "Variant" && cell.value.value.type === "Blob" ? props.wireCtxFor?.(props.r) : undefined}
                    renderRecordSubcell={(subMeta, subCell) => recordCell({ styles, press, name: nameOf(row, columns, rowKeys), keys: rowKeys, meta: subMeta, row, cell: subCell, registers, changes: undefined, time, words, chip: undefined, density })?.content} />
            ) : view !== undefined ? view.content : (
                <SheetCellContent styles={sheetStyles} meta={meta} cell={cell} rowBlank={false} unit={unitOf(meta, driverKeyOf(row, props.driverColumn))}
                    member={member} ghost={undefined} link={meta.kind === "link" ? props.linkCtx(row, meta) : undefined} when={when} />
            )}
        </Box>
    );
});

/** One segment of the column groups' row: a group's columns, or a run of columns no labelled group holds. */
interface GroupSegment {
    /** The group's label; `undefined` for an unlabelled run, which draws no label and no rule. */
    label: string | undefined;
    /** How many tracks it spans. */
    span: number;
    /** The group's place among the groups; `-1` for columns in none. */
    at: number;
    /** A phone's pinned column's own, held at the left with it: it draws nothing. */
    pinned: boolean;
    /** Where its first track stands among the columns drawn: the select column's at `-1`, before the first. */
    from: number;
    /** The group's id among those a viewer may fold; `undefined` for a segment that folds nothing — no label, or no column but the title. */
    id: string | undefined;
    /** The end of the grid its columns are held at (east-workspace#1915): it is held with them; `undefined` for a segment that scrolls. */
    side: "start" | "end" | undefined;
    /** Where a held segment sticks, from its side, px: its first column's place at the start, its last's at the end. */
    offset: number;
    /** Its side's edge: the segment over the last column held at the start, and over the first held at the end. */
    edge: boolean;
}

/**
 * The column groups' row over the columns drawn (HD1): each group's run of
 * columns one segment, and the columns before, between and after them — the
 * select column with the first — segments with no label. A column a phone's
 * frame pins is a segment of its own, which draws nothing: the groups are
 * labelled over the window beside it. A folded group's stand-in stands under
 * the group of the columns it stands for (east-workspace#1844, A7-1). The
 * columns of a group held at an end of the grid are a segment of their own,
 * held with them under the group's label, and those of it that scroll another
 * (east-workspace#1915, B1-20); the select column is held with the columns
 * held at the start, in the first's segment where that has no label.
 *
 * @param columns - The columns drawn
 * @param groups - The column groups
 * @param ids - Each column a viewer may fold, by key, and the id of the group it folds with
 * @param lead - Whether the grid lays out its select column
 * @param pinned - Whether the first column is held at the left
 * @param held - Where the Sheet holds columns at the grid's ends; `undefined` while it holds none
 * @returns The segments, or `undefined` with no group, which draws no row
 */
function segmentsOf(
    columns: readonly SheetColumnMeta[], groups: RecordColumnGroups, ids: ReadonlyMap<string, string>, lead: boolean, pinned: boolean,
    held: SheetHeldLayout | undefined,
): GroupSegment[] | undefined {
    if (groups.length === 0) return undefined;
    // Each column's group by the rule the Columns pane lists them by.
    const groupOf = groupOfColumns(groups);
    const places = heldPlaces(held);
    const out: GroupSegment[] = [];
    const take = (at: number, from: number, id: string | undefined, side: "start" | "end" | undefined) => {
        const before = out[out.length - 1];
        if (before !== undefined && !before.pinned && before.at === at && before.side === side) {
            before.span += 1;
            // The title folds with no group: its group's id is its first other column's.
            if (before.label !== undefined) before.id ??= id;
            return;
        }
        const label = at < 0 ? undefined : groupLabelOf(groups[at]!);
        out.push({ label, span: 1, at, pinned: false, from, id: label === undefined ? undefined : id, side, offset: 0, edge: false });
    };
    if (lead) take(-1, -1, undefined, held !== undefined && held.start > 0 ? "start" : undefined);
    columns.forEach((meta, c) => {
        if (pinned && c === 0) out.push({ label: undefined, span: 1, at: -1, pinned: true, from: 0, id: undefined, side: undefined, offset: 0, edge: false });
        else take(groupOf.get(meta.fold?.columns[0]?.key ?? meta.key) ?? -1, c, meta.fold?.id ?? ids.get(meta.key), places[c]?.side);
    });
    if (held !== undefined) {
        for (const segment of out) {
            const end = segment.from + segment.span - 1;
            if (segment.side === "start") {
                // The select column's track stands before the first column: a segment that begins with it sticks at the grid's edge.
                segment.offset = segment.from < 0 ? 0 : held.offsets[segment.from]!;
                segment.edge = end === held.start - 1;
            } else if (segment.side === "end") {
                segment.offset = held.offsets[end]!;
                segment.edge = segment.from === columns.length - held.end;
            }
        }
    }
    return out;
}

/**
 * The header (GR4, HD1–HD4, SL1): the column groups' row, then the header
 * row, its select column's box ticking every row shown. The two stick
 * together over the rows; nothing sorts. The label of a group its page lets
 * fold folds the group and unfolds it, and a folded group's stand-in's header unfolds it
 * (east-workspace#1844, A7-3). The columns the grid holds at its ends are held
 * here as in the rows, their part of each group with them, and a group's
 * label stands over the part of its group in view (east-workspace#1915). The
 * grid's selection layer lies over the two, last (east-workspace#1915).
 */
export function RecordHeader({ columns, gridTemplate, layout, rowPx, rowIds, whole, columnWindow, frame, layer }: SheetHostHeaderProps) {
    const { styles, ticks, groups, layout: groupsLayout, folded, onFold } = useRecordGrid();
    const words = useSheetWords();
    const lead = layout.lead;
    const pinned = layout.pinPx > 0;
    useSyncExternalStore(ticks.subscribe, ticks.version);
    const n = ticks.count(rowIds);
    const all = rowIds.length > 0 && n === rowIds.length;
    const some = n > 0 && !all;
    const foldIds = useMemo(() => foldGroupOf(groupsLayout), [groupsLayout]);
    const held = layout.held;
    const places = heldPlaces(held);
    const segments = useMemo(() => segmentsOf(columns, groups, foldIds, lead, pinned, held), [columns, groups, foldIds, lead, pinned, held]);
    // Each group's label, placed over the part of its group in view as the grid scrolls sideways, or not drawn (B1-6).
    const groupRow = useRef<HTMLDivElement | null>(null);
    useGroupLabels(groupRow, frame, layout, segments);
    const last = columns.length - 1;
    // A phone's window among the columns drawn: the paged ones start past the pinned one.
    const shownFrom = columnWindow === undefined ? 0 : columnWindow.first + (pinned ? 1 : 0);
    return (
        // The pinned column's width: on a phone a group's label holds past it, over the group's columns in view.
        <Box css={styles.head} data-slot="head" data-phone={layout.phone ? "" : undefined} style={{ "--record-pin": `${layout.pinPx}px` } as CSSProperties}>
            {segments !== undefined && (
                // Out of what a screen reader reads, as it was before a label folded anything: the grid's rows are its header
                // row and its rows. A stand-in's header, a column header, and the Columns pane's Fold say a fold there.
                <Box ref={groupRow} css={styles.groupRow} style={{ gridTemplateColumns: gridTemplate }} data-slot="groupRow" aria-hidden="true">
                    {segments.map((segment, i) => {
                        // How much of the group the window shows: its label is no wider, so a long one holds clear of the
                        // pinned column as the window pages part of the group off (#1536).
                        const shown = columnWindow === undefined ? undefined
                            : Math.max(0, Math.min(segment.from + segment.span, shownFrom + columnWindow.inView) - Math.max(segment.from, shownFrom)) * columnWindow.slotPx;
                        const cut = shown === undefined ? undefined : { "--record-group-shown": `${shown}px` } as CSSProperties;
                        const id = segment.id;
                        const isFolded = id !== undefined && folded.has(id);
                        const span = `span ${segment.span}`;
                        return (
                            <Box key={i} css={styles.groupSeg} data-slot="groupSeg" data-pinned={segment.pinned ? "" : undefined}
                                style={segment.side === undefined ? { gridColumn: span } : { gridColumn: span, "--record-held": `${segment.offset}px` } as CSSProperties}
                                data-held={segment.side} data-held-edge={segment.edge ? segment.side : undefined}>
                                {/* A label's words are its one child: what is measured against the part of its group in view. */}
                                {segment.label !== undefined && (id === undefined ? (
                                    <Box css={styles.groupLabel} data-slot="groupLabel" title={segment.label} style={cut}><span>{segment.label}</span></Box>
                                ) : (
                                    // The label folds its group and unfolds it (A7-3): no tab stop, as no control in the grid is.
                                    <chakra.button type="button" css={styles.groupLabel} data-slot="groupLabel" data-fold-toggle="" data-folded={isFolded ? "" : undefined}
                                        tabIndex={-1} aria-expanded={!isFolded} aria-label={m.foldToggle({ group: segment.label, folded: isFolded })}
                                        title={m.foldToggle({ group: segment.label, folded: isFolded })} style={cut}
                                        onMouseDown={keepKeyboard} onClick={() => onFold(id, !isFolded)}>
                                        <span>
                                            {segment.label}
                                            {isFolded && <FontAwesomeIcon icon={faChevronRight} aria-hidden />}
                                        </span>
                                    </chakra.button>
                                ))}
                                <Box css={styles.groupRule} data-unlabelled={segment.label === undefined ? "" : undefined} />
                            </Box>
                        );
                    })}
                </Box>
            )}
            <Box css={styles.headerRow} style={{ gridTemplateColumns: gridTemplate, height: `${rowPx}px` }} data-slot="headerRow" role="row" aria-rowindex={1}>
                {lead && (
                    // While it draws its box, the whole cell ticks every row shown, or unticks them.
                    <Box css={styles.headerCell} data-tick="" data-first="" role="columnheader" aria-colindex={1}
                        onMouseDown={whole ? (event) => { event.preventDefault(); event.stopPropagation(); } : undefined}
                        onClick={whole ? () => { if (all) ticks.clear(); else ticks.set(rowIds); } : undefined}>
                        {whole && (
                            <chakra.button type="button" css={styles.tick} tabIndex={-1} role="checkbox" aria-checked={all ? true : some ? "mixed" : false}
                                aria-label={m.tickAll({ all })} title={m.tickAll({ all })} data-on={all ? "" : undefined} data-mixed={some ? "" : undefined}>
                                {all ? <FontAwesomeIcon icon={faCheck} /> : some ? <FontAwesomeIcon icon={faMinus} /> : null}
                            </chakra.button>
                        )}
                    </Box>
                )}
                {columns.map((meta, c) => {
                    const fold = meta.fold;
                    if (fold !== undefined) {
                        // A folded group's stand-in (A7-2, A7-3): the fold's icon and how many columns it stands for, a
                        // button that unfolds them.
                        const n = fold.columns.length;
                        const said = m.foldHeader({ group: meta.header, n, total: words.number(n) });
                        return (
                            <Box key={meta.key} css={styles.headerCell} data-slot="headerCell" data-key={meta.key} data-fold={fold.id}
                                data-first={!lead && c === 0 ? "" : undefined} data-last={c === last ? "" : undefined} data-pinned={pinned && c === 0 ? "" : undefined}
                                data-align="center" role="columnheader" aria-colindex={c + (lead ? 2 : 1)}>
                                <chakra.button type="button" css={styles.foldButton} data-slot="foldButton" tabIndex={-1} aria-expanded={false} aria-label={said} title={said}
                                    onMouseDown={keepKeyboard} onClick={() => onFold(fold.id, false)}>
                                    <FontAwesomeIcon icon={faUpRightAndDownLeftFromCenter} aria-hidden />
                                    <Box as="span" css={styles.headerLabel}>{words.number(n)}</Box>
                                </chakra.button>
                            </Box>
                        );
                    }
                    return (
                        // Each column's cell is a `headerCell`, as the Sheet's are: a key's move reads where its column is from it.
                        // An icon alone's header draws no words (east-workspace#1915, B4-5): its header names it still.
                        <Box key={meta.key} css={styles.headerCell} style={places[c]?.style} data-slot="headerCell" data-key={meta.key} data-kind={meta.kind}
                            data-first={!lead && c === 0 ? "" : undefined} data-last={c === last ? "" : undefined} data-pinned={pinned && c === 0 ? "" : undefined}
                            data-held={places[c]?.side} data-held-edge={places[c]?.edge} data-icon-only={iconOnly(meta) ? "" : undefined}
                            data-align={alignOf(meta)} role="columnheader" aria-colindex={c + (lead ? 2 : 1)} title={meta.header}
                            aria-label={iconOnly(meta) ? meta.header : undefined}>
                            {!iconOnly(meta) && <Box as="span" css={styles.headerLabel}>{meta.header}</Box>}
                        </Box>
                    );
                })}
            </Box>
            {layer}
        </Box>
    );
}

/** The empty state (EM1): the narrowing leaves no row to show — it says so, and clears the search, or the filters. */
export function RecordEmpty({ query, onClear }: SheetHostEmptyProps) {
    const { styles, noun } = useRecordGrid();
    return (
        <Box css={styles.empty} data-slot="empty" role="status">
            <Box as="span" css={styles.emptyMark} aria-hidden="true">×</Box>
            <Box as="span" css={styles.emptyTitle}>{m.emptyTitle({ nouns: noun.plural, query })}</Box>
            <chakra.button type="button" css={styles.emptyClear} data-slot="emptyClear" onClick={onClear}>
                <Box as="span" css={styles.emptyBox} aria-hidden="true">☐</Box>
                <Box as="span" css={styles.emptyLink}>{m.emptyClear({ query })}</Box>
            </chakra.button>
        </Box>
    );
}
