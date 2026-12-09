/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Record's Columns pane (east-workspace#1844, A6): the frame's start pane,
 * one tab, where a viewer hides columns from the grid and shows them again.
 *
 * - **The pane** — the shared Pick list's search band, its rows and its empty
 *   line, and the shared pane foot: the title's row, its eye on and held there;
 *   each column group's row — its chevron opening and closing it, its count, its
 *   eye a checkbox that is mixed while some of its columns show — with its
 *   columns under it; then the columns in no group, each eye a switch named
 *   `Show <its header>` whatever its state (A6-2 – A6-8). What each row lists
 *   and says is `columns-view.ts`'s. While a column is hidden the foot says how
 *   many, with Show all (A6-9). A hidden column holding a conflict still to
 *   choose or an issue carries a flag, and so does its group's row (A6-13).
 *   Before the eye of a group its page lets fold, its Fold, a button pressed
 *   while the group is folded: the grid then draws one stand-in for the
 *   group's columns shown, and the row counts them as `folded · 4`, its eye
 *   and its columns' rows as they were (east-workspace#1844, A7-3, A7-9). A
 *   group its page keeps unfolded (`foldable: false`) has no Fold. Before a column's eye — the
 *   title's too — its Hold (east-workspace#1915, B1-9, B1-17): a button
 *   pressed while the column is held at an end of the grid, shown on the row
 *   under the pointer or the focus and always while pressed, which opens a
 *   menu of three — hold at the left, hold at the right, let go — the one in
 *   force checked. A hold the frame is too narrow for stays pressed, hollow,
 *   `waits` beside it (B1-25), and the foot counts the holds that wait, after
 *   what it says is hidden.
 * - **The tab and the rail** — the tab counts the Record's columns, or
 *   `<shown> of <total>` while any is hidden (A6-6); collapsed, the rail counts
 *   those shown, says `<shown> of <total> shown` while any is hidden — then how
 *   many holds wait for a wider frame, while any does (B1-25) — and marks
 *   what the hidden columns hold: a conflict before an issue (A6-13).
 * - **The rail's chip** — while a column is hidden, a chip after the slices'
 *   on the toolbar's rail (`2 hidden`, and `· ≠ 1 conflict` or `· ⚠ 1 issue`
 *   for what the hidden columns hold): its press opens the pane, and its × or
 *   Delete shows every column again in one step (A6-9 – A6-11). It folds with the
 *   rail into Filters as one line, with the same ×. Its flag is read where it is
 *   drawn ({@link RecordOutOfSight}), so the rail is made again only as the
 *   count of hidden columns moves.
 * - **A phone** — the pane is a tab of the frame's strip before the
 *   inspector's, its detail `<shown> of <total>`, and its view the Sheet's
 *   phone list of columns (`../sheet/frame/phone-library.tsx`): every column
 *   under its group's row, the title's pinned and its eye held, a tap on a
 *   column going to it (A6-15). It draws no Hold: a phone's frame holds its
 *   pinned title alone (B1-11).
 *
 * @packageDocumentation
 */

import { createContext, memo, useCallback, useContext, useMemo, useState } from "react";
import { Box, chakra, Menu as ChakraMenu } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faCheck, faChevronDown, faChevronRight, faDownLeftAndUpRightToCenter, faEye, faEyeSlash, faNotEqual, faThumbtack, faTriangleExclamation,
    faUpRightAndDownLeftFromCenter,
} from "@fortawesome/free-solid-svg-icons";
import type { BuilderFrameDock, DockRailMark } from "@elaraai/east-ui-components";
import {
    FrameMenuLayer, PaneFoot, PaneFootHidden, PaneFootNote, PickEmpty, PickSearch, SliceFieldChip, useSlotStyles, type SliceChipFlag, type SliceRailExtra,
} from "@elaraai/east-ui-components/internal";
import { PhoneColumns, type PhoneColumn, type PhoneColumnRow } from "../sheet/frame/phone-library.js";
import type { SheetColumnMeta } from "../sheet/model.js";
import { NO_OUT_OF_SIGHT, type SheetOutOfSight, type SheetOutOfSightCount } from "../sheet/places.js";
import { useSheetWords } from "../sheet/words.js";
import { COLUMNS_OPEN_MOST, columnsView, type ColumnsGroupRow, type ColumnsHeld, type ColumnsHoldSide, type ColumnsLayout } from "./columns-view.js";
import { recordMessages as rm } from "./messages.js";

/** The pane open: the Library's 272px, as the Sheet's library pane is. */
const COLUMNS_SIZE = "272px";

/** The pane's one tab, by key: its row's and a phone's strip's. */
const COLUMNS_TAB = "columns";

/** The rail's chip's kind among the rail's affordances: no field's. */
export const COLUMNS_HIDDEN_KIND = "record:columns-hidden";

/** No group turned over. */
const NONE_TURNED: ReadonlySet<string> = new Set();

/** The value of the line of Hold's menu that lets a column go: neither end's. */
const HOLD_FREE = "free";

/** Where Hold's menu hangs (B1): bottom-start, 8px under its button. */
const HOLD_MENU_PLACE = { placement: "bottom-start", gutter: 8 } as const;

/**
 * What falls only in columns the Record's grid leaves out — its viewer hides them — read where the hidden columns'
 * chip is drawn (A6-13): in the toolbar's row, the rail's editor and a phone's Filters view.
 */
export const RecordOutOfSight = createContext<SheetOutOfSight>(NO_OUT_OF_SIGHT);

/** What the Record's frame draws its Columns pane from: the pane's parts, the columns hidden, the groups folded and the ways to change them. */
export interface RecordColumnsKeep {
    /** The pane's parts. */
    readonly layout: ColumnsLayout;
    /** The columns hidden, by key: those a viewer may hide, and none where that would leave none shown. */
    readonly hidden: ReadonlySet<string>;
    /** Presses an eye over some columns, by key: a column's own, or what a group's row acts on. */
    readonly onEye: (keys: readonly string[]) => void;
    /** Shows every column again, in one step. */
    readonly onShowAll: () => void;
    /** The groups folded, by id (east-workspace#1844, A7). */
    readonly folded: ReadonlySet<string>;
    /** Folds a group, or unfolds it, by its id. */
    readonly onFold: (id: string, fold: boolean) => void;
    /** The columns held at each end of the grid, by key (east-workspace#1915, B1): the page's, as its viewer changed them. */
    readonly held: ColumnsHeld;
    /** Holds a column at an end, or — given none — lets it go, by its key. */
    readonly onHold: (key: string, side: ColumnsHoldSide | undefined) => void;
}

/**
 * What a flag says of what some hidden columns hold: a conflict still to choose before an issue, as the chip says one.
 *
 * @param count - Their conflicts and issues; `undefined` for none
 * @param number - The locale's way to print a count
 * @returns The flag's mark and words; `undefined` for nothing
 */
function flagOf(count: SheetOutOfSightCount | undefined, number: (n: number) => string): SliceChipFlag | undefined {
    if (count === undefined) return undefined;
    if (count.conflicts > 0) return { icon: faNotEqual, text: rm.columnsHiddenConflicts({ n: count.conflicts, count: number(count.conflicts) }) };
    if (count.issues > 0) return { icon: faTriangleExclamation, text: rm.columnsHiddenIssues({ n: count.issues, count: number(count.issues) }) };
    return undefined;
}

/**
 * What a group's row counts (A6-6): its matches while a search is on, else how many of its columns show — `hidden`
 * while none does, and `folded` with how many its stand-in stands for while it is folded (A7-9).
 *
 * @param row - The group's row
 * @param number - The locale's way to print a count
 * @returns Its count, in words
 */
function groupCount(row: ColumnsGroupRow, number: (n: number) => string): string {
    const total = number(row.group.columns.length);
    if (row.matches !== undefined) return rm.columnsGroupMatches({ matches: number(row.matches), total });
    if (row.shown === 0) return rm.columnsGroupHidden({ total });
    if (row.folded) return rm.columnsGroupFolded({ total: number(row.shown) });
    return rm.columnsGroupCount({ shown: number(row.shown), total });
}

/**
 * The turns that open every group: a phone lists every column under its group's row, and closes none (A6-15).
 *
 * @param layout - The pane's parts
 * @returns The groups that start closed, by id
 */
function everyOpen(layout: ColumnsLayout): ReadonlySet<string> {
    return new Set(layout.groups.filter((group) => group.columns.length > COLUMNS_OPEN_MOST).map((group) => group.id));
}

/** The flag a row carries for what its hidden columns hold: its mark, named in words. */
function ColumnsFlag({ flag }: { flag: SliceChipFlag }) {
    const pick = useSlotStyles("pickPanel", { surface: "editor" });
    return (
        <Box as="span" css={pick.flag} role="img" aria-label={flag.text} title={flag.text} data-record-columns-flag="">
            <FontAwesomeIcon icon={flag.icon} aria-hidden />
        </Box>
    );
}

/** Props of {@link ColumnHold}. */
interface ColumnHoldProps {
    /** The column's key. */
    readonly column: string;
    /** Its header. */
    readonly name: string;
    /** The end of the grid it is held at; `undefined` where it is held at neither. */
    readonly held: ColumnsHoldSide | undefined;
    /** Whether its hold waits: set, and not in force at the frame's width. */
    readonly waiting: boolean;
    /** Holds a column at an end, or — given none — lets it go, by its key. */
    readonly onHold: (key: string, side: ColumnsHoldSide | undefined) => void;
}

/**
 * A column's Hold in the pane (east-workspace#1915, B1-9, B1-17, B1-25): a button pressed while the column is held at
 * either end, which opens a menu of three radio lines — hold at the left, hold at the right, let go — the one in force
 * checked; a hold that waits is hollow, `waits` before it. The word and the button are its row's own children: the
 * Pick panel's recipe shows a quiet control on the row under the pointer or the focus, and always while pressed or open.
 */
const ColumnHold = memo(function ColumnHold({ column, name, held, waiting, onHold }: ColumnHoldProps) {
    const pick = useSlotStyles("pickPanel", { surface: "editor" });
    const menu = useSlotStyles("menu");
    const [open, setOpen] = useState(false);
    const waits = waiting && held !== undefined;
    const label = held === undefined ? rm.holdColumn({ name }) : waits ? rm.heldWaiting({ name, side: held }) : rm.heldColumn({ name, side: held });
    const chosen = held ?? HOLD_FREE;
    const lines: readonly (readonly [string, string])[] = [["start", rm.holdAtLeft()], ["end", rm.holdAtRight()], [HOLD_FREE, rm.holdLetGo()]];
    return (
        <>
            {waits && <Box as="span" css={pick.count} data-record-columns-waits="">{rm.holdWaits()}</Box>}
            <ChakraMenu.Root open={open} onOpenChange={(d) => setOpen(d.open)} positioning={HOLD_MENU_PLACE}>
                <ChakraMenu.Trigger asChild>
                    <chakra.button type="button" css={pick.control} aria-pressed={held !== undefined} aria-label={label} title={label}
                        data-quiet="" data-waiting={waits ? "" : undefined} data-record-columns-hold={held ?? ""}>
                        <FontAwesomeIcon icon={faThumbtack} aria-hidden />
                    </chakra.button>
                </ChakraMenu.Trigger>
                <FrameMenuLayer label={rm.holdColumn({ name })} data-record-columns-hold-menu="">
                    <ChakraMenu.RadioItemGroup value={chosen}
                        onValueChange={(d) => onHold(column, d.value === "start" ? "start" : d.value === "end" ? "end" : undefined)}>
                        {lines.map(([value, words]) => (
                            <ChakraMenu.RadioItem key={value} value={value} closeOnSelect>
                                <Box as="span" css={menu.itemIndicator}>{value === chosen && <FontAwesomeIcon icon={faCheck} />}</Box>
                                {words}
                            </ChakraMenu.RadioItem>
                        ))}
                    </ChakraMenu.RadioItemGroup>
                </FrameMenuLayer>
            </ChakraMenu.Root>
        </>
    );
});

/** The groups turned over from where they start: at rest, and under the search as it stands — its own, a new query none. */
interface Turns {
    readonly rest: ReadonlySet<string>;
    /** The search the turns under it were made in, trimmed and in lower case. */
    readonly query: string;
    readonly searched: ReadonlySet<string>;
}

const NO_TURNS: Turns = { rest: NONE_TURNED, query: "", searched: NONE_TURNED };

/** Props of {@link RecordColumns}. */
export interface RecordColumnsProps {
    /** The pane's parts, the columns hidden and the ways to change them. */
    readonly columns: RecordColumnsKeep;
    /** What falls only in columns the grid leaves out. */
    readonly outOfSight: SheetOutOfSight;
    /** The column a phone pins, by key: the title's. */
    readonly pin: string | undefined;
    /** The columns whose holds wait for a wider frame, by key, as the grid says them. */
    readonly waiting: readonly string[];
}

/**
 * The pane's body — see the module docs.
 *
 * @param props - The pane's parts and the columns hidden, what falls out of sight, the column a phone pins and the holds that wait
 * @returns The list, or on a phone the Sheet's phone list of columns
 */
export function RecordColumns({ columns, outOfSight, pin, waiting }: RecordColumnsProps) {
    const { layout, hidden, onEye, onShowAll, folded, onFold, held, onHold } = columns;
    const words = useSheetWords();
    const number = useCallback((n: number) => words.number(n), [words]);
    const styles = useSlotStyles("record");
    const pick = useSlotStyles("pickPanel", { surface: "editor" });
    // The search finds rows of the pane alone: nothing to keep, and never the grid's.
    const [query, setQuery] = useState("");
    const [turns, setTurns] = useState<Turns>(NO_TURNS);
    const q = query.trim().toLowerCase();
    const turned = q === "" ? turns.rest : turns.query === q ? turns.searched : NONE_TURNED;
    const view = useMemo(() => columnsView(layout, { hidden, folded, query, turned, outOfSight, held, waiting }),
        [layout, hidden, folded, query, turned, outOfSight, held, waiting]);
    const turn = useCallback((id: string) => {
        const flip = (set: ReadonlySet<string>) => {
            const next = new Set(set);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        };
        setTurns((was) => (q === "" ? { ...was, rest: flip(was.rest) } : { ...was, query: q, searched: flip(was.query === q ? was.searched : NONE_TURNED) }));
    }, [q]);

    // A phone's list: every column under its group's row, as the pane's rows say them with every group open.
    const kind = useCallback((meta: SheetColumnMeta) => words.m.columnKind({ kind: meta.kind }), [words]);
    const phoneRows = useMemo((): PhoneColumnRow[] => columnsView(layout, { hidden, folded, query: "", turned: everyOpen(layout), outOfSight, held, waiting }).rows.map((row): PhoneColumnRow => {
        if (row.role === "title") {
            return { role: "column", key: row.meta.key, header: row.meta.header, kind: kind(row.meta), hidden: false, eye: rm.columnsPinStays({ label: row.meta.header }), stays: true };
        }
        if (row.role === "group") {
            return { role: "group", id: row.group.id, label: row.group.label, count: groupCount(row, number), eye: row.eye, name: rm.columnsEye({ label: row.group.label }), stays: row.locked };
        }
        const column: PhoneColumn = { role: "column", key: row.meta.key, header: row.meta.header, kind: kind(row.meta), hidden: !row.on, eye: rm.columnsEye({ label: row.meta.header }), stays: row.locked };
        return column;
    }), [layout, hidden, folded, outOfSight, held, waiting, kind, number]);
    const onColumn = useCallback((key: string) => onEye([key]), [onEye]);
    const onGroup = useCallback((id: string) => {
        const group = layout.groups.find((each) => each.id === id);
        if (group !== undefined) onEye(group.columns.map((meta) => meta.key));
    }, [layout, onEye]);
    const hiddenNote = rm.columnsFoot({ count: number(view.hidden) });
    const waitNote = rm.holdsWaitRail({ n: view.waiting, count: number(view.waiting) });

    return (
        <PhoneColumns columns={phoneRows} pin={pin} onToggle={onColumn} onToggleGroup={onGroup} switches>
            <Box css={styles.columnsPane} data-record-columns="">
                <PickSearch query={query} onQuery={setQuery} label={rm.columnsSearch()} surface="editor" />
                <Box css={styles.columnsList} data-record-columns-list="">
                    {view.searching && view.rows.length === 0 && <PickEmpty surface="editor">{rm.columnsNoMatch({ query: query.trim() })}</PickEmpty>}
                    {view.rows.map((row) => {
                        if (row.role === "title") {
                            const label = row.meta.header;
                            return (
                                <Box key={`title:${row.meta.key}`} css={pick.row} data-on="true" data-record-columns-row={row.meta.key} data-record-columns-title="">
                                    <Box as="span" css={pick.kind} />
                                    <Box as="span" css={pick.text}><Box as="span" css={pick.label}>{label}</Box></Box>
                                    <ColumnHold column={row.meta.key} name={label} held={row.held} waiting={row.waiting} onHold={onHold} />
                                    {/* Nothing hides the title (A6-4): its eye on, and held there. */}
                                    <chakra.button type="button" css={pick.eye} role="switch" aria-checked="true" aria-disabled="true"
                                        aria-label={rm.columnsEye({ label })} title={rm.columnsEye({ label })} data-record-columns-eye="">
                                        <FontAwesomeIcon icon={faEye} aria-hidden />
                                    </chakra.button>
                                </Box>
                            );
                        }
                        if (row.role === "group") {
                            const { group, open, eye, acts, locked } = row;
                            const flag = flagOf(row.flag, number);
                            const fold = rm.foldToggle({ group: group.label, folded: row.folded });
                            return (
                                <Box key={`group:${group.id}`} css={pick.row} data-group="" data-on={eye === "off" ? "false" : "true"} data-record-columns-group={group.id}>
                                    <chakra.button type="button" css={pick.disclosure} aria-expanded={open} onClick={() => turn(group.id)}>
                                        <Box as="span" css={pick.kind}><FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} aria-hidden /></Box>
                                        <Box as="span" css={pick.text}><Box as="span" css={pick.label}>{group.label}</Box></Box>
                                    </chakra.button>
                                    {flag !== undefined && <ColumnsFlag flag={flag} />}
                                    <Box as="span" css={pick.count} data-record-columns-count="">{groupCount(row, number)}</Box>
                                    {/* Fold, before the eye (A7-3): pressed while the group is folded, whatever of it shows — on a group
                                        its page lets fold. */}
                                    {group.foldable && (
                                        <chakra.button type="button" css={pick.control} aria-pressed={row.folded} aria-label={fold} title={fold}
                                            data-record-columns-fold="" onClick={() => onFold(group.id, !row.folded)}>
                                            <FontAwesomeIcon icon={row.folded ? faUpRightAndDownLeftFromCenter : faDownLeftAndUpRightToCenter} aria-hidden />
                                        </chakra.button>
                                    )}
                                    {/* A checkbox, which says mixed: a switch has no third state (A6-3). */}
                                    <chakra.button type="button" css={pick.eye} role="checkbox" aria-checked={eye === "mixed" ? "mixed" : eye === "on"}
                                        aria-disabled={locked ? true : undefined} aria-label={rm.columnsEye({ label: group.label })} title={rm.columnsEye({ label: group.label })}
                                        data-record-columns-eye="" onClick={() => { if (!locked) onEye(acts); }}>
                                        <FontAwesomeIcon icon={eye === "off" ? faEyeSlash : faEye} aria-hidden />
                                    </chakra.button>
                                </Box>
                            );
                        }
                        const { meta, on, locked, grouped } = row;
                        const flag = flagOf(row.flag, number);
                        return (
                            <Box key={`column:${meta.key}`} css={pick.row} data-on={on ? "true" : "false"} data-record-columns-row={meta.key} data-grouped={grouped ? "" : undefined}>
                                <Box as="span" css={pick.kind} />
                                <Box as="span" css={pick.text}><Box as="span" css={pick.label}>{meta.header}</Box></Box>
                                {flag !== undefined && <ColumnsFlag flag={flag} />}
                                {/* Hold, before the eye (B1-9): pressed while the column is held at an end, whatever shows of it. */}
                                <ColumnHold column={meta.key} name={meta.header} held={row.held} waiting={row.waiting} onHold={onHold} />
                                <chakra.button type="button" css={pick.eye} role="switch" aria-checked={on} aria-disabled={locked ? true : undefined}
                                    aria-label={rm.columnsEye({ label: meta.header })} title={rm.columnsEye({ label: meta.header })} data-record-columns-eye=""
                                    onClick={() => { if (!locked) onEye([meta.key]); }}>
                                    <FontAwesomeIcon icon={on ? faEye : faEyeSlash} aria-hidden />
                                </chakra.button>
                            </Box>
                        );
                    })}
                </Box>
                {/* What is hidden, with Show all (A6-9), and how many holds wait (B1-25): after it in their short form, else alone. */}
                {(view.hidden > 0 || view.waiting > 0) && (
                    <PaneFoot data-record-columns-foot="">
                        {view.hidden > 0
                            ? <PaneFootHidden note={view.waiting > 0 ? rm.columnsAndHolds({ columns: hiddenNote, holds: waitNote }) : hiddenNote}
                                action={rm.columnsShowAll()} onAction={onShowAll} title={rm.columnsShowAllTip()} />
                            : <PaneFootNote data-record-columns-holds="">{rm.holdsWait({ n: view.waiting, count: number(view.waiting) })}</PaneFootNote>}
                    </PaneFoot>
                )}
            </Box>
        </PhoneColumns>
    );
}

/**
 * The collapsed rail's mark for what the hidden columns hold (A6-13): a conflict still to choose before an issue.
 *
 * @param seen - What falls only in columns the grid leaves out
 * @param number - The locale's way to print a count
 * @returns The mark; `undefined` for nothing
 */
function markOf(seen: SheetOutOfSight, number: (n: number) => string): DockRailMark | undefined {
    if (seen.conflicts > 0) return { icon: "not-equal", tone: "warning", label: rm.columnsHiddenMark({ n: seen.conflicts, count: number(seen.conflicts), conflict: true }) };
    if (seen.issues > 0) return { icon: "triangle-exclamation", tone: "warning", label: rm.columnsHiddenMark({ n: seen.issues, count: number(seen.issues), conflict: false }) };
    return undefined;
}

/**
 * The Columns pane, as `BuilderFrame` draws it — see the module docs.
 *
 * @param columns - The pane's parts, the columns hidden and the ways to change them; `undefined` where the page draws no pane
 * @param outOfSight - What falls only in columns the grid leaves out
 * @param pin - The column a phone pins, by key: the title's
 * @param waiting - The columns whose holds wait for a wider frame, by key, as the grid says them
 * @returns The pane — 272px wide, collapsed at first, its collapse kept per viewer — or `undefined`, no pane
 */
export function useRecordColumnsPane(
    columns: RecordColumnsKeep | undefined, outOfSight: SheetOutOfSight, pin: string | undefined, waiting: readonly string[],
): BuilderFrameDock | undefined {
    const words = useSheetWords();
    return useMemo((): BuilderFrameDock | undefined => {
        if (columns === undefined) return undefined;
        const number = (n: number) => words.number(n);
        const total = columns.layout.total;
        const off = columns.hidden.size;
        const shown = total - off;
        const shownOf = rm.columnsShown({ shown: number(shown), total: number(total) });
        const label = rm.columnsTab();
        // The rail's line under its label: what shows of the columns while any is hidden, then the holds that wait (B1-25).
        const shownDetail = off === 0 ? undefined : rm.columnsRailDetail({ shown: number(shown), total: number(total) });
        const waitDetail = waiting.length === 0 ? undefined : rm.holdsWaitRail({ n: waiting.length, count: number(waiting.length) });
        return {
            label,
            icon: "table-columns",
            size: COLUMNS_SIZE,
            defaultCollapsed: true,
            persist: "local",
            tabs: [{ key: COLUMNS_TAB, label, count: off === 0 ? total : shownOf, body: <RecordColumns columns={columns} outOfSight={outOfSight} pin={pin} waiting={waiting} /> }],
            // Its one tab, always the open one: named, so a phone's strip tab reads selected while its view is open, and a
            // press on it there closes the view (the frame's strip compares the open tab with its own).
            tab: COLUMNS_TAB,
            badge: shown,
            detail: shownDetail === undefined || waitDetail === undefined ? shownDetail ?? waitDetail : rm.columnsAndHolds({ columns: shownDetail, holds: waitDetail }),
            mark: markOf(outOfSight, number),
            phoneTabs: [{ key: COLUMNS_TAB, label, icon: "table-columns", detail: shownOf }],
        };
    }, [columns, outOfSight, pin, waiting, words]);
}

/** Props of {@link ColumnsHiddenChip}. */
interface ColumnsHiddenChipProps {
    /** How many columns are hidden. */
    readonly n: number;
    /** Closes the rail's editor, or the phone's Filters view, the chip is a line of; `undefined` in the toolbar's row. */
    readonly close: (() => void) | undefined;
    /** Shows every column again, in one step. */
    readonly onShowAll: () => void;
    /** Opens the Columns pane. */
    readonly onOpen: () => void;
}

/** The rail's chip while columns are hidden — see the module docs. */
function ColumnsHiddenChip({ n, close, onShowAll, onOpen }: ColumnsHiddenChipProps) {
    const words = useSheetWords();
    const seen = useContext(RecordOutOfSight);
    const count = words.number(n);
    const flag = flagOf(seen, (k) => words.number(k));
    return (
        <SliceFieldChip label={rm.columnsHiddenChip({ count })} active={false} flag={flag} removeLabel={rm.columnsShowAllTip()} onRemove={onShowAll}
            aria-label={rm.columnsHiddenChipName({ n, count, flag: flag?.text })} data-record-columns-chip=""
            onClick={() => {
                close?.();
                onOpen();
            }} />
    );
}

/**
 * The rail's chip while columns are hidden (A6-9 – A6-11): one of the rail's extras, after the slices', narrowing
 * nothing — so no Filters count holds it.
 *
 * @param n - How many columns are hidden
 * @param count - The same, as the locale prints it
 * @param onShowAll - Shows every column again, in one step
 * @param onOpen - Opens the Columns pane
 * @returns The rail's extra
 */
export function columnsHiddenExtra(n: number, count: string, onShowAll: () => void, onOpen: () => void): SliceRailExtra {
    return {
        descriptor: { kind: COLUMNS_HIDDEN_KIND, icon: faEyeSlash, label: rm.columnsTab(), text: rm.columnsHiddenChip({ count }), active: false },
        chip: (close) => <ColumnsHiddenChip n={n} close={close} onShowAll={onShowAll} onOpen={onOpen} />,
    };
}
