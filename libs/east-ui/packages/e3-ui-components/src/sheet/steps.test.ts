/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 *
 * A stepping cell's next state (`steps.ts`), each wire column typed as the
 * root writes it. A cycle walks its register's members round; one whose value
 * is optional (east-workspace#1844) — over an Option field, or from data where
 * a clear writes none — has empty between its last member and its first, and
 * ⌫ empties it. Whether a clear empties a cell is the column's to say
 * (`clearEmpties`): a column from data by its `from.clears`, a column over a
 * field by its type.
 */

import { describe, test, expect } from "vitest";
import { BooleanType, IntegerType, NullType, OptionType, StringType, VariantType, equalFor, none, printFor, some, toEastTypeValue, variant, type EastType } from "@elaraai/east";
import { Sheet } from "@elaraai/e3-ui/internal";
import { NULL_CELL, clearEmpties, indexColumns, indexRegisters, type SheetColumnMeta } from "./model.js";
import { stepCell, type SheetStep } from "./steps.js";
import type { SheetCellValue, SheetColumnValue, SheetRegisterMemberValue } from "./values.js";

const cellEqual = equalFor(Sheet.Types.Cell);
const printCell = printFor(Sheet.Types.Cell);

/** A crew, as a register lists it. */
function member(key: string): SheetRegisterMemberValue {
    return { key, label: key, kind: "crew", aliases: [], meta: none, parent: none, tone: none };
}

const CREWS = ["early", "late", "night"];
const registers = indexRegisters(new Map([
    ["crews", { members: CREWS.map(member) }],
    ["one", { members: [member("early")] }],
    ["nobody", { members: [] }],
]));

/** A column from data's `from`: whether a clear writes none. */
const fromData = (clears: boolean) => some({ column: "crew", field: "crew", member: "press-1", clears });

/** A wire column of a stepping kind over a field of a type — or from data. */
function column(kind: SheetColumnValue["kind"], dataType: EastType, from: SheetColumnValue["from"] = none): SheetColumnMeta {
    const raw: SheetColumnValue = {
        key: "crew", header: "Crew", sub: none, width: none, kind,
        dataType: toEastTypeValue(dataType), payloadType: toEastTypeValue(kind.type === "cycle" ? StringType : BooleanType),
        editable: true, fill: [], detailCell: none, from, mark: none,
    };
    return indexColumns([raw]).list[0]!;
}

const cycle = (dataType: EastType, from?: SheetColumnValue["from"], register = "crews") =>
    column(variant("cycle", { register, scale: false, look: variant("chip", null) }), dataType, from);

const held = (key: string): SheetCellValue => variant("String", key);

/** The states a cell passes through, stepped `times` from where it stands, each as East prints it. */
function walk(meta: SheetColumnMeta, from: SheetCellValue, step: SheetStep, times: number): string[] {
    const seen: string[] = [];
    let cell: SheetCellValue | undefined = from;
    for (let i = 0; i < times && cell !== undefined; i++) {
        cell = stepCell(meta, cell, registers, step);
        seen.push(cell === undefined ? "no step" : printCell(cell));
    }
    return seen;
}

const printed = (cells: readonly SheetCellValue[]) => cells.map((cell) => printCell(cell));

describe("whether a clear empties a column's cells (east-workspace#1844)", () => {
    test("a column over a field: where the field is an Option of a value — never an Option of Null, a variant's two bare cases", () => {
        expect(clearEmpties(cycle(StringType))).toBe(false);
        expect(clearEmpties(cycle(IntegerType))).toBe(false);
        expect(clearEmpties(cycle(OptionType(StringType)))).toBe(true);
        expect(clearEmpties(cycle(OptionType(IntegerType)))).toBe(true);
        // A cycle over a variant's steps sits on the variant: one of two bare cases named none and some is, by East's type
        // equality, an Option of Null — and holds one of its cases always.
        expect(clearEmpties(cycle(VariantType({ draft: NullType, proofed: NullType, printed: NullType })))).toBe(false);
        expect(clearEmpties(cycle(VariantType({ none: NullType, some: NullType })))).toBe(false);
    });

    test("a column from data: what its `from` says, whatever one cell holds", () => {
        expect(clearEmpties(cycle(StringType, fromData(true)))).toBe(true);
        expect(clearEmpties(cycle(OptionType(StringType), fromData(false)))).toBe(false);
    });
});

describe("a cycle's steps", () => {
    test("over a field holding a member's key: round its members, ⌫ its first — as ever", () => {
        for (const type of [StringType, IntegerType]) {
            const meta = cycle(type);
            expect(walk(meta, held("early"), 1, 4)).toEqual(printed([held("late"), held("night"), held("early"), held("late")]));
            expect(walk(meta, held("early"), -1, 4)).toEqual(printed([held("night"), held("late"), held("early"), held("night")]));
            expect(walk(meta, held("night"), "first", 1)).toEqual(printed([held("early")]));
        }
    });

    test("over an Option field: empty stands between the last member and the first, and ⌫ empties it (east-workspace#1844)", () => {
        for (const type of [OptionType(StringType), OptionType(IntegerType)]) {
            const meta = cycle(type);
            // On: early → late → night → empty → early.
            expect(walk(meta, held("early"), 1, 5)).toEqual(printed([held("late"), held("night"), NULL_CELL, held("early"), held("late")]));
            // Back: night → late → early → empty → night.
            expect(walk(meta, held("night"), -1, 5)).toEqual(printed([held("late"), held("early"), NULL_CELL, held("night"), held("late")]));
            // ⌫ from any member, and from empty.
            for (const from of [held("early"), held("late"), held("night"), NULL_CELL]) {
                const cleared = stepCell(meta, from, registers, "first");
                expect(cleared !== undefined && cellEqual(cleared, NULL_CELL), `⌫ from ${printCell(from)}`).toBe(true);
            }
        }
    });

    test("from data: empty is a state where a clear writes none, and only there", () => {
        const clears = cycle(StringType, fromData(true));
        expect(walk(clears, held("night"), 1, 2)).toEqual(printed([NULL_CELL, held("early")]));
        expect(walk(clears, held("early"), -1, 2)).toEqual(printed([NULL_CELL, held("night")]));
        expect(walk(clears, held("late"), "first", 1)).toEqual(printed([NULL_CELL]));
        const keeps = cycle(StringType, fromData(false));
        expect(walk(keeps, held("night"), 1, 2)).toEqual(printed([held("early"), held("late")]));
        expect(walk(keeps, held("early"), -1, 1)).toEqual(printed([held("night")]));
        expect(walk(keeps, held("late"), "first", 1)).toEqual(printed([held("early")]));
    });

    test("from no member — empty, or a key no member has — a step lands on the first, the last going back, optional or not", () => {
        for (const meta of [cycle(StringType), cycle(OptionType(StringType)), cycle(StringType, fromData(true))]) {
            for (const from of [NULL_CELL, held("swing")]) {
                expect(walk(meta, from, 1, 1), printCell(from)).toEqual(printed([held("early")]));
                expect(walk(meta, from, -1, 1), printCell(from)).toEqual(printed([held("night")]));
            }
        }
    });

    test("over one member: it and empty take turns where the value is optional; else it stays", () => {
        expect(walk(cycle(OptionType(StringType), none, "one"), held("early"), 1, 3)).toEqual(printed([NULL_CELL, held("early"), NULL_CELL]));
        expect(walk(cycle(OptionType(StringType), none, "one"), held("early"), -1, 2)).toEqual(printed([NULL_CELL, held("early")]));
        expect(walk(cycle(StringType, none, "one"), held("early"), 1, 2)).toEqual(printed([held("early"), held("early")]));
    });

    test("over a variant of two bare cases named none and some: round its cases, never empty", () => {
        const twoCases = indexRegisters(new Map([["crews", { members: [member("none"), member("some")] }]]));
        const meta = cycle(VariantType({ none: NullType, some: NullType }));
        const stepped = (from: string, step: SheetStep) => {
            const next = stepCell(meta, held(from), twoCases, step);
            return next === undefined ? "no step" : printCell(next);
        };
        expect([stepped("none", 1), stepped("some", 1), stepped("none", -1), stepped("some", "first")]).toEqual(printed([held("some"), held("none"), held("some"), held("none")]));
    });

    test("over no members: no step, and ⌫ takes none either", () => {
        for (const meta of [cycle(StringType, none, "nobody"), cycle(OptionType(StringType), none, "nobody")]) {
            expect([stepCell(meta, held("early"), registers, 1), stepCell(meta, held("early"), registers, -1), stepCell(meta, held("early"), registers, "first")]).toEqual([undefined, undefined, undefined]);
        }
    });
});

describe("a toggle's and a boolean's steps (#1585)", () => {
    const on: SheetCellValue = variant("Boolean", true);
    const off: SheetCellValue = variant("Boolean", false);
    const toggle = (dataType: EastType, from?: SheetColumnValue["from"]) => column(variant("toggle", { on: "Yes", off: "No", look: variant("chip", null) }), dataType, from);
    const boolean = (dataType: EastType, from?: SheetColumnValue["from"]) => column(variant("boolean", null), dataType, from);

    test("flip, and ⌫ sets off over a field — empty only from data, where a clear writes none", () => {
        for (const make of [toggle, boolean]) {
            expect(walk(make(BooleanType), off, 1, 2)).toEqual(printed([on, off]));
            expect(walk(make(BooleanType), on, "first", 1)).toEqual(printed([off]));
            expect(walk(make(BooleanType, fromData(false)), on, "first", 1)).toEqual(printed([off]));
            expect(walk(make(BooleanType, fromData(true)), on, "first", 1)).toEqual(printed([NULL_CELL]));
        }
    });
});
