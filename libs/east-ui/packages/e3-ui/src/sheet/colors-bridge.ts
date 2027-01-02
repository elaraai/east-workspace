/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A sheet's colourings (east-workspace#2172): what goes on the wire for its
 * rows' and its groups' (`coloringsOf`), and the one function a row answers
 * them by, over its entry or its draft ({@link SheetRowColorsType}).
 *
 * A grouped sheet has two kinds of row. Its groups are the record's own rows,
 * so an index of the record answers for their fields. Its lines stand inside
 * them, in no index: read whole, their values and their ends are those of
 * every group's lines and of the loose rows, and read a page at a time they
 * are the app's to give.
 *
 * A row's entry is read as a draft holding every field, so a saved row and its
 * draft are asked the same way:
 *
 * - a colouring by a field reads that field of the draft alone. It counts as
 *   soon as the draft holds it, and a field missing, or holding text no column
 *   could read, is no value;
 * - one by a function, or by conditions, is asked of the row whole — a group
 *   of itself and its every line — and answers nothing until it is;
 * - each is asked in a `try` of its own, as a kind's are (`colorsEvalOf`): one
 *   that throws answers no value, and costs the row nothing else.
 *
 * @packageDocumentation
 */

import {
    ArrayType, East, Expr, OptionType, none, some, variant,
    type BlockBuilder, type DictType, type EastType, type ExprType, type FunctionType, type NullType, type StringType, type StructType,
    type SubtypeExprOrValue, type VariantType,
} from "@elaraai/east";
import { ColorSchemeType, type TickFormatType } from "@elaraai/east-ui/internal";
import { ColoringMemberType, coloringsOf, type ColoringList, type ColoringRegister, type ColoringRows, type ResolvedColorings } from "../color/resolve.js";
import { buildComplete, buildCompleteGroup } from "./actions.js";
import type { SheetEntryVariant, SheetHold } from "./bridge.js";
import type { SheetColumnMeta } from "./column-meta.js";
import { buildDraftLift } from "./context-bridge.js";
import { SheetDraftEntryTypeFor, SheetDraftGroupTypeFor } from "./drafts.js";
import { dedupeMembers, type SheetRegisterValue } from "./registers.js";
import { SheetDraftTypeFor } from "./transactions.js";
import { SheetGroupType, SheetReadFromType, SheetRowColorsType } from "./types.js";

/** What a row answers to each of one kind's colourings. */
const AnswersType = SheetRowColorsType.fields.row;
/** What a row answers to one: none while its draft cannot answer it yet. */
const AnswerType = AnswersType.value;
/** One colouring's answer, of a row or of its field's value. */
type ColoringAnswer = ResolvedColorings["of"][number];

/** A draft's field: its value, missing, or text no column could read. */
type DraftField = VariantType<{ value: EastType; missing: NullType; invalid: StringType }>;

/** A kind's answers over a row's draft. */
type AnswersOf = ExprType<FunctionType<[StructType], typeof AnswersType>>;

/** What a sheet's colourings are settled from. @internal */
export interface SheetColorsInput {
    /** The rows' `color`: a flat sheet's, or a grouped one's lines' and loose rows'. */
    readonly color: ColoringList;
    /** The source row's type: the row, the group, or on a source with loose rows their entry (#846). */
    readonly rowType: EastType;
    /** The type the columns are declared over: the row, or the line. */
    readonly lineType: StructType;
    /** The declared columns, described: which draw a field from a register, and which print one with a format. */
    readonly metas: readonly SheetColumnMeta[];
    /** The registers, by name, the driver's and each cycle's steps among them. */
    readonly registers: Readonly<Record<string, SheetRegisterValue>>;
    /** A grouped sheet's groups: their `color`, their type, the field holding their lines, whether loose rows stand between them, and their cells. */
    readonly group?: {
        readonly color: ColoringList; readonly rowType: StructType; readonly lines: string; readonly loose: boolean; readonly metas: readonly SheetColumnMeta[];
    } | undefined;
    /** The `rows` source of the sheet's slice, whose handle answers for the record's own fields; `undefined` for rows read through none. */
    readonly part: ExprType<StructType> | undefined;
    /** The source's every row, where they are read whole; `undefined` for rows read a page at a time. */
    readonly whole: ExprType<ArrayType<EastType>> | ExprType<DictType<EastType, EastType>> | undefined;
    /** Binds a value once in the block the sheet is built in ({@link SheetHold}). */
    readonly hold: SheetHold;
}

/** A sheet's colourings, settled: what its root and its group carry. @internal */
export interface SheetColors {
    /** The rows' `colorings`. */
    readonly rows: ResolvedColorings["colorings"];
    /** The groups' `colorings`; empty on a flat sheet. */
    readonly groups: ResolvedColorings["colorings"];
    /** What a row answers to each, over its entry or its draft; `undefined` where neither lists one. */
    readonly colorsOf: ExprType<FunctionType<[SheetReadFromType], SheetRowColorsType>> | undefined;
}

/**
 * The registers a kind's fields are drawn from, one member to a cell: a column
 * showing a projection of the row draws no field, and a set's and a link's
 * field holds several members as they are typed.
 *
 * A member's text is what the field holds of it, as East prints it: its key,
 * read back where the cell holds another type's key as its text.
 */
function registersOf(metas: readonly SheetColumnMeta[], registers: SheetColorsInput["registers"]): ColoringRegister[] {
    return metas.flatMap((meta) => {
        if (meta.register === undefined || meta.form !== undefined || meta.derived !== undefined) return [];
        const { keys } = meta;
        const members = dedupeMembers(registers[meta.register]!.members);
        return [{
            field: meta.field,
            members: members.filterMap((_$, member) => {
                const given = (value: ExprType<StringType>) => East.value(
                    some({ value, label: member.label, tone: East.value(member.tone, OptionType(ColorSchemeType)) }), OptionType(ColoringMemberType));
                if (keys === undefined) return given(East.print(member.key));
                return keys.decode(member.key).match({
                    some: (_$2, key) => given(East.print(key as ExprType<EastType>)),
                    none: (_$2) => East.value(none, OptionType(ColoringMemberType)),
                });
            }) as unknown as ColoringRegister["members"],
        }];
    });
}

/** The fields a kind's columns print with a number format of their own. */
function printedOf(metas: readonly SheetColumnMeta[]): NonNullable<ColoringRows["printed"]> {
    return metas.flatMap((meta) => meta.kind !== "quantity" || meta.derived !== undefined || meta.config.format === undefined ? []
        : [{ field: meta.field, format: meta.config.format as SubtypeExprOrValue<TickFormatType> }]);
}

/** Every entry of a source read whole, in its own order. */
function entriesOf(whole: NonNullable<SheetColorsInput["whole"]>): ExprType<ArrayType<EastType>> {
    return (Expr.type(whole as unknown as Expr) as EastType).type === "Dict"
        ? (whole as ExprType<DictType<EastType, EastType>>).toArray((_$, entry) => entry) as unknown as ExprType<ArrayType<EastType>>
        : whole as ExprType<ArrayType<EastType>>;
}

/** Rows each by its place among them: the form `coloringsOf` reads every row of a kind in. */
function byPlace(rows: ExprType<ArrayType<EastType>>): ExprType<DictType<EastType, EastType>> {
    return rows.toDict((_$, _row, at) => at, (_$, row) => row) as unknown as ExprType<DictType<EastType, EastType>>;
}

/** A source's every row of a kind, each by its place: its entries themselves on a flat sheet, or its groups, or their lines and the loose rows. */
function everyOf(whole: NonNullable<SheetColorsInput["whole"]>, kind: "row" | "group" | "line", group: SheetColorsInput["group"]): ExprType<DictType<EastType, EastType>> {
    const entries = entriesOf(whole);
    if (kind === "row" || group === undefined || (kind === "group" && !group.loose)) return byPlace(entries);
    const linesOf = (held: ExprType<StructType>) => (held as unknown as Record<string, ExprType<ArrayType<EastType>>>)[group.lines]!;
    if (!group.loose) {
        return byPlace((entries as unknown as ExprType<ArrayType<StructType>>).flatMap((_$, held) => linesOf(held)) as unknown as ExprType<ArrayType<EastType>>);
    }
    // Entries of groups and loose rows (#846): a loose row is a row of the lines' type.
    const mixed = entries as unknown as ExprType<ArrayType<SheetEntryVariant>>;
    return byPlace((kind === "group"
        ? mixed.filterMap((_$, entry) => entry.match({
            group: (_$2, held) => East.value(some(held), OptionType(group.rowType)), row: (_$2) => East.value(none, OptionType(group.rowType)),
        }))
        : mixed.flatMap((_$, entry) => entry.match({
            group: (_$2, held) => linesOf(held), row: (_$2, held) => East.value([held] as never, group.rowType.fields[group.lines] as ArrayType<EastType>),
        }))) as unknown as ExprType<ArrayType<EastType>>);
}

/** One kind's answers over a row's draft: each of its colourings', in their order; `undefined` for a kind that lists none. */
function answersOf(
    draftType: StructType, rowType: StructType, colorings: ResolvedColorings, complete: () => ExprType<FunctionType<[StructType], OptionType<StructType>>>,
): AnswersOf | undefined {
    if (colorings.of.length === 0) return undefined;
    // The row whole, for a function of it or a list of conditions: worked out once, and only where one is listed.
    const wholly = colorings.ofField.includes(undefined) ? complete() : undefined;
    return East.function([draftType], AnswersType, ($, draft) => {
        const fields = draft as unknown as Record<string, ExprType<DraftField>>;
        const answers = $.let([], AnswersType);
        const completed = wholly === undefined ? undefined : $.const(wholly);
        const row = completed === undefined ? undefined : $.const(completed(draft), OptionType(rowType));
        colorings.of.forEach((ofRow, i) => {
            const byField = colorings.ofField[i];
            const answer = $.let(none, AnswerType);
            /** Asks the colouring of what it reads, and answers no value where it throws. */
            const ask = <B extends EastType>($b: BlockBuilder<B>, of: ColoringAnswer, held: ExprType<EastType>): void => {
                const asked = $b.const(of);
                $b.assign(answer, some(variant("Null", null)));
                $b.try(($2) => { $2.assign(answer, East.value(some(asked(held)), AnswerType)); }).catch(() => {});
            };
            if (byField === undefined) {
                $.match(row!, { some: ($2, held) => { ask($2, ofRow, held as ExprType<EastType>); } });
            } else {
                // A field missing, or holding text no column could read, is no value.
                $.assign(answer, some(variant("Null", null)));
                $.match(fields[byField.field]!, { value: ($2, held) => { ask($2, byField.of, held as ExprType<EastType>); } });
            }
            $(answers.pushLast(answer));
        });
        return answers;
    }) as unknown as AnswersOf;
}

/** What a row answers to each of its sheet's colourings, over its entry or its draft; `undefined` where neither kind of row lists one. */
function buildColorsOf(rowType: EastType, lineType: StructType, group: SheetColorsInput["group"], lines: ResolvedColorings, groups: ResolvedColorings | undefined): SheetColors["colorsOf"] {
    const completeLine = (): ExprType<FunctionType<[StructType], OptionType<StructType>>> => buildComplete(lineType);
    const ofLine = answersOf(SheetDraftTypeFor(lineType) as StructType, lineType, lines, completeLine);
    const ofGroup = group === undefined || groups === undefined ? undefined
        : answersOf(SheetDraftGroupTypeFor(group.rowType, group.lines as never) as StructType, group.rowType, groups, () => buildCompleteGroup(group.rowType, group.lines, completeLine()));
    if (ofLine === undefined && ofGroup === undefined) return undefined;
    const draftType = SheetDraftEntryTypeFor(rowType, group?.lines) as EastType;
    const lift = buildDraftLift(rowType, group?.lines);
    return East.function([SheetReadFromType], SheetRowColorsType, ($, from) => {
        const toDraft = $.const(lift);
        const draft = $.const(from.match({
            entry: (_$2, bytes) => toDraft(bytes.decodeBeast(rowType, "v2")),
            draft: (_$2, bytes) => bytes.decodeBeast(draftType, "v2") as ExprType<EastType>,
        }), draftType);
        const lineAnswers = ofLine === undefined ? undefined : $.const(ofLine);
        const groupAnswers = ofGroup === undefined ? undefined : $.const(ofGroup);
        const line = (held: ExprType<StructType>) => East.value({ row: lineAnswers === undefined ? [] : lineAnswers(held), lines: [] }, SheetRowColorsType);
        if (group === undefined) return line(draft as unknown as ExprType<StructType>);
        const band = (held: ExprType<StructType>) => East.value({
            row: groupAnswers === undefined ? [] : groupAnswers(held),
            lines: lineAnswers === undefined ? []
                : (held as unknown as Record<string, ExprType<ArrayType<StructType>>>)[group.lines]!.map((_$2, of) => lineAnswers(of)),
        }, SheetRowColorsType);
        if (!group.loose) return band(draft as unknown as ExprType<StructType>);
        return (draft as unknown as ExprType<SheetEntryVariant>).match({ group: (_$2, held) => band(held), row: (_$2, held) => line(held) });
    }) as unknown as NonNullable<SheetColors["colorsOf"]>;
}

/**
 * Settles a sheet's colourings: its rows' and, on a grouped sheet, its groups',
 * each over its own type.
 *
 * @param input - The colourings, the sheet's types and columns, and how its rows are read ({@link SheetColorsInput})
 * @returns What the sheet's root and its group carry of them
 * @throws {Error} Naming the colouring and what to change, for each that `coloringsOf` refuses
 * @internal
 */
export function buildSheetColors(input: SheetColorsInput): SheetColors {
    const { color, rowType, lineType, metas, registers, group, part, whole, hold } = input;
    // A kind's every row, read for a colouring that asks what they hold: held once, whichever colourings do.
    const every = (kind: "row" | "group" | "line"): ColoringRows["whole"] => {
        if (whole === undefined) return undefined;
        let held: ExprType<DictType<EastType, EastType>> | undefined;
        return () => (held ??= hold(everyOf(whole, kind, group)));
    };
    const settle = (listed: ColoringList, of: Pick<ColoringRows, "rowType" | "part" | "whole">, described: readonly SheetColumnMeta[]): ResolvedColorings =>
        coloringsOf(listed, { builder: "Sheet", columns: true, ...of, registers: registersOf(described, registers), printed: printedOf(described) });
    // A grouped sheet's lines stand in no index, so nothing of theirs is asked of the slice.
    const rows = settle(color, group === undefined ? { rowType: lineType, part, whole: every("row") } : { rowType: lineType, whole: every("line") }, metas);
    const groups = group === undefined ? undefined : settle(group.color, { rowType: group.rowType, part, whole: every("group") }, group.metas);
    return {
        rows: rows.colorings,
        groups: groups?.colorings ?? East.value([], SheetGroupType.fields.colorings),
        colorsOf: buildColorsOf(rowType, lineType, group, rows, groups),
    };
}
