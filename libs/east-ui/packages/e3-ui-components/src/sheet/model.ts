/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Sheet model (`Sheet Spec.md` §6) — the decoded value turned into what
 * the renderer walks: the column index, the body (real rows in sheet order,
 * the paged arm's unloaded bands, the blank padding rows), the driver lookup,
 * the cell display helpers, and a cell's mark with the one check of whether
 * a cell takes an edit (#1560). A host may fold columns away behind a stand-in
 * ({@link foldColumns}, east-workspace#1844): one column where they stood,
 * which holds no cell.
 *
 * On a GROUPED sheet (#740) the body is the groups' BANDS with their lines
 * under them: a line is a `real` item whose row is a pseudo wire row over
 * the line's cells (so every cell helper reads it as a row) tagged with its
 * group ({@link LineGroup}). An open line's SUB ROWS (#844) hang under it
 * as `subRow` items, outside the row space. Under the lens (#1349) the body is
 * what it lays out over the record ({@link buildLensBody}): the rows the
 * narrowing keeps, one after another, each keeping its number, and a band
 * over each stretch of them not read yet — on a grouped sheet its groups, the
 * records, narrowing as flat rows do, a match's lines marked.
 *
 * Pure: no React, no DOM. The interaction state lives in `sheet-state.ts`;
 * the data lives in the component (local rows over the decoded value).
 *
 * @packageDocumentation
 */

import { FloatType, NullType, fromEastTypeValue, isTypeEqual, none, printFor, some, toEastTypeValue, variant } from "@elaraai/east";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import { type Formatters, type TickFormatOpt, getSomeorUndefined } from "@elaraai/east-ui-components";
import type {
    SheetCellValue, SheetColumnKindValue, SheetColumnValue, SheetContextValue, SheetCustomKindValue, SheetGroupValue, SheetLineValue, SheetLinkValue, SheetMemberValue,
    SheetNounValue, SheetRegisterMemberValue, SheetRootValue, SheetRowValue, SheetSubRowValue,
} from "./values.js";
import type { SheetWords } from "./words.js";
import { blankRowId } from "./sheet-types.js";
import { DATE_DISPLAY_PATTERN, isWhenLevel, type WhenLevel } from "./parse/date.js";
import { formatNumberBare } from "./parse/quantity.js";
import { actionColumnOf } from "./actions/model.js";
import { calculatedKindOf, formatCalculatedCell } from "./calculated.js";
import { variantCellText } from "./variant.js";
import { optionPayload } from "../query/steps/shape.js";

// ── Columns ───────────────────────────────────────────────────────────────

/**
 * The column kinds: the arms of `SheetColumnKindType`, as the wire's column decodes them — title, person, boolean,
 * toggle, cycle, age, audit, trace, sparkline, meter and button only a Record draws (#1528, east-workspace#1726,
 * east-workspace#1915).
 */
export type SheetKind = SheetColumnKindValue["type"];

/** Default column widths per kind (px) when the author declares none. */
const DEFAULT_WIDTH: Record<SheetKind, number> = {
    text: 200, date: 96, quantity: 112, integer: 72, lookup: 200, reference: 120, enum: 124,
    set: 240, link: 352, stamped: 104, custom: 140, action: 304,
    title: 184, person: 160, boolean: 72, toggle: 80, cycle: 72, age: 92, audit: 232,
    trace: 240, sparkline: 120, meter: 160, button: 112, variant: 220, calculated: 148,
};

/** The noun a count of cells holding a control is said in (east-workspace#1915): `1 action cell`, `2 button cells`. */
export type SheetControlNoun = "action" | "button";

/**
 * A cell that holds a control rather than a value a gesture writes (east-workspace#1915): an action cell, whose state
 * only its actions change (T7), and a button cell, which holds no value at all. A paste passes such a cell by and counts
 * it in its noun; a fill passes by a cell that holds no value even where it has nothing to change, so its count says it.
 *
 * @param kind - The cell's column's kind
 * @returns The noun its count is said in, and whether the cell holds a value of its own; `undefined` for a cell that holds none
 */
export function controlCellOf(kind: SheetKind): { noun: SheetControlNoun; holds: boolean } | undefined {
    switch (kind) {
        case "action": return { noun: "action", holds: true };
        case "button": return { noun: "button", holds: false };
        default: return undefined;
    }
}

/** The copilot latency class of a kind (B§3): deterministic kinds are instant. */
export function latencyOf(kind: SheetKind): "instant" | "idle" {
    switch (kind) {
        case "date": case "integer": case "lookup": case "reference": case "enum": return "instant";
        default: return "idle";
    }
}

/** One decoded column, flattened for the renderer. */
export interface SheetColumnMeta {
    /** The column key — the row field it sits on. */
    key: string;
    /** The header line. */
    header: string;
    /** The grey second header line. */
    sub: string | undefined;
    /** Track width in px. */
    width: number;
    /** The kind tag. */
    kind: SheetKind;
    /** Whether the sheet writes the column. */
    editable: boolean;
    /** The register the column resolves against (lookup · reference · enum · set · link · person · cycle). */
    register: string | undefined;
    /** An enum, lookup or link column's options rule (#844): the member keys a row is OFFERED (`undefined` = the whole register). Typed text still resolves against the whole register. */
    options: ((ctx: SheetContextValue) => readonly string[] | undefined) | undefined;
    /** A date column's level (#844): how deep a row's date is read and typed, read off the row's cells. */
    level: ((cells: ReadonlyMap<string, SheetCellValue>) => WhenLevel) | undefined;
    /** A date column's actual (#844): the key of the unrendered cell holding when the work really happened. */
    actual: string | undefined;
    /** The key of the unrendered cell whose text is this column's detail — the hover and the strip (#844). */
    detailCell: string | undefined;
    /** A date column's base column (`4d` counts from it). */
    base: string | undefined;
    /** A date column's display pattern (East date tokens). */
    dateFormat: string | undefined;
    /** A quantity column's unit per driver key. */
    uom: ReadonlyMap<string, string> | undefined;
    /** A quantity column's one unit for every row, after the value. */
    unit: string | undefined;
    /** A quantity column's display format. */
    format: TickFormatOpt;
    /** A toggle column's words for its two states: what a cell shows, and typed text sets. */
    states: { on: string; off: string } | undefined;
    /** A stamped column's owner. */
    owner: string | undefined;
    /** A custom kind's "accepts" line. */
    accepts: string | undefined;
    /** A custom kind's compiled parse — typed text + the wire context → an optional cell. */
    customParse: SheetCustomKindValue["parse"] | undefined;
    /** A custom kind's compiled print. */
    customPrint: SheetCustomKindValue["print"] | undefined;
    /** The raw decoded column (the link kind's declaration rides here for P3). */
    raw: SheetColumnValue;
    /** A stand-in's: the columns a host folded away behind it ({@link foldColumns}); `undefined` on every declared column. */
    fold?: SheetStandIn | undefined;
}

/** What a fold's stand-in stands for ({@link SheetColumnMeta.fold}, east-workspace#1844). */
export interface SheetStandIn {
    /** Its fold's id. */
    id: string;
    /** What the stand-in is, where the grid says a column's kind: the host's word ({@link SheetFold.kind}). */
    kind: string;
    /** The columns folded away behind it, in the grid's order: those the grid would draw were they not folded. */
    columns: readonly SheetColumnMeta[];
}

/** The column index — in declaration order, and by key. */
export interface SheetColumnIndex {
    list: readonly SheetColumnMeta[];
    byKey: ReadonlyMap<string, SheetColumnMeta>;
    /** Σ widths, for the body's min-width. */
    totalWidth: number;
}

/** A wire options rule as the renderer calls it — the offered keys, or `undefined` for the whole register. */
function optionsRule(rule: { type: "some"; value: (ctx: SheetContextValue) => { type: string; value: unknown } } | { type: "none" }): SheetColumnMeta["options"] {
    if (rule.type !== "some") return undefined;
    const fn = rule.value;
    return (ctx) => {
        const out = fn(ctx);
        return out.type === "some" ? (out.value as readonly string[]) : undefined;
    };
}

/** A level rule as the renderer calls it — the level named in the row's rule cell, `day` when it names none. */
function levelRule(key: string | undefined): SheetColumnMeta["level"] {
    if (key === undefined) return undefined;
    return (cells) => {
        const c = cells.get(key);
        return c !== undefined && c.type === "String" && isWhenLevel(c.value) ? c.value : "day";
    };
}

/**
 * Flatten the decoded columns.
 *
 * @param columns - The columns, in the order they stand
 * @param stands - The stand-ins among them, by key, and what each stands for ({@link foldColumns})
 * @returns The column index
 */
export function indexColumns(columns: readonly SheetColumnValue[], stands?: ReadonlyMap<string, SheetStandIn>): SheetColumnIndex {
    const list = columns.map((col): SheetColumnMeta => {
        const kind = col.kind;
        const meta: SheetColumnMeta = {
            key: col.key,
            header: col.header,
            sub: getSomeorUndefined(col.sub),
            width: parseWidth(getSomeorUndefined(col.width)) ?? DEFAULT_WIDTH[kind.type],
            kind: kind.type,
            editable: col.editable,
            register: undefined,
            options: undefined,
            level: undefined,
            actual: undefined,
            detailCell: getSomeorUndefined(col.detailCell),
            base: undefined,
            dateFormat: undefined,
            uom: undefined,
            unit: undefined,
            format: undefined,
            states: undefined,
            owner: undefined,
            accepts: undefined,
            customParse: undefined,
            customPrint: undefined,
            raw: col,
            fold: stands?.get(col.key),
        };
        // The kind's payload, by its arm — the decoded variant narrows on `type`.
        switch (kind.type) {
            case "date":
                meta.base = getSomeorUndefined(kind.value.base);
                meta.dateFormat = getSomeorUndefined(kind.value.format);
                meta.level = levelRule(getSomeorUndefined(kind.value.level));
                meta.actual = getSomeorUndefined(kind.value.actual);
                break;
            case "quantity":
                meta.uom = getSomeorUndefined(kind.value.uom);
                meta.unit = getSomeorUndefined(kind.value.unit);
                meta.format = getSomeorUndefined(kind.value.format);
                break;
            case "lookup":
            case "enum":
            case "link":
                meta.register = kind.value.register;
                meta.options = optionsRule(kind.value.options);
                break;
            case "reference":
            case "set":
            case "person":
            case "cycle":
                meta.register = kind.value.register;
                break;
            case "toggle":
                meta.states = { on: kind.value.on, off: kind.value.off };
                break;
            case "stamped":
                meta.owner = getSomeorUndefined(kind.value.owner);
                break;
            case "custom":
                meta.accepts = kind.value.accepts;
                meta.customParse = kind.value.parse;
                meta.customPrint = kind.value.print;
                break;
            case "calculated":
                meta.uom = getSomeorUndefined(kind.value.uom);
                meta.unit = getSomeorUndefined(kind.value.unit);
                meta.format = getSomeorUndefined(kind.value.format);
                break;
            default:
                break;
        }
        return meta;
    });
    return {
        list,
        byKey: new Map(list.map((c) => [c.key, c])),
        totalWidth: list.reduce((sum, c) => sum + c.width, 0),
    };
}

/** A declared CSS width to px — a bare number or a `px` length; anything else falls back. */
export function parseWidth(raw: string | undefined): number | undefined {
    if (raw === undefined) return undefined;
    const m = /^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/.exec(raw);
    return m ? Math.round(Number(m[1])) : undefined;
}

// ── Folded columns (east-workspace#1844) ───────────────────────────────────

/**
 * Columns a host folds away ({@link foldColumns}): a group of them, behind one stand-in.
 */
export interface SheetFold {
    /** What names the fold among the host's folds: its stand-in's key is made of it ({@link foldKey}). */
    id: string;
    /** The stand-in's header: what the columns are together — their group's label. */
    header: string;
    /** The columns folded, by key. One a fold before this names stands behind that fold. */
    columns: readonly string[];
    /** The stand-in's width, px. */
    width: number;
    /** What the stand-in is, where the grid says a column's kind — a phone's list of columns: the host's word. */
    kind: string;
}

/** What a stand-in's key begins with: reserved, as {@link TITLE_KEY} is — no row holds a cell under such a key. */
const FOLD_KEY = "$fold:";

/**
 * The key of a fold's stand-in.
 *
 * @param id - The fold's id
 * @returns The key its stand-in stands under among the columns drawn
 */
export function foldKey(id: string): string {
    return `${FOLD_KEY}${id}`;
}

/** The type a stand-in's column declares: it holds no cell, so none. */
const NO_CELL_TYPE = toEastTypeValue(NullType);

/**
 * A host's folds over the columns a grid would draw (east-workspace#1844): where the first of a fold's columns stood,
 * one stand-in — a column of the fold's width under its header, which holds no cell and is never written — and none
 * of the fold's columns. Every other column stays where it is. A fold none of whose columns is among these stands for
 * nothing, and makes no stand-in.
 *
 * @param columns - The columns the grid would draw, in their order
 * @param folds - The host's folds
 * @param all - Every declared column
 * @returns The columns to draw and what each stand-in among them stands for, for {@link indexColumns}; `undefined`
 *   where no fold holds any of them
 */
export function foldColumns(columns: readonly SheetColumnValue[], folds: readonly SheetFold[] | undefined, all: SheetColumnIndex):
    { columns: readonly SheetColumnValue[]; stands: ReadonlyMap<string, SheetStandIn> } | undefined {
    if (folds === undefined || folds.length === 0) return undefined;
    // The fold each column stands behind: the first to name it.
    const foldOf = new Map<string, SheetFold>();
    for (const fold of folds) for (const key of fold.columns) if (!foldOf.has(key)) foldOf.set(key, fold);
    const out: SheetColumnValue[] = [];
    const behind = new Map<string, SheetColumnMeta[]>();
    const stands = new Map<string, SheetStandIn>();
    for (const col of columns) {
        const fold = foldOf.get(col.key);
        const meta = fold === undefined ? undefined : all.byKey.get(col.key);
        if (fold === undefined || meta === undefined) { out.push(col); continue; }
        const key = foldKey(fold.id);
        const held = behind.get(key);
        if (held !== undefined) { held.push(meta); continue; }
        const folded = [meta];
        behind.set(key, folded);
        stands.set(key, { id: fold.id, kind: fold.kind, columns: folded });
        // A stamped column, which nothing writes, over no field: no row holds a cell under its key.
        out.push({
            key, header: fold.header, sub: none, width: some(`${Math.round(fold.width)}px`), kind: variant("stamped", { owner: none }),
            dataType: NO_CELL_TYPE, payloadType: NO_CELL_TYPE, editable: false, fill: [], detailCell: none, from: none, mark: none,
        });
    }
    return stands.size === 0 ? undefined : { columns: out, stands };
}

// ── Grouped rows (#740) ───────────────────────────────────────────────────

/** The cell key a group's title rides under — the wire's `SHEET_TITLE_CELL`. */
export const TITLE_KEY = "$title";

/** The lens-record key a line's sub rows answer a search under (#844), reserved as {@link TITLE_KEY} is. */
export const SUB_ROWS_KEY = "$subRows";

/** The separator inside a line's synthetic id — the group's id, then the line's wire key. */
export const LINE_ID_SEP = "\u001f";

/** A line's synthetic id — its group's id and its wire key. */
export function lineId(groupId: string, key: string): string {
    return `${groupId}${LINE_ID_SEP}${key}`;
}

/** The group id and line key a synthetic line id names, or `undefined` for a plain row id. */
export function parseLineId(id: string): { groupId: string; key: string } | undefined {
    const at = id.indexOf(LINE_ID_SEP);
    if (at < 0) return undefined;
    return { groupId: id.slice(0, at), key: id.slice(at + 1) };
}

/** The synthetic id of a group's blank line — the copilot's anchor before the line is real. */
export function blankLineId(groupId: string): string {
    return ` blank:g:${groupId}`;
}

/** The wire key a line that the source does not hold yet carries — never a source index. */
export const NEW_LINE_KEY = "+";

/** How a line item knows its group: the group's wire row, the line's wire key, its index among the group's wire lines, its 1-based number. */
export interface LineGroup {
    row: SheetRowValue;
    key: string;
    index: number;
    number: number;
}

/**
 * The band's cells and the title span, decoded from the wire group
 * declaration against the line columns.
 */
export interface SheetGroupIndex {
    /** The field holding the lines — an `Array`, so a line's address is its position. */
    linesField: string;
    /** The band's cells by the line column key they sit under (the title under {@link TITLE_KEY}). */
    cells: ReadonlyMap<string, SheetColumnMeta>;
    /** How many leading columns the title spans — up to three, stopping before the first column with a band cell. */
    titleSpan: number;
    /** The host's word for a group (#844); `undefined` when it names none — the sheet's words say their own (#861). */
    noun: SheetNounValue | undefined;
    /** Whether rows of the line type stand between the groups (#846) — a LOOSE row: a wire row with no band. */
    loose: boolean;
}

/**
 * Decode the wire group declaration.
 *
 * @param group - The wire group declaration
 * @param columns - The line columns
 * @param titleHeader - The sheet's word for the band title's column (#861)
 * @returns The band's cells, the title span and the host's noun
 */
export function indexGroup(group: SheetGroupValue, columns: SheetColumnIndex, titleHeader: string): SheetGroupIndex {
    const cells = new Map<string, SheetColumnMeta>();
    for (const cell of group.cells) {
        const meta = indexColumns([{
            key: cell.key, header: cell.key === TITLE_KEY ? titleHeader : columns.byKey.get(cell.key)?.header ?? cell.key,
            sub: none, width: none, kind: cell.kind, dataType: cell.dataType, payloadType: cell.payloadType, editable: cell.editable, fill: [], detailCell: none,
            from: none, mark: none,
        }]).list[0]!;
        cells.set(cell.key, meta);
    }
    let firstCell = columns.list.length;
    columns.list.forEach((c, i) => { if (i < firstCell && cells.has(c.key)) firstCell = i; });
    return { linesField: group.lines, cells, titleSpan: Math.max(1, Math.min(3, columns.list.length, firstCell)), noun: getSomeorUndefined(group.noun), loose: group.loose };
}

/**
 * Whether a grouped sheet's row is a LOOSE row between the groups (#846): a
 * row of the line type, with its own cells and no band.
 *
 * @param row - A grouped sheet's wire row
 * @returns `true` for a loose row, `false` for a group
 */
export function isLooseRow(row: SheetRowValue): boolean {
    return row.band.type === "none";
}

/**
 * `n group(s)` in the host's noun, in the sheet's words — the count in the
 * app's locale (#850, #861).
 *
 * @param n - The count
 * @param noun - The host's word for a group
 * @param words - The sheet's words
 * @returns The phrase
 */
export function countNoun(n: number, noun: SheetNounValue, words: SheetWords): string {
    return words.m.countNoun({ n, count: words.number(n), noun: noun.singular, nouns: noun.plural });
}

// A line's pseudo row is built once per group row and wire key, so its
// identity is stable across body builds (the check cache, the row memo).
const lineRows = new WeakMap<SheetRowValue, Map<string, SheetRowValue>>();

/** A line as a wire row — its group's id and key in the id, the group's `owned`, the line's cells and sub rows. */
export function lineRowOf(group: SheetRowValue, line: SheetLineValue): SheetRowValue {
    let byKey = lineRows.get(group);
    if (byKey === undefined) { byKey = new Map(); lineRows.set(group, byKey); }
    const known = byKey.get(line.key);
    if (known !== undefined && Object.is(known.cells, line.cells) && Object.is(known.subRows, line.subRows)) return known;
    const row: SheetRowValue = { id: lineId(group.id, line.key), owned: group.owned, locked: group.locked, cells: line.cells, lines: [], band: none, subRows: line.subRows };
    byKey.set(line.key, row);
    return row;
}

/** The pseudo rows of a group's lines, in order. */
export function lineRowsOf(group: SheetRowValue): SheetRowValue[] {
    return group.lines.map((l) => lineRowOf(group, l));
}

/** A group row with one line's cells replaced (by wire key), or appended when the key is not among its lines; the line keeps its sub rows. */
export function withLine(group: SheetRowValue, key: string, cells: ReadonlyMap<string, SheetCellValue>): SheetRowValue {
    const lines = group.lines.map((l) => (l.key === key ? { ...l, cells: cells as Map<string, SheetCellValue> } : l));
    if (!group.lines.some((l) => l.key === key)) lines.push({ key, cells: cells as Map<string, SheetCellValue>, subRows: [] });
    return { ...group, lines };
}

/** A group row without the lines at the given wire keys. */
export function withoutLines(group: SheetRowValue, keys: ReadonlySet<string>): SheetRowValue {
    return { ...group, lines: group.lines.filter((l) => !keys.has(l.key)) };
}

/** A line's ADDRESS in an edit event — its position among its group's lines. */
export function lineAddress(index: number): string {
    return String(index);
}

/** The band's height per density (px). */
export function groupBandPx(size: "sm" | "md" | "lg"): number {
    return size === "sm" ? 32 : size === "lg" ? 46 : 40;
}

// ── Registers and the driver ───────────────────────────────────────────────

/**
 * The registers by name, with each member indexed by its key, by lower-cased
 * key or alias, and by the label it shows. A key names its own member before
 * anything else does — exactly, then case-insensitively before any alias — so
 * a member a gesture chooses, committed and shown by its key, is never found
 * again as another member whose alias or key's case its key shares (#1583).
 */
export interface SheetRegisterIndex {
    byName: ReadonlyMap<string, readonly SheetRegisterMemberValue[]>;
    /** Register name → key → member. */
    keys: ReadonlyMap<string, ReadonlyMap<string, SheetRegisterMemberValue>>;
    /** Register name → lower-cased key or alias → member: every member's key first, then the aliases. */
    lookup: ReadonlyMap<string, ReadonlyMap<string, SheetRegisterMemberValue>>;
    /** Register name → lower-cased label → the first member to show it. */
    labels: ReadonlyMap<string, ReadonlyMap<string, SheetRegisterMemberValue>>;
}

/** Index the decoded registers. */
export function indexRegisters(registers: ReadonlyMap<string, { members: readonly SheetRegisterMemberValue[] }>): SheetRegisterIndex {
    const byName = new Map<string, readonly SheetRegisterMemberValue[]>();
    const keys = new Map<string, ReadonlyMap<string, SheetRegisterMemberValue>>();
    const lookup = new Map<string, ReadonlyMap<string, SheetRegisterMemberValue>>();
    const labels = new Map<string, ReadonlyMap<string, SheetRegisterMemberValue>>();
    for (const [name, reg] of registers) {
        byName.set(name, reg.members);
        const exact = new Map<string, SheetRegisterMemberValue>();
        const idx = new Map<string, SheetRegisterMemberValue>();
        const shown = new Map<string, SheetRegisterMemberValue>();
        for (const m of reg.members) {
            if (!exact.has(m.key)) exact.set(m.key, m);
            const k = m.key.toLowerCase();
            if (!idx.has(k)) idx.set(k, m);
        }
        for (const m of reg.members) {
            for (const a of m.aliases) {
                const al = a.toLowerCase();
                if (!idx.has(al)) idx.set(al, m);
            }
            const l = m.label.toLowerCase();
            if (l !== "" && !shown.has(l)) shown.set(l, m);
        }
        keys.set(name, exact);
        lookup.set(name, idx);
        labels.set(name, shown);
    }
    return { byName, keys, lookup, labels };
}

/** The member a register resolves `text` to — by its key, else by key or alias case-insensitively: what a cell's value names. */
export function resolveMember(index: SheetRegisterIndex, register: string | undefined, text: string): SheetRegisterMemberValue | undefined {
    if (register === undefined) return undefined;
    return index.keys.get(register)?.get(text) ?? index.lookup.get(register)?.get(text.trim().toLowerCase());
}

/**
 * The member typed text names whole — by its key, else by key or alias
 * case-insensitively, else by the label it shows, the first member to show
 * it: a register column is typed in the words its cells show.
 *
 * @param index - The registers
 * @param register - The column's register
 * @param text - What was typed
 * @returns The member, or `undefined` where the text names none whole
 */
export function resolveTyped(index: SheetRegisterIndex, register: string | undefined, text: string): SheetRegisterMemberValue | undefined {
    if (register === undefined) return undefined;
    const t = text.trim();
    return index.keys.get(register)?.get(t) ?? index.lookup.get(register)?.get(t.toLowerCase()) ?? index.labels.get(register)?.get(t.toLowerCase());
}

/** The driver member key a row resolves to — its driver column's String cell. */
export function driverKeyOf(row: SheetRowValue | undefined, driverColumn: string | undefined): string | undefined {
    if (row === undefined || driverColumn === undefined) return undefined;
    const cell = row.cells.get(driverColumn);
    if (cell === undefined || cell.type !== "String") return undefined;
    return cell.value === "" ? undefined : cell.value;
}

/**
 * The unit a quantity cell prints after its value: its row's driver member's,
 * else the one unit the column gives every row.
 *
 * @param meta - The column
 * @param driverKey - The row's driver member key, if it names one
 * @returns The unit, or `undefined` for a column with none
 */
export function unitOf(meta: SheetColumnMeta, driverKey: string | undefined): string | undefined {
    return (driverKey !== undefined ? meta.uom?.get(driverKey) : undefined) ?? meta.unit;
}

// ── Cells ─────────────────────────────────────────────────────────────────

/** The blank cell. */
export const NULL_CELL: SheetCellValue = variant("Null", null);

/** The empty link — both halves empty. */
export const EMPTY_LINK: SheetLinkValue = { from: [], to: [] };

/** Whether a cell is blank (`Null`, an empty string, an empty link, or an empty series). */
export function cellIsBlank(cell: SheetCellValue | undefined): boolean {
    if (cell === undefined) return true;
    switch (cell.type) {
        case "Null": return true;
        case "String": return cell.value === "";
        case "Link": return cell.value.from.length === 0 && cell.value.to.length === 0;
        case "Series": return cell.value.length === 0;
        default: return false;
    }
}

/** Whether a row is blank — every declared cell blank. */
export function rowIsBlank(row: SheetRowValue, columns: SheetColumnIndex): boolean {
    for (const c of columns.list) {
        if (!cellIsBlank(row.cells.get(c.key))) return false;
    }
    return true;
}

/** A link member's text — the grammar's print form (B§4.1), what copy, search and the editor's buffer use. */
export function memberLabel(m: SheetMemberValue): string {
    switch (m.type) {
        case "identified": return m.value.key;
        case "range": return `${m.value.from}-${m.value.to}`;
        case "counted": return `${m.value.n} × ${m.value.key}`;
        case "placeholder": return "TBC";
        case "text": return m.value;
    }
    return "";
}

/** What a member's CHIP prints — its label, but a counted member as its kind alone: the count rides beside it ({@link memberChipCount}). */
export function memberChipLabel(m: SheetMemberValue): string {
    return m.type === "counted" ? m.value.key : memberLabel(m);
}

/** A counted member's count, drawn as its chip's meta; `undefined` for every other member. */
export function memberChipCount(m: SheetMemberValue): string | undefined {
    return m.type === "counted" ? String(m.value.n) : undefined;
}

/** Whether a member draws as a dashed chip (text · placeholder). */
export function memberIsDashed(m: SheetMemberValue): boolean {
    return m.type === "text" || m.type === "placeholder";
}

/** A link value's planner text — `a > b` · `b` · `a >` (B§4.2). */
export function printLinkText(link: SheetLinkValue): string {
    const a = link.from.map(memberLabel).join(", ");
    const b = link.to.map(memberLabel).join(", ");
    if (a !== "" && b !== "") return `${a} > ${b}`;
    if (a !== "") return `${a} >`;
    return b;
}

/**
 * A quantity's display text — through the declared format, in the viewer's
 * language (#852): `1,234.5`, `1.234,5` in German.
 *
 * @param n - The number
 * @param format - The column's declared format; `undefined` for a plain grouped number
 * @param words - The viewer's formatters
 * @returns The text; empty for a non-finite number
 */
export function formatQuantity(n: number, format: TickFormatOpt, words: Formatters): string {
    if (!Number.isFinite(n)) return "";
    return words.value(n, format);
}

/**
 * A series' numbers as text (east-workspace#1728) — what copy puts and a strip says: each as data, every digit and
 * never grouped, in the viewer's language, between separators that are never its decimal one: `12, 14.5, 13`
 * (`12; 14,5; 13` in `de-DE`) — a value that is no finite number nothing between its separators, as a Float cell
 * copies it.
 *
 * @param values - The series
 * @param words - The viewer's formatters
 * @returns The text; empty for an empty series
 */
export function seriesText(values: readonly number[], words: Formatters): string {
    return values.map((n) => formatNumberBare(n, words)).join(words.separators.decimal === "," ? "; " : ", ");
}

/** A Float as East prints it — a Float cell's number, and a series', where no viewer's language is to hand. */
const printFloat = printFor(FloatType);

/** A date's display text — the author's pattern, else `17 Nov 26`; East's own printer either way. */
export function formatDateCell(d: Date, pattern: string | undefined): string {
    return formatDatePattern(pattern !== undefined && pattern !== "" ? pattern : DATE_DISPLAY_PATTERN, d);
}

/**
 * A cell's display text by kind (the read-only rendering). A link cell prints
 * through the grammar; a custom kind through its compiled `print`; a quantity
 * or integer in the viewer's language (#852) — the language its edit box
 * reads back.
 *
 * @param cell - The cell
 * @param meta - Its column
 * @param words - The viewer's formatters
 * @returns The text
 */
export function cellText(cell: SheetCellValue | undefined, meta: SheetColumnMeta, words: Formatters): string {
    if (cell === undefined || cell.type === "Null") return "";
    if (cell.type === "Invalid") return cell.value;
    switch (meta.kind) {
        case "custom":
            if (meta.customPrint !== undefined) {
                try { return meta.customPrint(cell); } catch (err) { console.error(`[Sheet] custom print failed on column "${meta.key}":`, err); }
            }
            return rawCellText(cell);
        case "date":
            return cell.type === "DateTime" ? formatDateCell(cell.value, meta.dateFormat) : rawCellText(cell);
        // A meter's value reads as a quantity's, in the viewer's language (east-workspace#1730).
        case "quantity":
        case "meter":
            return cell.type === "Float" ? formatQuantity(cell.value, meta.format, words)
                : cell.type === "Integer" ? formatQuantity(Number(cell.value), meta.format, words) : rawCellText(cell);
        case "integer":
            return cell.type === "Integer" ? formatQuantity(Number(cell.value), undefined, words)
                : cell.type === "Float" ? formatQuantity(cell.value, undefined, words) : rawCellText(cell);
        case "action":
            // An action cell reads as its state's word (S4); its summary is a rule cell of its own.
            return cell.type === "Action" ? actionColumnOf(meta)?.cases.get(cell.value.case)?.state ?? cell.value.case : rawCellText(cell);
        case "toggle":
            // A toggle reads as its state's word, the word typed back sets it.
            return cell.type === "Boolean" && meta.states !== undefined ? (cell.value ? meta.states.on : meta.states.off) : rawCellText(cell);
        case "trace":
        case "sparkline":
            // A series reads as its numbers, in the viewer's language (east-workspace#1726).
            return cell.type === "Series" ? seriesText(cell.value, words) : rawCellText(cell);
        case "variant":
            return variantCellText(cell, meta, words);
        case "calculated": {
            const calcKind = calculatedKindOf(meta);
            return calcKind !== undefined ? formatCalculatedCell(cell, calcKind, words, meta.unit, false) : rawCellText(cell);
        }
        default:
            return rawCellText(cell);
    }
}

/** A cell's text by its own tag, kind-agnostic. */
export function rawCellText(cell: SheetCellValue): string {
    switch (cell.type) {
        case "Null": return "";
        case "Boolean": return String(cell.value);
        case "Integer": return String(cell.value);
        case "Float": return printFloat(cell.value);
        case "Invalid":
        case "String": return cell.value;
        case "DateTime": return formatDatePattern(DATE_DISPLAY_PATTERN, cell.value);
        case "Link": return printLinkText(cell.value);
        case "Action": return cell.value.case;
        case "Series": return cell.value.map((n) => printFloat(n)).join(", ");
        case "Variant": return cell.value.tag;
    }
    return "";
}

/** A sub row's printed text — its lead, detail and id, what a search matches it by. */
export function subRowText(s: SheetSubRowValue): string {
    return [s.code, s.name, ...s.chips, ...s.facets.map((f) => `${f.label} ${f.value}`), s.id].filter((t) => t !== "").join(" ");
}

// ── Marks and locks (#1560) ───────────────────────────────────────────────

/** A cell's mark: the words drawn in it, and whether it locks the cell. */
export interface SheetCellMark {
    /** The mark's words — a note, or why the cell is locked. */
    words: string;
    /** Whether the mark locks the cell, so no gesture writes it. */
    lock: boolean;
}

/**
 * The mark on a column's cell, read off its row's cells where the column's
 * marks cross (`SheetMarkCellsType`): the root writes both cells for a mark,
 * and neither where the row has none.
 *
 * @param meta - The column
 * @param cells - The row's cells, read at the sheet's day; `undefined` for a row that holds none
 * @returns The mark, or `undefined` where the cell has none
 */
export function markOf(meta: Pick<SheetColumnMeta, "raw">, cells: ReadonlyMap<string, SheetCellValue> | undefined): SheetCellMark | undefined {
    const at = getSomeorUndefined(meta.raw.mark);
    if (at === undefined || cells === undefined) return undefined;
    const words = cells.get(at.words);
    if (words?.type !== "String") return undefined;
    const lock = cells.get(at.lock);
    return { words: words.value, lock: lock?.type === "Boolean" && lock.value };
}

/**
 * Whether a cell takes an edit — the one check every gesture asks, so none
 * can miss a lock: a step, typing, a paste, a clear, a fill and a drop. Its
 * column writes, and no mark locks it.
 *
 * @param meta - The column
 * @param cells - The row's cells; `undefined` for a row that holds none
 * @returns `true` when the cell can be edited
 */
export function cellWritable(meta: Pick<SheetColumnMeta, "editable" | "raw">, cells: ReadonlyMap<string, SheetCellValue> | undefined): boolean {
    return meta.editable && markOf(meta, cells)?.lock !== true;
}

/**
 * Whether a column's cells take a clear. Every column's do but a column from
 * data's whose value isn't an option (its `from.clears`): there a blank is
 * nothing it can write.
 *
 * @param meta - The column
 * @returns `true` when a clear writes the cell blank
 */
export function takesClear(meta: Pick<SheetColumnMeta, "raw">): boolean {
    const from = getSomeorUndefined(meta.raw.from);
    return from === undefined || from.clears;
}

/**
 * Whether a clear empties a column's cells: the cell then holds no value, and
 * its row saves none. A column from data says so itself (its `from.clears`).
 * A column over a field does where the field is an Option of a value: its
 * `dataType`, by East's type equality. An Option of Null is no such field —
 * it is a variant's two bare cases, the states a cycle steps through, and a
 * cell over it always holds one of them. On any other field a cleared cell is
 * one its row still needs.
 *
 * @param meta - The column
 * @returns `true` when a cell of it, cleared, is saved as no value
 */
export function clearEmpties(meta: Pick<SheetColumnMeta, "raw">): boolean {
    const from = getSomeorUndefined(meta.raw.from);
    if (from !== undefined) return from.clears;
    const payload = optionPayload(fromEastTypeValue(meta.raw.dataType));
    return payload !== undefined && !isTypeEqual(payload, NullType);
}

// ── The body ──────────────────────────────────────────────────────────────

/**
 * One unloaded run of a paged source, above or below the resident rows — or,
 * under the lens (#1349), a stretch of the record it is still reading or
 * placing, where the narrowing's rows in it will be drawn.
 */
export interface SheetBand {
    at: "head" | "tail" | "reading";
    /** First source element covered (inclusive). */
    from: number;
    /** Last source element covered (inclusive). */
    to: number;
    /** How many of the sheet's elements it stands for, where that is not every one it covers: under the lens, the narrowing's rows in the stretch. */
    elements?: number | undefined;
    /** The band's pixel height (the ledger's geometry). */
    px: number;
}

/** A resident window of a paged source whose read failed (#853) — one band where its rows would be. */
export interface SheetWindowFailure {
    /** The window. */
    w: number;
    /** Its first and last source element (inclusive). */
    from: number;
    to: number;
    /** How many of the sheet's elements it stands for, where that is not every one it covers: under the lens, the narrowing's rows in the segment. */
    elements?: number | undefined;
    /** Its height — the ledger's slot for it, so the rows that replace it take the same space. */
    px: number;
    /** Why its read failed. */
    error: string;
}

/** A failed window, and the row it sits before (`rows.length`: after the last). */
export interface PlacedFailure {
    failure: SheetWindowFailure;
    at: number;
}

/** A contiguous run of rows between failed windows: `[start, end)`, and the source position of `start`. */
export interface RowSegment {
    start: number;
    end: number;
    position: number;
}

/**
 * Where a paged run's failed windows sit among the rows on screen, and each
 * row's position (#853). The rows are the source's resident rows with the
 * local layer applied: a row the source served keeps its place relative to
 * the failed windows (by its source position), a row the planner added
 * follows the row before it. A position counts the rows before it — a row
 * removed locally renumbers the rows after it, as it always has — and every
 * element of a failed window before it: those rows exist, they could not be
 * read.
 *
 * @param rows - The rows on screen, in order
 * @param rowsOffset - The position of the run's first element
 * @param failures - The failed windows, ascending
 * @param sourcePosition - A row's source position, by id — `undefined` for a row the source did not serve
 * @returns Each row's position, where each failed window sits, and the contiguous segments between them
 */
export function layoutRun(
    rows: readonly SheetRowValue[],
    rowsOffset: number,
    failures: readonly SheetWindowFailure[],
    sourcePosition: (id: string) => number | undefined,
): { positions: number[]; failures: PlacedFailure[]; segments: RowSegment[] } {
    const positions = new Array<number>(rows.length);
    const placed: PlacedFailure[] = [];
    let next = 0;
    let skipped = 0;
    rows.forEach((row, i) => {
        const at = sourcePosition(row.id);
        while (at !== undefined && next < failures.length && at > failures[next]!.to) {
            const failure = failures[next++]!;
            placed.push({ failure, at: i });
            skipped += failure.to - failure.from + 1;
        }
        positions[i] = rowsOffset + i + skipped;
    });
    for (; next < failures.length; next++) placed.push({ failure: failures[next]!, at: rows.length });
    const segments: RowSegment[] = [];
    let start = 0;
    for (const { at } of placed) {
        if (at > start) segments.push({ start, end: at, position: positions[start]! });
        start = Math.max(start, at);
    }
    if (start < rows.length || segments.length === 0) segments.push({ start, end: rows.length, position: positions[start] ?? rowsOffset + rows.length + skipped });
    return { positions, failures: placed, segments };
}

/**
 * The segment a row sits in — the contiguous run an author's context sees
 * around it (#853), so `rowsOffset + index` stays each of its rows' position.
 * A row past the end (a blank row, an append) is in the last one.
 *
 * @param segments - The run's segments ({@link layoutRun})
 * @param i - The row's index
 * @returns Its segment
 */
export function segmentOf(segments: readonly RowSegment[], i: number): RowSegment {
    return segments.find((s) => i >= s.start && i < s.end) ?? segments[segments.length - 1]!;
}

/**
 * Where the rows the lens draws sit (#1349): each row's position in the
 * record — a row the planner added following the row before it — and the
 * contiguous runs of positions an author's context sees around a row, as
 * {@link layoutRun} gives them for a paged run.
 *
 * @param rows - The rows drawn, in order, the local layer applied
 * @param sourcePosition - A row's position in the record, by id — `undefined` for a row the record does not hold
 * @returns Each row's position, no failed windows (the lens draws a failed read as a band of its own), and the runs
 */
export function layoutLensRun(
    rows: readonly SheetRowValue[],
    sourcePosition: (id: string) => number | undefined,
): { positions: number[]; failures: PlacedFailure[]; segments: RowSegment[] } {
    const positions: number[] = [];
    let last = -1;
    for (const row of rows) {
        const p = sourcePosition(row.id) ?? last + 1;
        positions.push(p);
        last = p;
    }
    const segments: RowSegment[] = [];
    let start = 0;
    for (let i = 1; i <= rows.length; i++) {
        if (i < rows.length && positions[i] === positions[i - 1]! + 1) continue;
        segments.push({ start, end: i, position: positions[start]! });
        start = i;
    }
    if (segments.length === 0) segments.push({ start: 0, end: 0, position: 0 });
    return { positions, failures: [], segments };
}

/** One body item — a real row (a line, when tagged with its group), a line's sub row, a blank padding row (a group's blank line, when tagged), a group's band, a paged band, or a proposal. */
export type SheetBodyItem =
    | {
        kind: "real";
        /** The row's source position (0-based) — its row number minus one; a line: its GROUP's position. */
        position: number;
        /** Index among the RESIDENT real rows (the wire context's `rowIndex`); a line: its group's. */
        residentIndex: number;
        /** The wire row; a line: the pseudo row over the line's cells ({@link lineRowOf}). */
        row: SheetRowValue;
        /** A lens hit — the brand row number (B§8). */
        hit: boolean;
        /** A line's group (#740). */
        group?: LineGroup | undefined;
        /** A LOOSE row's index among the resident loose rows (#846) — a grouped sheet's row that belongs to no group. */
        loose?: number | undefined;
    }
    | {
        kind: "blank";
        /** The sheet position the blank would take (0-based); a group's blank line: the group's position. */
        position: number;
        /** Which blank this is (0-based). */
        blankIndex: number;
        /** A group's blank line (#740) — `key` empty, `index` the line it would take. */
        group?: LineGroup | undefined;
    }
    /**
     * One SUB ROW under an open line (#844): full width under the line, none
     * of the columns, outside the row space like a band — the ring never
     * lands on it.
     */
    | {
        kind: "subRow";
        /** Its line's GROUP position, as the line's item has it. */
        position: number;
        /** The line it hangs under. */
        group: LineGroup;
        /** The line's synthetic id — the key its sub rows open under. */
        lineId: string;
        subRow: SheetSubRowValue;
        /** Its index under the line, and how many the line has. */
        index: number;
        count: number;
    }
    /** A group's band (#740): the title, the eyebrow, the band cells, the fold. */
    | {
        kind: "group";
        position: number;
        residentIndex: number;
        row: SheetRowValue;
        folded: boolean;
        /** The group's line count. */
        count: number;
    }
    | { kind: "band"; band: SheetBand }
    /** A resident window whose read failed (#853): its band, where its rows would be, with the reason and a Retry. */
    | { kind: "failed"; failure: SheetWindowFailure }
    | {
        kind: "proposal";
        /** The proposal's index under its anchor. */
        index: number;
        /** The row-space index of the anchor row. */
        anchorR: number;
        /** The sheet position the row would take (0-based) — its number minus one. */
        position: number;
        /** The 1-based number it would take (a line: within its group). */
        number: number;
        /** Proposed under a line (#740) — it carries the group's extent rule. */
        grouped: boolean;
        cells: ReadonlyMap<string, SheetCellValue>;
        meta: string;
    };

/** What the body is built from. */
export interface SheetBodyInput {
    /** The resident real rows, in sheet order (a grouped sheet: the groups). */
    rows: readonly SheetRowValue[];
    /** The source offset of `rows[0]` (`0` on the inline arm). */
    rowsOffset: number;
    /** Each row's position when the run has failed windows in it (#853, {@link layoutRun}); else `rowsOffset + i`. */
    positions?: readonly number[] | undefined;
    /** The failed windows, each drawn as a band before the row it sits before (#853). */
    failures?: readonly PlacedFailure[] | undefined;
    /** Padding rows below the last real one (a grouped sheet: `> 0` ⇒ each open group ends with a blank line). */
    blanks: number;
    /** Whether blanks may show — the inline arm, or a paged source that is exhausted. */
    exhausted: boolean;
    /** The source's total element count, once known (positions past the resident run). */
    total: number | undefined;
    head: SheetBand | undefined;
    tail: SheetBand | undefined;
    /** Whether each group is folded, and whether a line's sub rows were opened or closed by hand (`undefined` = never touched: closed). */
    grouped?: { foldedOf: (row: SheetRowValue) => boolean; subRowsOpen?: ((lineId: string) => boolean | undefined) | undefined } | undefined;
}

/** Each failed window placed before row `i`, as body items (#853). */
function failuresAt(input: SheetBodyInput, i: number, out: SheetBodyItem[]): void {
    for (const p of input.failures ?? []) if (p.at === i) out.push({ kind: "failed", failure: p.failure });
}

/**
 * The body items, in order: head band · real rows (a failed window's band
 * where its rows would be, #853) · tail band · blanks. A grouped sheet builds
 * bands with their lines ({@link buildGroupedBody}). Under the lens the body
 * is the lens's ({@link buildLensBody}).
 */
export function buildBody(input: SheetBodyInput): SheetBodyItem[] {
    if (input.grouped !== undefined) return buildGroupedBody(input, input.grouped);
    const out: SheetBodyItem[] = [];
    if (input.head !== undefined) out.push({ kind: "band", band: input.head });
    input.rows.forEach((row, i) => {
        failuresAt(input, i, out);
        out.push({ kind: "real", position: input.positions?.[i] ?? input.rowsOffset + i, residentIndex: i, row, hit: false });
    });
    failuresAt(input, input.rows.length, out);
    if (input.tail !== undefined) out.push({ kind: "band", band: input.tail });
    if (input.exhausted) {
        const last = input.total ?? input.rowsOffset + input.rows.length;
        for (let i = 0; i < input.blanks; i++) {
            out.push({ kind: "blank", position: last + i, blankIndex: i });
        }
    }
    return out;
}

/**
 * A grouped sheet's body (#740): for each resident group its band, then —
 * unless folded — its lines, each open line's sub rows, and one blank line;
 * a LOOSE row between the groups (#846) is a plain row of its own.
 */
function buildGroupedBody(input: SheetBodyInput, grouped: NonNullable<SheetBodyInput["grouped"]>): SheetBodyItem[] {
    const out: SheetBodyItem[] = [];
    if (input.head !== undefined) out.push({ kind: "band", band: input.head });
    // Each loose row's index among the resident loose rows.
    let looseAt = 0;
    input.rows.forEach((row, i) => {
        failuresAt(input, i, out);
        const loose = isLooseRow(row) ? looseAt++ : undefined;
        groupItems(row, i, input.positions?.[i] ?? input.rowsOffset + i, false, grouped, input.blanks, out, loose);
    });
    failuresAt(input, input.rows.length, out);
    if (input.tail !== undefined) out.push({ kind: "band", band: input.tail });
    return out;
}

/**
 * One shown group's items: its band, then — unless folded — its lines, each
 * open line's sub rows, and its blank line (`blanks` > 0); a loose row (#846)
 * is one plain row. A group the lens's narrowing holds (`hit`) draws its
 * lines as matches, as a loose row the narrowing holds is one. The body, the
 * lens's body and the paged driver's window heights all come from here (#855).
 */
function groupItems(
    row: SheetRowValue,
    i: number,
    position: number,
    hit: boolean,
    grouped: NonNullable<SheetBodyInput["grouped"]>,
    blanks: number,
    out: SheetBodyItem[],
    loose?: number,
): void {
    if (isLooseRow(row)) {
        out.push({ kind: "real", position, residentIndex: i, row, hit, loose: loose ?? 0 });
        return;
    }
    const folded = grouped.foldedOf(row);
    out.push({ kind: "group", position, residentIndex: i, row, folded, count: row.lines.length });
    if (folded) return;
    row.lines.forEach((line, j) => {
        const lg: LineGroup = { row, key: line.key, index: j, number: j + 1 };
        out.push({ kind: "real", position, residentIndex: i, row: lineRowOf(row, line), hit, group: lg });
        // An open line's sub rows hang under it, opened by hand.
        const subRows = line.subRows;
        if (subRows.length === 0) return;
        const id = lineId(row.id, line.key);
        if (grouped.subRowsOpen?.(id) !== true) return;
        subRows.forEach((subRow, k) => out.push({ kind: "subRow", position, group: lg, lineId: id, subRow, index: k, count: subRows.length }));
    });
    if (blanks > 0) {
        out.push({ kind: "blank", position, blankIndex: 0, group: { row, key: "", index: row.lines.length, number: row.lines.length + 1 } });
    }
}

/** One item of the lens's layout, the local layer applied to its rows (#1349): what {@link buildLensBody} draws. */
export type LensBodyInput =
    /** A row drawn — one the narrowing holds, or one the planner added — at its position in the record. */
    | { kind: "row"; position: number; row: SheetRowValue; hit: boolean }
    /** A stretch still being read or placed. */
    | { kind: "band"; band: SheetBand }
    /** A segment whose read failed, or whose rows disagree with where e3 placed the narrowing's. */
    | { kind: "failed"; failure: SheetWindowFailure };

/**
 * The body under the lens (#1349): what it laid out over the record, in its
 * order — each row drawn and its bands. A grouped sheet's rows are its groups,
 * the records the narrowing holds: each shown group draws its band and, unless
 * folded, its lines and their open sub rows — a match's lines marked — and no
 * blank line, for a lens never invites the next row.
 *
 * @param items - The layout, the local layer applied to its rows
 * @param grouped - A grouped sheet's folds and open sub rows (`undefined` on a flat sheet)
 * @returns The body items
 */
export function buildLensBody(items: readonly LensBodyInput[], grouped: SheetBodyInput["grouped"]): SheetBodyItem[] {
    const out: SheetBodyItem[] = [];
    // Each row's index among the rows drawn — the wire context's `rowIndex` — and each loose row's among the loose rows.
    let resident = 0;
    let looseAt = 0;
    for (const item of items) {
        switch (item.kind) {
            case "band": out.push({ kind: "band", band: item.band }); break;
            case "failed": out.push({ kind: "failed", failure: item.failure }); break;
            case "row": {
                const i = resident++;
                if (grouped === undefined) {
                    out.push({ kind: "real", position: item.position, residentIndex: i, row: item.row, hit: item.hit });
                    break;
                }
                groupItems(item.row, i, item.position, item.hit, grouped, 0, out, isLooseRow(item.row) ? looseAt++ : undefined);
                break;
            }
        }
    }
    return out;
}

/** The heights a sheet draws its items at (#855): a row's, a group band's and a sub row's least height. */
export interface SheetGeometry {
    rowPx: number;
    bandPx: number;
    subRowPx: number;
}

/**
 * A body item's least height (#855): what the rows are estimated at until
 * they are measured, and what the paged driver sizes a window by.
 *
 * @param item - The body item
 * @param g - The sheet's geometry
 * @returns Its height in px
 */
export function itemPx(item: SheetBodyItem, g: SheetGeometry): number {
    switch (item.kind) {
        case "group": return g.bandPx;
        case "subRow": return g.subRowPx;
        case "failed": return Math.max(BAND_MIN_PX, item.failure.px);
        case "band": return Math.max(BAND_MIN_PX, item.band.px);
        default: return g.rowPx;
    }
}

/**
 * What one source row draws, in px (#855): the least height of the items the
 * body builds for it. A flat row — or a loose row between the groups (#846) —
 * is one row; a group is its band and, unless folded, its lines, their open
 * sub rows and its blank line when the sheet draws one. The paged driver sizes
 * a window by it, so an unloaded band is as tall as its rows will be.
 *
 * @param row - A source row
 * @param g - The sheet's geometry
 * @param grouped - A grouped sheet's folds and open sub rows (`undefined` on a flat sheet)
 * @param blanks - The grouped sheet's blank lines per group (`0` when it draws none)
 * @returns Its height in px
 */
export function drawnPx(row: SheetRowValue, g: SheetGeometry, grouped: SheetBodyInput["grouped"], blanks: number): number {
    if (grouped === undefined) return g.rowPx;
    const items: SheetBodyItem[] = [];
    groupItems(row, 0, 0, false, grouped, blanks, items);
    let px = 0;
    for (const it of items) px += itemPx(it, g);
    return px;
}

/**
 * The body with the copilot's proposed rows spliced in under their anchor
 * (B§5.2): dashed-topped hatched rows with real row numbers, excluded from
 * the row space like bands. Under a line anchor they number on within the
 * group, after the line's open sub rows.
 */
export function withProposals(
    body: readonly SheetBodyItem[],
    anchorBodyIndex: number,
    rows: readonly { cells: ReadonlyMap<string, SheetCellValue>; meta: string }[],
): SheetBodyItem[] {
    if (rows.length === 0 || anchorBodyIndex < 0 || anchorBodyIndex >= body.length) return body as SheetBodyItem[];
    const anchor = body[anchorBodyIndex]!;
    if (anchor.kind !== "real" && anchor.kind !== "blank") return body as SheetBodyItem[];
    let r = 0;
    for (let i = 0; i <= anchorBodyIndex; i++) if (isRowSpace(body[i]!)) r++;
    const anchorR = r - 1;
    const anchorNumber = anchor.group !== undefined ? anchor.group.number : anchor.position + 1;
    let at = anchorBodyIndex;
    const anchorId = anchor.kind === "real" ? anchor.row.id : undefined;
    while (anchorId !== undefined) {
        const next = body[at + 1];
        if (next?.kind !== "subRow" || next.lineId !== anchorId) break;
        at++;
    }
    const out = body.slice(0, at + 1);
    rows.forEach((p, i) => out.push({ kind: "proposal", index: i, anchorR, position: anchor.position + 1 + i, number: anchorNumber + 1 + i, grouped: anchor.group !== undefined, cells: p.cells, meta: p.meta }));
    return out.concat(body.slice(at + 1));
}

/** Whether a body item occupies the ROW space (paged bands, sub rows and proposals do not; group summaries do). */
export function isRowSpace(item: SheetBodyItem): boolean {
    return item.kind === "real" || item.kind === "blank" || item.kind === "group";
}

/** The body index of the real row (or the group band) with `id`, if resident. */
export function bodyIndexOfId(body: readonly SheetBodyItem[], id: string): number {
    return body.findIndex((it) => (it.kind === "real" || it.kind === "group") && it.row.id === id);
}

/** The synthetic id of a blank item — a padding row's by position, a group's blank line's by group. */
export function blankIdOf(item: Extract<SheetBodyItem, { kind: "blank" }>): string {
    return item.group !== undefined ? blankLineId(item.group.row.id) : blankRowId(item.position);
}

/** The last REAL row's id, if any — what an insert at the end lands after. */
export function lastRealId(body: readonly SheetBodyItem[]): string | undefined {
    for (let i = body.length - 1; i >= 0; i--) {
        const it = body[i]!;
        if (it.kind === "real") return it.row.id;
    }
    return undefined;
}

/** A mounted body item's box on the screen (px). */
export interface ItemBox {
    top: number;
    bottom: number;
}

/**
 * What sticks under the column header, read off the MOUNTED rows rather than
 * estimated offsets, so rows that grew (wrapped chips, a sub row's wrapped
 * detail) never skew it:
 *
 * - the BAND of the group the row under the header belongs to, once that band
 *   has scrolled under the header (#740, G1) — never a folded group's, which
 *   has no lines under the header to stand for, nor over a loose row (#846),
 *   which belongs to no group;
 * - under that band, the open LINE the row under the band belongs to, once
 *   the line's own row has scrolled under the band — its sub rows scroll
 *   under it, and as its last sub row leaves, the line is pushed up with it.
 *
 * An item within a pixel of an edge counts as clear of it, so a row brought
 * to sit exactly under the band stops sticking.
 *
 * @param body - The body items
 * @param boxes - The mounted items' boxes, by body index
 * @param headerBottom - The header's bottom edge, on the boxes' scale
 * @param bandPx - The sticking band's height
 * @param rowPx - A line's height when its own row is not mounted
 * @returns The sticking band's body index; the sticking line's, and the top it sits at
 */
export function stickyRows(
    body: readonly SheetBodyItem[],
    boxes: ReadonlyMap<number, ItemBox>,
    headerBottom: number,
    bandPx: number,
    rowPx: number,
): { band: number | undefined; line: { index: number; top: number } | undefined } {
    const at = (y: number): number | undefined => {
        for (const [i, b] of boxes) if (b.top <= y && y < b.bottom) return i;
        return undefined;
    };
    const u = at(headerBottom + 1);
    let band: number | undefined;
    for (let i = u ?? -1; i >= 0; i--) {
        const it = body[i]!;
        if (it.kind === "group") {
            if (!it.folded && (boxes.get(i)?.top ?? -Infinity) <= headerBottom - 1) band = i;
            break;
        }
        if (it.kind === "band" || it.kind === "failed") break;
        if (it.kind === "real" && it.loose !== undefined) break;
    }
    const group = band !== undefined ? body[band] : undefined;
    if (group?.kind !== "group") return { band, line: undefined };
    const zone = headerBottom + bandPx;
    const v = at(zone + 1);
    if (v === undefined) return { band, line: undefined };
    let l = v;
    while (l > 0 && body[l]!.kind === "subRow") l--;
    const line = body[l]!;
    const opens = (k: number): boolean => { const s = body[k]; return s?.kind === "subRow" && line.kind === "real" && s.lineId === line.row.id; };
    if (line.kind !== "real" || line.group?.row.id !== group.row.id || !opens(l + 1)) return { band, line: undefined };
    const own = boxes.get(l);
    if (own !== undefined && own.top > zone - 1) return { band, line: undefined };
    let last = l + 1;
    while (opens(last + 1)) last++;
    const height = own !== undefined ? own.bottom - own.top : rowPx;
    const end = boxes.get(last)?.bottom ?? Infinity;
    return { band, line: { index: l, top: zone + Math.min(0, end - zone - height) } };
}

// ── Sizing ────────────────────────────────────────────────────────────────

/** The blank-padding default (B§7). */
export const DEFAULT_BLANKS = 18;

/** The gutter width default (px, the §7 sheet). */
export const DEFAULT_GUTTER_PX = 80;

/** The band height (px) of a paged source's unloaded run when the ledger has no better geometry. */
export const BAND_MIN_PX = 22;

/** The bottom padding below the last blank row (px). */
export const BOTTOM_PAD_PX = 120;

/** The decoded root's density → recipe size + row height. */
export function densityOf(value: SheetRootValue): "sm" | "md" | "lg" {
    const tag = getSomeorUndefined(value.density)?.type;
    return tag === "compact" || tag === "condensed" ? "sm" : tag === "comfortable" ? "lg" : "md";
}
