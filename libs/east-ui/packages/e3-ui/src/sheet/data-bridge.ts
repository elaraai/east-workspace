/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Columns from data on the bridge (#1559) — each one's cells read at the
 * Record's day, over a row's draft or its entry before it has one, and a
 * gesture's edits to them written over the draft — and every column's marks
 * beside its cells, and a column from data's own detail of each member
 * (east-workspace#1915). A column from data is described in pass 1
 * (`describe.ts`); the bridge (`bridge.ts`) holds the two functions built here.
 *
 * A function of a column from data that declares an input for the row
 * (east-workspace#1844) is handed it whole, as a column's own mark is, and is
 * called only over a draft that is whole: until then its cells are not read,
 * and it writes nothing. One that declares none is called exactly as it was,
 * so a sheet none of whose functions takes the row builds what it built
 * before the row was offered.
 *
 * @packageDocumentation
 */

import {
    DateTimeType,
    East,
    OptionType,
    StringType,
    defaultValue,
    isTypeEqual,
    none,
    some,
    variant,
    type ArrayType,
    type BlockBuilder,
    type EastType,
    type ExprType,
    type FunctionType,
    type NullType,
    type StructType,
    type SubtypeExprOrValue,
    type VariantType,
} from "@elaraai/east";

import { RecordChangeType, SheetCellType, SheetReadFromType, SheetVariantCellType, type RecordMarkType, SHEET_UNREAD_CELL, sheetRuleCell } from "./types.js";
import type { SheetRegisterMembersType } from "./link.js";
import { buildDraftLift } from "./context-bridge.js";
import { buildComplete } from "./actions.js";
import { SheetDraftFieldType, SheetDraftTypeFor } from "./transactions.js";
import { NULL_CELL, SheetCellsType, cellOfFieldValue, cellOfPayload, optionPayload, typeOf, type SheetColumnMeta } from "./column-meta.js";
import { emitVariantRuleCells, projectVariantValue } from "./variant.js";
import type { SheetBridge } from "./bridge.js";

/** The registers columns from data are made from, by name: each one's members, held once in the sheet's block. @internal */
export type SheetDataMembers = ReadonlyMap<string, ExprType<typeof SheetRegisterMembersType>>;

/**
 * Those of them keyed by another type than String, by name: each member's key at
 * the register's type, in its members' order, held once — what a column's
 * functions take a member's key as (east-workspace#1747).
 *
 * @internal
 */
export type SheetDataMemberKeys = ReadonlyMap<string, ExprType<ArrayType<EastType>>>;

/** A block a member's cells are written in, whatever the function it sits in returns. */
type SheetAnyBlock = BlockBuilder<EastType>;

/** A draft's field: its value, missing, or text no column could read. */
type SheetDraftField = VariantType<{ value: EastType; missing: NullType; invalid: StringType }>;

/** A column from data's function, called with the arguments it declares: those it is always handed, and the row after them where it takes it. */
type SheetDataCall = (...args: readonly unknown[]) => ExprType<EastType>;

/** The arguments a column from data's function is called with: those it is always handed, and the row after them where it is given one. */
function handed(args: readonly unknown[], row: ExprType<StructType> | undefined): readonly unknown[] {
    return row === undefined ? args : [...args, row];
}

/**
 * A member's value as its column's cell draws it: a key by its text — a
 * register's of another type than String as East prints it (east-workspace#1747),
 * a variant's case by its step's key — a change by its moment, any other value
 * as its kind's payload — an `Option`'s none the blank cell.
 */
function memberCell(
    meta: SheetColumnMeta,
    valueType: EastType,
    value: ExprType<EastType>,
    boundRegisters?: ReadonlyMap<string, ExprType<typeof SheetRegisterMembersType>>,
): ExprType<SheetCellType> {
    const own = optionPayload(valueType);
    const change = isTypeEqual(own ?? valueType, RecordChangeType);
    const cellOf = (v: ExprType<EastType>): ExprType<SheetCellType> => meta.variant !== undefined
        ? projectVariantValue(meta.variant, v as ExprType<VariantType>, boundRegisters)
        : meta.keys !== undefined
            ? cellOfPayload("String", meta.keys.encode(v) as ExprType<EastType>)
            : cellOfPayload(meta.cellTag, change ? (v as unknown as ExprType<RecordChangeType>).at as ExprType<EastType> : v);
    if (own === undefined) return cellOf(value);
    return (value as unknown as ExprType<OptionType<EastType>>).match({
        some: (_$, v) => cellOf(v as ExprType<EastType>),
        none: (_$) => NULL_CELL,
    }) as ExprType<SheetCellType>;
}

/** A member's cells under its wire column's key: its value's, an audit's who and what, and a variant's summary/detail when defined. */
function insertMember(
    $: SheetAnyBlock,
    cells: ExprType<typeof SheetCellsType>,
    meta: SheetColumnMeta,
    valueType: EastType,
    key: ExprType<StringType>,
    value: ExprType<EastType>,
    wholeRow?: ExprType<OptionType<StructType>>,
    boundRegisters?: ReadonlyMap<string, ExprType<typeof SheetRegisterMembersType>>,
): void {
    const held = $.const(value, valueType);
    $(cells.insert(key, memberCell(meta, valueType, held, boundRegisters)));
    const hasRuleCells = meta.variant !== undefined && (meta.variant.hasSummary || meta.variant.cases.some((c) => c.detailFn !== undefined));
    if (hasRuleCells && wholeRow !== undefined) {
        const vmeta = meta.variant!;
        $.match(wholeRow, {
            some: ($r, row) => {
                if (optionPayload(valueType) === undefined) {
                    emitVariantRuleCells($r as unknown as BlockBuilder<EastType>, vmeta, key, held as unknown as ExprType<VariantType>, row as ExprType<StructType>, cells);
                } else {
                    $r.match(held as unknown as ExprType<OptionType<VariantType>>, {
                        some: ($v, inner) => emitVariantRuleCells($v as unknown as BlockBuilder<EastType>, vmeta, key, inner, row as ExprType<StructType>, cells),
                    });
                }
            },
        });
    }
    if (meta.kind !== "audit") return;
    const says = ($2: SheetAnyBlock, change: ExprType<RecordChangeType>): void => {
        $2(cells.insert(East.str`$by:${key}`, cellOfPayload("String", change.by as ExprType<EastType>)));
        $2(cells.insert(East.str`$verb:${key}`, cellOfPayload("String", change.verb as ExprType<EastType>)));
    };
    if (optionPayload(valueType) === undefined) says($, held as unknown as ExprType<RecordChangeType>);
    else $.match(held as unknown as ExprType<OptionType<RecordChangeType>>, { some: ($2, change) => says($2 as unknown as SheetAnyBlock, change) });
}

/** A cell's mark, as the two cells beside it (`sheetRuleCell`'s): its words, and whether it locks the cell. */
function insertMark($: SheetAnyBlock, cells: ExprType<typeof SheetCellsType>, key: ExprType<StringType>, mark: ExprType<OptionType<typeof RecordMarkType>>): void {
    $.match(mark, {
        some: ($2, given) => {
            $2(cells.insert(East.str`$mark:${key}`, cellOfPayload("String", given.match({ note: (_$3, words) => words, lock: (_$3, words) => words }) as ExprType<EastType>)));
            $2(cells.insert(East.str`$lock:${key}`, cellOfPayload("Boolean", given.hasTag("lock") as ExprType<EastType>)));
        },
    });
}

/**
 * A member's detail, as the cell beside its own (`sheetRuleCell`'s): the words its column's `detail` says of it — an
 * `Option`'s none the blank cell, which says nothing.
 */
function insertDetail($: SheetAnyBlock, cells: ExprType<typeof SheetCellsType>, key: ExprType<StringType>, words: ExprType<EastType>, optional: boolean): void {
    $(cells.insert(East.str`$detail:${key}`, cellOfFieldValue("String", words, optional)));
}

/**
 * A member's cell as the value its column's `write` takes — `some` of it, or
 * `none` where the cell writes nothing: text no column could read — a key's
 * text no key of its type prints as among it — a cell of another kind, or a
 * blank where the value is no `Option`, which has nowhere to hold one. A blank
 * where it is one writes `none`.
 */
function writtenValue(meta: SheetColumnMeta, own: EastType, clears: boolean, cell: ExprType<SheetCellType>): ExprType<OptionType<EastType>> {
    const out = OptionType(clears ? OptionType(own) : own);
    const nothing = East.value(none, out);
    const given = (v: ExprType<EastType>): ExprType<OptionType<EastType>> => East.value(some(clears ? some(v) : v) as never, out);
    return cell.match({
        Null: (_$: unknown) => (clears ? East.value(some(none) as never, out) : nothing),
        [meta.cellTag]: (_$: unknown, payload: ExprType<EastType>) => (meta.variant !== undefined
            ? meta.variant.decode(payload as unknown as ExprType<typeof SheetVariantCellType>).match({
                some: (_$2, v) => given(v as ExprType<EastType>),
                none: (_$2) => nothing,
            })
            : meta.keys === undefined ? given(payload)
                : meta.keys.decode(payload as ExprType<StringType>).match({
                    some: (_$2, v) => given(v as ExprType<EastType>),
                    none: (_$2) => nothing,
                })),
    } as never, (_$: unknown) => nothing) as ExprType<OptionType<EastType>>;
}

/**
 * Compile a row's cells at a day (#1559): each column from data's — every
 * member's value through its column's `read` — every column's marks, and
 * each meter's max and tone (east-workspace#1730), read over the row's draft,
 * or over its entry before it has one. A field not yet set shows nothing, nor
 * one holding text no column could read; a mark, a max and a tone over the
 * row read it once its draft is whole. Each meter is read apart: one whose
 * max or tone throws over the row holds the error's message under its max, a
 * String, and the row's marks and its other meters are read all the same. A
 * mark, or a column from data, that throws over the row leaves the error's
 * message under {@link SHEET_UNREAD_CELL}, and the row's meters are read all
 * the same (east-workspace#1734's review). A column from data's `read` or
 * `mark` that takes the row (east-workspace#1844) is handed the row the marks
 * read, and reads nothing until the draft is whole. A column from data's
 * `detail` handed its member (east-workspace#1915) is read where its cell is,
 * under the cell's own detail key, and takes the row as its mark does.
 *
 * @param rowType - The row type
 * @param metas - The declared columns, for their marks and meters
 * @param dataMetas - The columns from data
 * @param members - Each register they are made from, its members held once
 * @param memberKeys - Each of those keyed by another type than String, its members' keys at it
 * @returns What a row is read over, and the day → its cells
 */
export function buildCellsAt(
    rowType: StructType, metas: readonly SheetColumnMeta[], dataMetas: readonly SheetColumnMeta[], members: SheetDataMembers, memberKeys: SheetDataMemberKeys,
): NonNullable<SheetBridge["cellsAt"]> {
    const draftType = SheetDraftTypeFor(rowType) as StructType;
    const lift = buildDraftLift(rowType) as unknown as ExprType<FunctionType<[StructType], StructType>>;
    const marked = metas.filter((m) => m.mark !== undefined);
    const metered = metas.filter((m) => m.meter !== undefined);
    // A column from data's `read`, `mark`, `detail` or variant `summary` that takes the row reads it whole, as the marks and the meters do.
    const rowed = dataMetas.some((m) => m.data!.row.read || m.data!.row.mark || m.data!.row.detail || m.variant?.hasSummary === true || m.variant?.cases.some((c) => c.detailFn !== undefined) === true);
    const complete = marked.length > 0 || metered.length > 0 || rowed ? buildComplete(rowType) : undefined;
    return East.function([SheetReadFromType, DateTimeType], SheetCellsType, ($, from, day) => {
        const cells = $.let(new Map<string, never>(), SheetCellsType);
        const toDraft = $.const(lift);
        const draft = $.const(from.match({
            entry: (_$2, bytes) => toDraft(bytes.decodeBeast(rowType, "v2")),
            draft: (_$2, bytes) => bytes.decodeBeast(draftType, "v2"),
        }), draftType);
        // A mark or a column from data that throws over the row says why under the row's unread cell, which locks every
        // marked cell, and the meters are read all the same: a throw that left the function lost them too.
        const unread = (message: ExprType<StringType>) => cells.insertOrUpdate(SHEET_UNREAD_CELL, cellOfPayload("String", message as ExprType<EastType>));
        // The row whole, held once where a column from data's function takes it: `none` until the draft is.
        let wholeRow: ExprType<OptionType<StructType>> | undefined;
        if (complete !== undefined) {
            const whole = $.const(complete);
            if (rowed) wholeRow = $.const(whole(draft), OptionType(rowType));
            if (marked.length > 0 || metered.length > 0) $.match(wholeRow ?? whole(draft), {
                some: ($2, row) => {
                    if (marked.length > 0) {
                        $2.try(($3) => {
                            for (const m of marked) {
                                const mark = $3.const(m.mark!);
                                insertMark($3 as unknown as SheetAnyBlock, cells, East.value(m.key, StringType), mark(row, day));
                            }
                        }).catch(($3, message) => {
                            $3(unread(message));
                        });
                    }
                    // A meter's max and its tone's name, beside its value's cell — each meter read apart: one whose max or
                    // tone throws over the row holds the error's message under its max instead.
                    for (const m of metered) {
                        const meter = m.meter!;
                        const max = $2.const(meter.max);
                        const tone = meter.tone !== undefined ? $2.const(meter.tone) : undefined;
                        const maxKey = sheetRuleCell("max", m.key);
                        $2.try(($3) => {
                            // Both read before either is written: a tone that throws leaves no max behind it.
                            const read = $3.const(max(row));
                            const named = tone !== undefined ? $3.const(tone(row)) : undefined;
                            $3(cells.insert(maxKey, cellOfPayload("Float", read as ExprType<EastType>)));
                            if (named !== undefined) $3(cells.insert(sheetRuleCell("tone", m.key), cellOfPayload("String", named as ExprType<EastType>)));
                        }).catch(($3, message) => {
                            $3(cells.insertOrUpdate(maxKey, cellOfPayload("String", message as ExprType<EastType>)));
                        });
                    }
                },
            });
        }
        /**
         * What a function of a column from data reads, where it runs: with no row where it takes none, and with the row —
         * once the draft is whole, and not at all until then — where it takes one.
         */
        const overRow = ($b: SheetAnyBlock, takes: boolean, body: ($b: SheetAnyBlock, row: ExprType<StructType> | undefined) => void): void => {
            if (!takes) { body($b, undefined); return; }
            $b.match(wholeRow!, { some: ($whole, row) => { body($whole as unknown as SheetAnyBlock, row as ExprType<StructType>); } });
        };
        const drafted = draft as unknown as Record<string, ExprType<SheetDraftField>>;
        // Each column from data read over the row; one whose `read` or `mark` throws says why under the unread cell.
        if (dataMetas.length > 0) {
            $.try(($read) => {
                for (const m of dataMetas) {
                    const data = m.data!;
                    // Whether its members' detail gives an `Option` of its words.
                    const detailOptional = data.detail !== undefined && optionPayload((typeOf(data.detail) as FunctionType).output as EastType) !== undefined;
                    $read.match(drafted[m.field]!, {
                        value: ($2, value) => {
                            if (data.from === "register") {
                                const read = $2.const(data.read as unknown as ExprType<FunctionType<[EastType, EastType, DateTimeType], EastType>>) as unknown as SheetDataCall;
                                const mark = data.mark !== undefined
                                    ? $2.const(data.mark as unknown as ExprType<FunctionType<[EastType, EastType, DateTimeType], OptionType<typeof RecordMarkType>>>) as unknown as SheetDataCall
                                    : undefined;
                                const detail = data.detail !== undefined
                                    ? $2.const(data.detail as unknown as ExprType<FunctionType<[EastType, EastType, DateTimeType], EastType>>) as unknown as SheetDataCall
                                    : undefined;
                                const typed = memberKeys.get(data.register);
                                overRow($2 as unknown as SheetAnyBlock, data.row.read, ($members, readRow) => {
                                    $members.for(members.get(data.register)!, ($3, member, at) => {
                                        const key = $3.const(East.str`${m.key}:${member.key}`);
                                        // The member's key as the column's functions take it: at its register's type.
                                        const memberKey = typed === undefined ? member.key as ExprType<EastType> : $3.const(typed.get(at));
                                        insertMember($3 as unknown as SheetAnyBlock, cells, m, data.valueType, key, read(...handed([value, memberKey, day], readRow)), wholeRow, members);
                                        // A mark that takes the row reads the one its `read` was handed, else waits for the draft to be whole itself.
                                        if (mark !== undefined) overRow($3 as unknown as SheetAnyBlock, data.row.mark && readRow === undefined, ($mark, markRow) => {
                                            insertMark($mark, cells, key, mark(...handed([value, memberKey, day], data.row.mark ? readRow ?? markRow : undefined)) as unknown as ExprType<OptionType<typeof RecordMarkType>>);
                                        });
                                        // The member's own detail (east-workspace#1915), read where its cell is: with the row as its mark is.
                                        if (detail !== undefined) overRow($3 as unknown as SheetAnyBlock, data.row.detail && readRow === undefined, ($detail, detailRow) => {
                                            insertDetail($detail, cells, key, detail(...handed([value, memberKey, day], data.row.detail ? readRow ?? detailRow : undefined)), detailOptional);
                                        });
                                    });
                                });
                                return;
                            }
                            const read = $2.const(data.read as unknown as ExprType<FunctionType<[EastType, DateTimeType], StructType>>) as unknown as SheetDataCall;
                            overRow($2 as unknown as SheetAnyBlock, data.row.read, ($fields, readRow) => {
                                const struct = $fields.const(read(...handed([value, day], readRow)) as ExprType<StructType>, data.structType) as unknown as Record<string, ExprType<EastType>>;
                                const marker = data.mark !== undefined
                                    ? $fields.const(data.mark as unknown as ExprType<FunctionType<[EastType, DateTimeType], OptionType<typeof RecordMarkType>>>) as unknown as SheetDataCall
                                    : undefined;
                                // One mark over the whole field, on each of its columns — or, handed each struct field's name, that
                                // column's own (east-workspace#1844) — read here unless it takes a row its `read` was not handed.
                                const waits = data.row.mark && readRow === undefined;
                                /** A column's own mark, where the mark is handed each struct field's name. */
                                const markOf = (name: string, markRow: ExprType<StructType> | undefined): ExprType<OptionType<typeof RecordMarkType>> =>
                                    marker!(...handed([value, East.value(name, StringType), day], markRow)) as unknown as ExprType<OptionType<typeof RecordMarkType>>;
                                const mark = marker !== undefined && !waits && !data.markEach
                                    ? $fields.const(marker(...handed([value, day], data.row.mark ? readRow : undefined)) as unknown as ExprType<OptionType<typeof RecordMarkType>>)
                                    : undefined;
                                // Each column's own detail (east-workspace#1915), by its struct field's name: read here unless it
                                // takes a row its `read` was not handed.
                                const says = data.detail !== undefined
                                    ? $fields.const(data.detail as unknown as ExprType<FunctionType<[EastType, StringType, DateTimeType], EastType>>) as unknown as SheetDataCall
                                    : undefined;
                                const detailWaits = data.row.detail && readRow === undefined;
                                const detailOf = (name: string, detailRow: ExprType<StructType> | undefined): ExprType<EastType> =>
                                    says!(...handed([value, East.value(name, StringType), day], detailRow));
                                const keys: ExprType<StringType>[] = [];
                                for (const member of data.members) {
                                    const key = $fields.const(`${m.key}:${member.name}`, StringType);
                                    insertMember($fields, cells, m, member.valueType, key, struct[member.name]!, wholeRow, members);
                                    if (mark !== undefined) insertMark($fields, cells, key, mark);
                                    else if (marker !== undefined && !waits) insertMark($fields, cells, key, markOf(member.name, data.row.mark ? readRow : undefined));
                                    if (says !== undefined && !detailWaits) insertDetail($fields, cells, key, detailOf(member.name, data.row.detail ? readRow : undefined), detailOptional);
                                    keys.push(key);
                                }
                                // A mark that takes the row over a `read` that takes none: read once the draft is whole.
                                if (marker !== undefined && waits) {
                                    overRow($fields, true, ($mark, markRow) => {
                                        if (data.markEach) {
                                            data.members.forEach((member, at) => insertMark($mark, cells, keys[at]!, markOf(member.name, markRow)));
                                            return;
                                        }
                                        const late = $mark.const(marker(value, day, markRow) as unknown as ExprType<OptionType<typeof RecordMarkType>>);
                                        for (const key of keys) insertMark($mark, cells, key, late);
                                    });
                                }
                                // A detail that takes the row over a `read` that takes none: read once the draft is whole.
                                if (says !== undefined && detailWaits) {
                                    overRow($fields, true, ($detail, detailRow) => {
                                        data.members.forEach((member, at) => insertDetail($detail, cells, keys[at]!, detailOf(member.name, detailRow), detailOptional));
                                    });
                                }
                            });
                        },
                    });
                }
            }).catch(($read, message) => {
                $read(unread(message));
            });
        }
        return cells;
    }) as unknown as NonNullable<SheetBridge["cellsAt"]>;
}

/**
 * Compile a gesture's writes through the columns from data (#1559): each cell
 * the gesture changed — one its wire row holds that differs from what the
 * column's `read` gave over the field before the gesture — written through
 * its column's `write`, in the columns' order, each over the field as the
 * writes before it left it, whichever column made them. A field not yet set —
 * a new row's — starts from its type's default, written or not: no person can
 * set it but through its members, and a row is complete before any is typed
 * in. One holding text no column could read takes none.
 *
 * A function that takes the row (east-workspace#1844) is handed it whole: a
 * `read` telling what a cell showed, the row before the gesture; a `write`,
 * and the `read` a struct's fields are set over, the row as the gesture's
 * other cells and the writes before it leave it, the field being written as
 * that write is handed it. While that row is not whole — a field it needs
 * missing, or holding text no column could read — nothing is written through
 * such a function, and a cell whose `read` had no whole row before the
 * gesture showed nothing.
 *
 * @param rowType - The row type
 * @param dataMetas - The columns from data
 * @param members - Each register they are made from, its members held once
 * @param memberKeys - Each of those keyed by another type than String, its members' keys at it
 * @returns The gesture's cells, the draft before it, the draft its cells decode to and the day → the draft; `undefined` where no column from data writes
 * @internal
 */
export function buildWriteData(
    rowType: StructType, dataMetas: readonly SheetColumnMeta[], members: SheetDataMembers, memberKeys: SheetDataMemberKeys,
): NonNullable<SheetBridge["writeData"]> | undefined {
    const byField = new Map<string, SheetColumnMeta[]>();
    for (const m of dataMetas) if (m.data!.write !== undefined) byField.set(m.field, [...(byField.get(m.field) ?? []), m]);
    if (byField.size === 0) return undefined;
    const draftType = SheetDraftTypeFor(rowType) as StructType;
    const fields = rowType.fields as Record<string, EastType>;
    const names = Object.keys(fields);
    // A field not yet set starts from its type's default; one of a type with none — a function — is never written.
    const blankOf = (fieldType: EastType): { value: unknown } | undefined => {
        try {
            return { value: defaultValue(fieldType) };
        } catch {
            return undefined;
        }
    };
    // Whether a column's writes read the row: its `write`, or the `read` that says what a cell showed.
    const rowed = (m: SheetColumnMeta): boolean => m.data!.row.read || m.data!.row.write;
    const complete = [...byField.values()].some((family) => family.some(rowed)) ? buildComplete(rowType) : undefined;
    return East.function([SheetCellsType, OptionType(draftType), draftType, DateTimeType], draftType, ($, cells, base, decoded, day) => {
        const drafted = decoded as unknown as Record<string, ExprType<EastType>>;
        const out: Record<string, unknown> = Object.fromEntries(names.map((name) => [name, drafted[name]]));
        const whole = complete !== undefined ? $.const(complete) : undefined;
        // The row before the gesture, whole: what a `read` that takes the row was handed for the cells it showed.
        const rowBefore = whole !== undefined ? $.const(base.match({
            some: (_$2, draft) => whole(draft as never),
            none: (_$2) => East.value(none, OptionType(rowType)),
        }), OptionType(rowType)) : undefined;
        // The fields whose writes are done, each as they left it.
        const written = new Set<string>();
        /** A field of the draft as the writes so far leave it: one written, as written; one still to be, not yet set, its type's default. */
        const soFar = (name: string): unknown => {
            if (written.has(name) || !byField.has(name)) return out[name];
            const blank = blankOf(fields[name]!);
            const draftField = SheetDraftFieldType(fields[name]!);
            const held = drafted[name]! as unknown as ExprType<SheetDraftField>;
            return blank === undefined ? held : held.match({
                missing: (_$2) => East.value(variant("value", blank.value) as never, draftField) as unknown as ExprType<SheetDraftField>,
            }, (_$2) => held);
        };
        /** The row with one field as a write is handed it. */
        const withField = (row: ExprType<StructType>, name: string, field: ExprType<EastType>): ExprType<StructType> =>
            East.value(Object.fromEntries(names.map((n) => [n, n === name ? field : (row as unknown as Record<string, ExprType<EastType>>)[n]])) as SubtypeExprOrValue<StructType>, rowType);
        for (const [name, family] of byField) {
            const fieldType = fields[name]!;
            const draftField = SheetDraftFieldType(fieldType);
            const blank = blankOf(fieldType);
            const seed = East.value((blank === undefined ? none : some(blank.value)) as never, OptionType(fieldType)) as ExprType<OptionType<EastType>>;
            const start = $.const(drafted[name]! as never, draftField) as unknown as ExprType<SheetDraftField>;
            // The field before the gesture, which the cells it showed were read over.
            const before = $.const(base.match({
                some: (_$2, draft) => (draft as unknown as Record<string, ExprType<EastType>>)[name]!,
                none: (_$2) => East.value(variant("missing", null), draftField),
            }) as never, draftField) as unknown as ExprType<SheetDraftField>;
            // The field as each write leaves it.
            const now = $.let(start.match({
                value: (_$2, v) => East.value(some(v) as never, OptionType(fieldType)),
                missing: (_$2) => seed,
                invalid: (_$2) => East.value(none, OptionType(fieldType)),
            }), OptionType(fieldType));
            const wrote = $.let(false);
            // The row a write of this field is handed, less the field itself: whole as the gesture's other cells and the
            // writes before this field's leave it, `none` until it is.
            const rowNow = whole !== undefined && family.some(rowed)
                ? $.const(whole(East.value(Object.fromEntries(names.map((n) => [n, soFar(n)])) as SubtypeExprOrValue<StructType>, draftType)), OptionType(rowType))
                : undefined;
            /**
             * What writes the field, where it runs: with no row where its function takes none, and with the row — the field
             * in it as the write is handed it, once the row is whole, and not at all until then — where it takes one.
             */
            const overRow = ($b: SheetAnyBlock, takes: boolean, field: ExprType<EastType>, body: ($b: SheetAnyBlock, row: ExprType<StructType> | undefined) => void): void => {
                if (!takes) { body($b, undefined); return; }
                $b.match(rowNow!, { some: ($whole, row) => { body($whole as unknown as SheetAnyBlock, $whole.const(withField(row as ExprType<StructType>, name, field), rowType)); } });
            };
            for (const m of family) {
                const data = m.data!;
                if (data.from === "register") {
                    const own = optionPayload(data.valueType) ?? data.valueType;
                    const read = $.const(data.read as unknown as ExprType<FunctionType<[EastType, EastType, DateTimeType], EastType>>) as unknown as SheetDataCall;
                    const write = $.const(data.write as unknown as ExprType<FunctionType<[EastType, EastType, EastType, DateTimeType], EastType>>) as unknown as SheetDataCall;
                    const typed = memberKeys.get(data.register);
                    $.for(members.get(data.register)!, ($2, member, at) => {
                        const key = $2.const(East.str`${m.key}:${member.key}`);
                        // The member's key as the column's functions take it: at its register's type.
                        const memberKey = typed === undefined ? member.key as ExprType<EastType> : $2.const(typed.get(at));
                        $2.match(cells.tryGet(key), {
                            some: ($3, cell) => {
                                // What the cell showed: its `read` over the field before the gesture — and the row then, whole, where it takes one.
                                const shown = $3.const(before.match({
                                    value: (_$4, v) => (data.row.read
                                        ? rowBefore!.match({
                                            some: (_$5, row) => memberCell(m, data.valueType, read(v, memberKey, day, row)),
                                            none: (_$5) => NULL_CELL,
                                        }) as ExprType<SheetCellType>
                                        : memberCell(m, data.valueType, read(v, memberKey, day))),
                                }, (_$4) => NULL_CELL), SheetCellType);
                                $3.if(East.notEqual(cell, shown), ($4) => {
                                    $4.match(writtenValue(m, own, data.clears, cell), {
                                        some: ($5, given) => {
                                            $5.match(now, {
                                                some: ($6, field) => {
                                                    overRow($6 as unknown as SheetAnyBlock, data.row.write, field as ExprType<EastType>, ($7, row) => {
                                                        $7.assign(now, some(write(...handed([field, memberKey, given, day], row))) as never);
                                                        $7.assign(wrote, true);
                                                    });
                                                },
                                            });
                                        },
                                    });
                                });
                            },
                        });
                    });
                    continue;
                }
                // A struct's fields: each changed one set on the struct as drafted so far, then the struct written once.
                const read = $.const(data.read as unknown as ExprType<FunctionType<[EastType, DateTimeType], StructType>>) as unknown as SheetDataCall;
                const write = $.const(data.write as unknown as ExprType<FunctionType<[EastType, StructType, DateTimeType], EastType>>) as unknown as SheetDataCall;
                const structNames = Object.keys(data.structType.fields);
                const structType = data.structType;
                // What the cells showed: the struct its `read` gave over the field before the gesture — and the row then, whole, where it takes one.
                const shownStruct = $.const(before.match({
                    value: (_$2, v) => (data.row.read
                        ? rowBefore!.match({
                            some: (_$3, row) => East.value(some(read(v, day, row)) as never, OptionType(structType)),
                            none: (_$3) => East.value(none, OptionType(structType)),
                        }) as ExprType<OptionType<StructType>>
                        : East.value(some(read(v, day)) as never, OptionType(structType))),
                }, (_$2) => East.value(none, OptionType(structType))), OptionType(structType));
                $.match(now, {
                    some: ($2, field) => {
                        overRow($2 as unknown as SheetAnyBlock, rowed(m), field as ExprType<EastType>, ($fields, row) => {
                            const next = $fields.let(read(...handed([field, day], data.row.read ? row : undefined)) as ExprType<StructType>, structType);
                            const touched = $fields.let(false);
                            for (const member of data.members) {
                                const own = optionPayload(member.valueType) ?? member.valueType;
                                $fields.match(cells.tryGet(`${m.key}:${member.name}`), {
                                    some: ($3, cell) => {
                                        const shown = $3.const(shownStruct.match({
                                            some: (_$4, s) => memberCell(m, member.valueType, (s as unknown as Record<string, ExprType<EastType>>)[member.name]!),
                                            none: (_$4) => NULL_CELL,
                                        }), SheetCellType);
                                        $3.if(East.notEqual(cell, shown), ($4) => {
                                            $4.match(writtenValue(m, own, member.clears, cell), {
                                                some: ($5, given) => {
                                                    const held = next as unknown as Record<string, ExprType<EastType>>;
                                                    $5.assign(next, East.value(Object.fromEntries(structNames.map((n) => [n, n === member.name ? given : held[n]])) as never, structType));
                                                    $5.assign(touched, true);
                                                },
                                            });
                                        });
                                    },
                                });
                            }
                            $fields.if(touched, ($3) => {
                                $3.assign(now, some(write(...handed([field, next, day], data.row.write ? row : undefined))) as never);
                                $3.assign(wrote, true);
                            });
                        });
                    },
                });
            }
            // Unwritten, a field not yet set is its type's default all the same.
            const unwritten = blank === undefined ? start : start.match({
                missing: (_$2) => East.value(variant("value", blank.value) as never, draftField) as unknown as ExprType<SheetDraftField>,
            }, (_$2) => start);
            out[name] = wrote.ifElse(
                (_$2) => East.value(variant("value", now.unwrap("some")) as never, draftField),
                (_$2) => unwritten,
            );
            written.add(name);
        }
        return East.value(out as SubtypeExprOrValue<StructType>, draftType);
    }) as unknown as NonNullable<SheetBridge["writeData"]>;
}
