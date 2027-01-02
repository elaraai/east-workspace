/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by on a Sheet and a Record (east-workspace#2172): the shared layer
 * over the sheet's kinds of row, where each kind shows what is on, and each
 * row's colour, read as the grid comes to draw it.
 *
 * A grouped sheet has two kinds of row, its groups and their lines, each
 * listing its own colourings, the groups' first; a loose row is a line's kind.
 * A flat sheet's rows are one kind, and so are a Record's. The record files a
 * grouped sheet's groups, so its lines' colourings ask nothing of the slice.
 *
 * **What a row answers** is asked of the sheet's `colorsOf`, over the entry it
 * was read with, or over its draft once it has one — the draft the row is drawn
 * from, so a colour never stands beside another's words (`drawn-drafts.ts`).
 * Where a draft can't answer a colouring yet, a function of a row not yet
 * whole, the row keeps the last colour it had of it: the one of the row as it
 * last was whole, whether or not it was coloured then. A row that never was has
 * none until it is.
 *
 * **Loaded again with its page**, a row not yet saved keeps its words, and what
 * they were of is known no more ({@link readBackRow}): until it is whole it is
 * coloured by the fields its words say, and by a function only while every word
 * of it is still its stored entry's; and where nothing known goes with its
 * words it has no colour, until it is drawn from its own draft again.
 *
 * **Who steps back** while the legend holds a colour up: every row of its kind
 * by its own; where the groups alone list the colouring, a group's lines with
 * the group, and a loose row with every other; where the lines alone do, the
 * lines, and no group.
 *
 * Each row is handed one object for as long as its colour holds, so a colour
 * that moves draws again the rows it is of, and no other.
 *
 * **On a phone**, whose frame shows its columns a few at a time, the rows'
 * colour goes with the window: in its own column while that is in view, else
 * before the first words that are (`colors.ts`).
 *
 * @packageDocumentation
 */

import { useMemo, useState, type CSSProperties } from "react";
import { decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Sheet, type SheetReadFromType } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined, useDataStable } from "@elaraai/east-ui-components";
import { baselineOf } from "@elaraai/east-ui-components/internal";
import type { ItemColors, ItemLook } from "../shared/color/look.js";
import { useColorBy, type ColorBy } from "../shared/color/use-color-by.js";
import { COLOR_SWATCH_PX, groupColorPlace, rowColorPlace, sameColorPlace, type SheetColorPlace, type SheetColorWindow, type SheetRowColor } from "./colors.js";
import { storedRow, type DrawnRow, type DrawnRows } from "./drawn-drafts.js";
import { useWindowFirst } from "./Pager.js";
import { NULL_CELL, type LineGroup, type SheetColumnIndex, type SheetGroupIndex } from "./model.js";
import type { SheetHost } from "./parts.js";
import type { EntryVersion } from "./transactions.js";
import type { SheetDecode } from "./use-decode.js";
import type { SheetEditingResult } from "./use-editing.js";
import type { SheetSession } from "./use-session.js";
import type { SheetCellValue, SheetRootValue, SheetRowValue } from "./values.js";

/** The kinds of a sheet's rows, by names no source of a slice has: its groups, and its rows — a grouped sheet's lines and loose rows. */
const GROUPS = "$groups", ROWS = "$rows";

/** The slice's source whose record files the sheet's own entries. */
const SOURCE = "rows";

const cellEqual = equalFor(Sheet.Types.Cell);
const encodeWire = encodeBeast2For(Sheet.Types.Row);

/** What is on for one kind of a sheet's rows. */
interface KindOn {
    readonly key: string;
    readonly place: SheetColorPlace;
}

/** Colour by over a sheet's kinds of row, and where each shows what is on. */
export interface SheetColorBy {
    /** The shared layer's: the toolbar's item, the legend and the looks. */
    readonly by: ColorBy;
    /** What is on for the groups' own rows; `undefined` while nothing is, or where they list no such colouring. */
    readonly groups: KindOn | undefined;
    /** What is on for the rows, a grouped sheet's lines and loose rows. */
    readonly rows: KindOn | undefined;
    /** How much wider the gutter stands, for the swatches beside its numbers: 0 while none stands there. */
    readonly gutterPx: number;
}

/** A phone's columns, as its frame pages them (`use-decode.ts`). */
export interface SheetPhoneColumns {
    /** The element the rows scroll in, sideways too; `null` until it is laid out. */
    readonly frame: HTMLElement | null;
    /** A paged column's slot, px. */
    readonly slotPx: number;
    /** How many columns it pages, the Row column among them while it shows. */
    readonly paged: number;
    /** How many of them it shows at once. */
    readonly inView: number;
    /** Whether the first column drawn is pinned, in view wherever the window rests. */
    readonly pinned: boolean;
    /** Whether the Row column, which is no column drawn, leads the paged ones. */
    readonly rowNumbers: boolean;
}

/**
 * Follows the columns a phone's frame shows.
 *
 * @param phone - Its columns as it pages them; `undefined` follows nothing
 * @returns Their places among the columns drawn; `undefined` on any other frame, and on one not laid out yet
 */
function useColumnsInView(phone: SheetPhoneColumns | undefined): SheetColorWindow | undefined {
    const { frame = null, slotPx = 0, paged = 0, inView = 0, pinned = false, rowNumbers = false } = phone ?? {};
    const [first] = useWindowFirst(frame, slotPx, Math.max(0, paged - inView));
    return useMemo(() => {
        if (frame === null || slotPx <= 0) return undefined;
        const lead = pinned ? 1 : 0, skipped = rowNumbers ? 1 : 0;
        const shown = Array.from({ length: inView }, (_slot, i) => first + i - skipped).filter((i) => i >= 0 && i < paged - skipped).map((i) => i + lead);
        return pinned ? [0, ...shown] : shown;
    }, [frame, slotPx, paged, inView, pinned, rowNumbers, first]);
}

/**
 * Colour by over a sheet's kinds of row.
 *
 * @param value - The sheet's root: its colourings, its groups' and its slice
 * @param host - What the frame hands the parts: the colouring it starts with, and whether its colours are the app's alone
 * @param storageKey - The key the sheet keeps its view under
 * @param columns - The columns the grid draws
 * @param group - The groups' band, on a grouped sheet
 * @param numbered - Whether the grid draws its rows' numbers
 * @param phone - A phone's columns, as its frame pages them; `undefined` on any other frame
 * @returns The layer, and where each kind of row shows what is on
 */
export function useSheetColorBy(value: SheetRootValue, host: SheetHost, storageKey: string, columns: SheetColumnIndex, group: SheetGroupIndex | undefined, numbered: boolean,
    phone: SheetPhoneColumns | undefined): SheetColorBy {
    const declared = useMemo(() => getSomeorUndefined(value.group), [value.group]);
    const chrome = useMemo(() => getSomeorUndefined(value.slice), [value.slice]);
    // A grouped sheet's groups are the record's own entries; its lines stand in no source of the slice.
    const kinds = useMemo(() => (declared === undefined ? [{ key: ROWS, colorings: value.colorings, source: SOURCE }]
        : [{ key: GROUPS, colorings: declared.colorings, source: SOURCE }, { key: ROWS, colorings: value.colorings }]), [declared, value.colorings]);
    const by = useColorBy({ kinds, initialColor: host.initialColor ?? none, readOnly: host.colorReadOnly === true, chrome, storageKey });
    // Where each kind shows it goes with the rows' colours, never ahead of them.
    const on = by.colored ? by.on : undefined;
    const ofGroups = on?.at.get(GROUPS), ofRows = on?.at.get(ROWS);
    // The rows' goes with a phone's window, followed while a colouring of them is on: the same place for as long as it is
    // one, whichever columns beside it come into view.
    const view = useColumnsInView(ofRows === undefined ? undefined : phone);
    const rowsPlace = useDataStable(useMemo(() => (ofRows === undefined ? undefined : rowColorPlace(value.colorings[ofRows]!, columns, numbered, view)),
        [ofRows, value.colorings, columns, numbered, view]), sameColorPlace);
    // Apart from the layer itself, which its menu opening and closing makes again: the rows are drawn by these.
    const shows = useMemo((): Omit<SheetColorBy, "by"> => {
        const groups = ofGroups === undefined || declared === undefined || group === undefined ? undefined
            : { key: GROUPS, place: groupColorPlace(declared.colorings[ofGroups]!, declared, group.cells, columns, numbered) };
        const rows = rowsPlace === undefined ? undefined : { key: ROWS, place: rowsPlace };
        const beside = [groups, rows].some((kind) => kind !== undefined && kind.place.c === undefined);
        return { groups, rows, gutterPx: beside ? COLOR_SWATCH_PX : 0 };
    }, [ofGroups, declared, group, columns, numbered, rowsPlace]);
    return useMemo((): SheetColorBy => ({ by, ...shows }), [by, shows]);
}

/** What an entry answers: its own row, and each of a group's lines by its key. */
interface EntryAnswers {
    readonly row: ItemColors;
    readonly lines: ReadonlyMap<string, ItemColors>;
}

/** What one colouring answers of a row with no value of it. */
const NO_VALUE: ItemColors[number] = variant("Null", null);
/** An entry not read yet. */
const UNREAD: EntryAnswers = { row: [], lines: new Map() };

/**
 * Makes what reads a row back that was loaded again with its page: its draft
 * may hold another session's change that its words do not (`drawn-drafts.ts`),
 * so what it shows is read from the words themselves.
 *
 * - A cell the sheet only reads is no part of a gesture: one that says neither
 *   what the stored entry does, nor what the record would show of a whole draft,
 *   is another session's before its last change, and nothing known goes with it.
 * - A whole row's words are else its draft's: a gesture wrote each of them there.
 * - Those of one not whole are of its draft with its cells laid over it, as a
 *   gesture lays them: what a colouring by a field reads. It was last whole as
 *   its stored entry, where every cell of it but those that can't be read says
 *   what that entry does; else a colouring by a function has nothing to go by.
 *
 * @param value - The sheet's root: its columns, its groups' cells and its editing declaration
 * @param rowsDrawn - What the sheet remembers of its rows as they are drawn
 * @param project - An entry's row as the record would show its draft, where that is whole
 * @returns The row as it is drawn, remembered, from its entry's id, its version, the version its entry began from and
 *   the day the sheet shows; `undefined` where nothing known goes with its words
 */
function readBackRow(value: SheetRootValue, rowsDrawn: DrawnRows, project: SheetEditingResult["project"]): (id: string, version: EntryVersion, began: EntryVersion | undefined, day: Date) => DrawnRow | undefined {
    const { editing } = value;
    const draftType = fromEastTypeValue(editing.draftType);
    const [encodeDraft, decodeDraft] = [encodeBeast2For(draftType), decodeBeast2For(draftType)];
    // A column from data shows its cell over the draft as it is now, never the row's own.
    const fromData = new Set(value.columns.filter((column) => column.from.type === "some").map((column) => column.key));
    const columns = value.columns.filter((column) => !fromData.has(column.key));
    const band = value.group.type === "some" ? value.group.value.cells : columns;
    type Cells = SheetRowValue["cells"];
    const own = (cells: Cells): Cells => new Map([...cells].filter(([key]) => !fromData.has(key)));
    /** Whether a row says, in each cell asked of, what one of these does. */
    const says = (row: SheetRowValue, others: readonly SheetRowValue[], asked: (cell: SheetCellValue, editable: boolean) => boolean): boolean => {
        const same = (of: readonly { readonly key: string; readonly editable: boolean }[], cells: Cells, theirs: readonly (Cells | undefined)[]): boolean => of.every(({ key, editable }) => {
            const cell = cells.get(key) ?? NULL_CELL;
            return !asked(cell, editable) || theirs.some((one) => cellEqual(cell, one?.get(key) ?? NULL_CELL));
        });
        return same(row.band.type === "some" ? band : columns, row.cells, others.map(({ cells }) => cells))
            && row.lines.every((line, i) => same(columns, line.cells, others.map(({ lines }) => lines[i]?.cells)));
    };
    return (id, version, began, day) => {
        const { draft, wire } = version;
        if (draft === undefined || wire === undefined) return undefined;
        const held = { ...version, wire };
        // A row nobody saved holds no change but its own.
        if (began?.wire === undefined) return rowsDrawn.readBack(held, draft, undefined);
        const whole = project(id, draft, undefined);
        if (!says(wire, whole === undefined ? [began.wire] : [began.wire, whole], (_cell, editable) => !editable)) return undefined;
        if (whole !== undefined) return rowsDrawn.readBack(held, draft, undefined);
        const stored = wire.lines.length === began.wire.lines.length && says(wire, [began.wire], (cell) => cell.type !== "Invalid");
        const bytes = encodeWire({ ...wire, cells: own(wire.cells), lines: wire.lines.map((line) => ({ ...line, cells: own(line.cells) })) });
        let laid: Uint8Array;
        // An app's read of a column from data that throws over the row, which its cells say why of, tells nothing of it.
        try { laid = editing.decode(bytes, some(encodeDraft(draft)), some(bytes), day); } catch { return undefined; }
        return rowsDrawn.readBack(held, decodeDraft(laid), stored ? storedRow(began) : undefined);
    };
}

/** Each row's colour, as the grid draws it; `undefined` for a row that takes none and steps back for none. */
export interface SheetRowColors {
    /** A flat sheet's row, a loose one, or a Record's. */
    readonly row: (row: SheetRowValue) => SheetRowColor | undefined;
    /** A group's line. */
    readonly line: (line: LineGroup) => SheetRowColor | undefined;
    /** A group's own row. */
    readonly group: (row: SheetRowValue) => SheetRowColor | undefined;
    /** A line's sub rows, which take no colour and step back with it. */
    readonly sub: (line: LineGroup) => SheetRowColor | undefined;
}

/** No colouring is on. */
const NO_COLORS: SheetRowColors = { row: () => undefined, line: () => undefined, group: () => undefined, sub: () => undefined };

/**
 * Each row's colour (see the module docs).
 *
 * @param value - The sheet's root: what its rows answer by, and its editing declaration
 * @param sheetDecode - The columns, and Colour by over them
 * @param sheetSession - The rows, the entries they were read with, and their drafts
 * @returns The rows' colours: the same functions until what they read moves
 */
export function useSheetRowColors(value: SheetRootValue, sheetDecode: SheetDecode, sheetSession: SheetSession): SheetRowColors {
    const { colorBy } = sheetDecode;
    const { day, editingState, entryOf, sourcePositions, sourceRows } = sheetSession;
    const { session, layerDrafts, rowsDrawn, isDrafted, project } = editingState;
    const { colorsOf, editing } = value;
    const { groups, rows } = colorBy;
    const look = colorBy.by.look;
    const on = groups !== undefined || rows !== undefined;

    const ask = useMemo(() => {
        if (colorsOf.type === "none") return undefined;
        const answer = colorsOf.value, encodeDraft = encodeBeast2For(editing.draftType) as (draft: unknown) => Uint8Array;
        // Each stored row's answers, by the entry they were read over; and each drafted one's, by the row as it is drawn.
        const stored = new WeakMap<SheetRowValue, { readonly bytes: Uint8Array | undefined; readonly answers: EntryAnswers }>();
        const drawn = new WeakMap<DrawnRow, EntryAnswers>();
        /** What a row answers over its entry or its draft; what it can't yet, `was` says it did, of the row or of a line of it. */
        const over = (from: ValueTypeOf<typeof SheetReadFromType>, row: SheetRowValue, was?: (line: string | undefined) => ItemColors | undefined): EntryAnswers => {
            const read = answer(from);
            const settled = (answers: typeof read.row, line: string | undefined): ItemColors => {
                let before: ItemColors | undefined;
                return answers.map((one, i) => (one.type === "some" ? one.value : (before ??= was?.(line) ?? [])[i] ?? NO_VALUE));
            };
            return { row: settled(read.row, undefined), lines: new Map(row.lines.map(({ key }, i) => [key, settled(read.lines[i] ?? [], key)])) };
        };
        /** A drafted row's, as it is drawn; `bytes` are the draft it is drawn from, where they are at hand. */
        const ofDrawn = (row: DrawnRow, bytes?: Uint8Array): EntryAnswers => {
            let answers = drawn.get(row);
            if (answers === undefined) {
                answers = over(variant("draft", bytes ?? encodeDraft(row.draft)), row.wire, (line) => {
                    const was = line === undefined ? row.was : row.lines.get(line);
                    if (was === undefined) return undefined;
                    return line === undefined ? ofDrawn(was).row : ofDrawn(was).lines.get(line);
                });
                drawn.set(row, answers);
            }
            return answers;
        };
        return {
            drawn: ofDrawn,
            /** A stored row's, over the entry its window carried, else the entry its source holds. */
            stored: (row: SheetRowValue, position: number, carried: Uint8Array | undefined): EntryAnswers => {
                const known = stored.get(row);
                if (known !== undefined && Object.is(known.bytes, carried)) return known.answers;
                const entry = carried ?? getSomeorUndefined(editing.readEntry(row.id, BigInt(position)));
                if (entry === undefined) return UNREAD;
                const answers = over(variant("entry", entry), row);
                stored.set(row, { bytes: carried, answers });
                return answers;
            },
        };
    }, [colorsOf, editing]);

    // Each source row's place among them, made as the first row asks.
    const placeOf = useMemo(() => {
        let places: Map<string, number> | undefined;
        return (id: string): number | undefined => (places ??= new Map(sourceRows.map((row, i) => [row.id, i] as const))).get(id);
    }, [sourceRows]);

    // Each drafted entry's row as it is drawn; `undefined` for one read back with its page whose words nothing known goes with.
    const drawnAs = useMemo(() => {
        if (rowsDrawn === undefined) return undefined;
        // Made as the first row read back asks: most sheets draw none.
        let readBack: ReturnType<typeof readBackRow> | undefined;
        return (id: string, version: EntryVersion): DrawnRow | undefined =>
            rowsDrawn.of(version, () => isDrafted(id)) ?? (readBack ??= readBackRow(value, rowsDrawn, project))(id, version, baselineOf(session, id), day);
    }, [value, rowsDrawn, project, isDrafted, session, day]);

    const answersOf = useMemo(() => (id: string): EntryAnswers => {
        if (ask === undefined) return UNREAD;
        const version = layerDrafts.entries.get(id);
        if (version?.draft === undefined) {
            const at = placeOf(id);
            const position = at === undefined ? undefined : sourcePositions[at];
            return at === undefined || position === undefined ? UNREAD : ask.stored(sourceRows[at]!, position, entryOf?.(id, position));
        }
        const row = drawnAs?.(id, version);
        return row === undefined ? UNREAD : ask.drawn(row, row.own ? layerDrafts.drafts.get(id) : undefined);
    }, [ask, layerDrafts, drawnAs, placeOf, sourceRows, sourcePositions, entryOf]);

    // One object for the rows that share a look and a place, and for the lines that step back with a group's.
    const [made] = useState(() => new WeakMap<ItemLook, WeakMap<SheetColorPlace, SheetRowColor>>());
    const [stepped] = useState(() => new WeakMap<ItemLook, SheetRowColor>());
    return useMemo((): SheetRowColors => {
        if (!on) return NO_COLORS;
        const colored = (kind: KindOn, colors: ItemColors): SheetRowColor | undefined => {
            const plain = look(kind.key, colors), held = look(kind.key, colors, { filled: true });
            if (plain === undefined || held === undefined) return undefined;
            let byPlace = made.get(plain);
            if (byPlace === undefined) made.set(plain, byPlace = new WeakMap());
            let color = byPlace.get(kind.place);
            if (color === undefined) byPlace.set(kind.place, color = { mark: plain.props, look: plain, held, place: kind.place });
            return color;
        };
        /** A row that steps back with another's look, and has none of its own. */
        const stepsWith = (by: ItemLook | undefined): SheetRowColor | undefined => {
            if (by === undefined) return undefined;
            let color = stepped.get(by);
            if (color === undefined) stepped.set(by, color = { mark: { "data-item-color": "unset", style: dimOf(by) }, look: undefined, held: undefined, place: ALONE });
            return color;
        };
        const line = ({ row, key }: LineGroup): SheetRowColor | undefined => (rows === undefined
            ? stepsWith(groups === undefined ? undefined : look(groups.key, answersOf(row.id).row))
            : colored(rows, answersOf(row.id).lines.get(key) ?? []));
        return {
            group: (row) => (groups === undefined ? undefined : colored(groups, answersOf(row.id).row)),
            row: (row) => (rows === undefined ? stepsWith(look(ROWS, [])) : colored(rows, answersOf(row.id).row)),
            line,
            sub: (of) => {
                const color = line(of);
                return color?.look === undefined ? color : stepsWith(color.look);
            },
        };
    }, [on, groups, rows, look, answersOf, made, stepped]);
}

/** Where a row that only steps back would show a colour: nowhere, as it has none. */
const ALONE: SheetColorPlace = { c: undefined, own: false, number: false };

/** How strongly an item of a look shows while the legend holds a colour up, as its style alone. */
function dimOf(look: ItemLook): CSSProperties {
    const style = look.props.style as Readonly<Record<string, string | number | undefined>>;
    return { "--item-dim": style["--item-dim"] } as CSSProperties;
}
