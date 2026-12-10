/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Typed variant columns in `<Record>` (`Record.column.variant`,
 * east-workspace#1955):
 * - Runnable example (`recordVariant`) evaluates cleanly via `Assert.examples`.
 * - `Dict<K, V>` expansion via `each: "shifts"` into variant member columns,
 *   including `Record.column.boolean` inline subcells, read/write/clear
 *   through `from` data-bridge, and `StructType` containing a nested
 *   `VariantType` (`OvertimeTier`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType,
    East,
    IntegerType,
    NullType,
    StringType,
    StructType,
    VariantType,
    decodeBeast2For,
    encodeBeast2For,
    equalFor,
    none,
    printFor,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { Record, Sheet, SheetFormsType, buildForms, createSheetBuild, createSheetRootWith } from "@elaraai/e3-ui/internal";
import * as ex from "./record-variant.examples.js";
import { CrewScheduleRow, OvertimeRule, ShiftTarget } from "./record-variant.examples.js";

describeEast("Record — variant columns with Dict `each` & nested variants (east-workspace#1955)", (t) => {
    Assert.examples(t, {
        recordVariant: ex.recordVariant,
    });
}, { platformFns: TestImpl });

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type ShiftTargetValue = ValueTypeOf<typeof ShiftTarget>;
type CrewValue = ValueTypeOf<typeof CrewScheduleRow>;

const sameCell = equalFor(Sheet.Types.Cell);
const printCell = printFor(Sheet.Types.Cell);

const SAMPLE_CREW: CrewValue[] = [
    {
        id: "CR-1",
        name: "A. Morgan",
        team: "north",
        shifts: new Map<string, ShiftTargetValue>([
            ["mon", variant("hours", 8)],
            ["tue", variant("fixed", true)],
            ["wed", variant("off", null)],
        ]),
        overtime: variant("capped", 12),
    },
    {
        id: "CR-2",
        name: "C. Patel",
        team: "south",
        shifts: new Map<string, ShiftTargetValue>([
            ["mon", variant("fixed", false)],
        ]),
        overtime: variant("tiered", {
            cap: 16,
            tier: variant("step", { threshold: 8, rate: 1.5 }),
        }),
    },
];

const DayRegType = StructType({ key: StringType, label: StringType });

const COLUMNS = {
    name: Record.column.title(CrewScheduleRow, { header: "Crew member" }),
    shifts: Record.column.variant(CrewScheduleRow, ShiftTarget, {
        each: "shifts",
        cases: {
            off: { label: "Off", tone: "neutral" },
            hours: { label: "Hours", short: "Hrs", tone: "info", cell: Record.column.quantity(CrewScheduleRow, { unit: "h" }), default: 8 },
            fixed: { label: "Fixed", tone: "success", cell: Record.column.boolean(CrewScheduleRow), default: true },
        },
    }),
    overtime: Record.column.variant(CrewScheduleRow, OvertimeRule, {
        header: "Overtime",
        cases: {
            none: { label: "None", tone: "neutral" },
            capped: { label: "Capped", short: "Cap", tone: "warning", cell: Record.column.quantity(CrewScheduleRow, { unit: "h" }), default: 10 },
            tiered: {
                label: "Tiered",
                tone: "info",
                default: { cap: 16, tier: variant("flat", 1.5) },
                summary: (t) => East.str`Cap ${t.cap}h`,
                fields: {
                    cap: Record.field.number<number>({ label: "Max hours", unit: "h" }),
                    tier: Record.field.select({ label: "Rate tier" }),
                },
            },
        },
    }),
};

function buildRoot(): Root {
    return East.compile(East.function([], Sheet.Types.Root, ($) => {
        const rows = $.const(SAMPLE_CREW, ArrayType(CrewScheduleRow));
        const days = $.const(
            [
                { key: "mon", label: "Mon" },
                { key: "tue", label: "Tue" },
                { key: "wed", label: "Wed" },
            ],
            ArrayType(DayRegType),
        );
        return createSheetRootWith(
            rows,
            COLUMNS,
            {
                id: "id",
                registers: {
                    shifts: Record.register.members(days, { kind: "entity", key: (d) => d.key, label: (d) => d.label }),
                },
            },
            { recordKinds: true },
        );
    }), [])();
}

describe("Record.column.variant — Dict `each` expansion & nested variants", () => {
    const root = buildRoot();

    test("expands Dict `each` into one variant column per register member with `clears: true`", () => {
        const shiftCols = root.columns.filter((c) => c.key.startsWith("shifts:"));
        assert.deepEqual(shiftCols.map((c) => c.key), ["shifts:mon", "shifts:tue", "shifts:wed"]);
        for (const col of shiftCols) {
            assert.equal(col.kind.type, "variant");
            assert.equal(col.kind.value.optional, true);
            assert.equal(col.from.type, "some");
            assert.equal(col.from.value.clears, true);
            const fixedCase = col.kind.value.cases.find((c) => equalFor(StringType)(c.case, "fixed"));
            assert.equal(fixedCase?.subcell.type, "boolean");
        }
    });

    test("projects Dict member cells (present and absent) and nested VariantType inside StructType", () => {
        assert.equal(root.rows.type, "inline");
        const day = new Date("2026-06-01T00:00:00.000Z");
        const encodeRow = encodeBeast2For(CrewScheduleRow);
        const cellsAt = root.cellsAt;
        assert.equal(cellsAt.type, "some");

        const r1Cells = cellsAt.value(variant("entry", encodeRow(SAMPLE_CREW[0]!)), day);
        assert.ok(sameCell(r1Cells.get("shifts:mon")!, variant("Variant", { tag: "hours", value: variant("Float", 8) })), printCell(r1Cells.get("shifts:mon")!));
        assert.ok(sameCell(r1Cells.get("shifts:tue")!, variant("Variant", { tag: "fixed", value: variant("Boolean", true) })));
        assert.ok(sameCell(r1Cells.get("shifts:wed")!, variant("Variant", { tag: "off", value: variant("Null", null) })));

        const r2Cells = cellsAt.value(variant("entry", encodeRow(SAMPLE_CREW[1]!)), day);
        assert.ok(sameCell(r2Cells.get("shifts:tue")!, variant("Null", null)));

        const r2 = root.rows.value.find((r) => equalFor(StringType)(r.id, "CR-2"))!;
        const ot2 = r2.cells.get("overtime")!;
        assert.equal(ot2.type, "Variant");
        assert.equal(ot2.value.tag, "tiered");
        assert.equal(ot2.value.value.type, "Blob");
        const decodedTiered = decodeBeast2For(OvertimeRule.cases.tiered)(ot2.value.value.value);
        assert.equal(decodedTiered.cap, 16);
        assert.equal(decodedTiered.tier.type, "step");
        const otCol = root.columns.find((c) => equalFor(StringType)(c.key, "overtime"))!;
        assert.equal(otCol.kind.type, "variant");
        assert.equal(otCol.kind.value.summary.type, "some");
        assert.ok(sameCell(r2.cells.get(otCol.kind.value.summary.value)!, variant("String", "Cap 16.0h")));
    });

    test("buildForms emits nested variant specs under tiered.tier", () => {
        const forms = East.compile(East.function([], SheetFormsType, ($) => {
            const rows = $.const(SAMPLE_CREW, ArrayType(CrewScheduleRow));
            const days = $.const(
                [
                    { key: "mon", label: "Mon" },
                    { key: "tue", label: "Tue" },
                    { key: "wed", label: "Wed" },
                ],
                ArrayType(DayRegType),
            );
            const built = createSheetBuild(
                rows,
                COLUMNS,
                {
                    id: "id",
                    registers: {
                        shifts: Record.register.members(days, { kind: "entity", key: (d) => d.key, label: (d) => d.label }),
                    },
                },
                { recordKinds: true },
            );
            return buildForms(built.bridge, built.metas, undefined, undefined, undefined, built.registers, built.data);
        }), [])();
        const otPaths = forms.row.fields
            .filter((f) => f.column.type === "some" && equalFor(StringType)(f.column.value, "overtime"))
            .map((f) => f.spec.path.join("."));
        assert.deepEqual(otPaths, [
            "overtime",
            "overtime.capped",
            "overtime.tiered.cap",
            "overtime.tiered.tier",
            "overtime.tiered.tier.flat",
            "overtime.tiered.tier.step.threshold",
            "overtime.tiered.tier.step.rate",
        ]);
    });

    test("supports cycle(steps), non-String register key, empty String link round-trip, and Dict each $detail", () => {
        const Prio = VariantType({ low: NullType, high: NullType });
        const Mode = VariantType({ prio: Prio, bin: IntegerType, link: StringType });
        const ItemRegType = StructType({ id: IntegerType, name: StringType });
        const DictRow = StructType({
            id: StringType,
            item: StringType,
            single: Mode,
        });
        const built = East.compile(East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const([
                { id: "R-1", item: "7", single: variant("prio", variant("high", null)) },
                { id: "R-2", item: "7", single: variant("bin", 7n) },
                { id: "R-3", item: "7", single: variant("link", "") },
            ], ArrayType(DictRow));
            const bins = $.const([{ id: 7n, name: "Bin 7" }], ArrayType(ItemRegType));
            return createSheetRootWith(rows, {
                item: Sheet.column.lookup(DictRow),
                single: Sheet.column.variant(DictRow, Mode, {
                    cases: {
                        prio: {
                            label: "Priority",
                            detail: (_$2, _v) => East.str`prio-detail`,
                            cell: Record.column.cycle(DictRow, Prio, {
                                steps: [
                                    { case: "low", label: "Low" },
                                    { case: "high", label: "High" },
                                ],
                            }),
                        },
                        bin: { label: "Bin", cell: Sheet.column.reference(DictRow, "bins") },
                        link: { label: "Link", cell: Sheet.column.link(DictRow, ItemRegType, "bins") },
                    },
                }),
            }, {
                id: "id",
                driver: Sheet.driver("item", bins, { key: (b) => East.print(b.id), label: (b) => b.name }),
                registers: {
                    bins: Record.register.members(bins, { kind: "bin", key: (b) => b.id, label: (b) => b.name }),
                },
            }, { recordKinds: true });
        }), [])();

        assert.equal(built.rows.type, "inline");
        const cells1 = built.rows.value[0]!.cells;
        const cells2 = built.rows.value[1]!.cells;
        const cells3 = built.rows.value[2]!.cells;
        assert.ok(sameCell(cells1.get("single")!, variant("Variant", { tag: "prio", value: variant("String", "high") })));
        assert.ok(sameCell(cells1.get("$detail:single")!, variant("String", "prio-detail")));
        assert.ok(sameCell(cells2.get("single")!, variant("Variant", { tag: "bin", value: variant("String", "7") })));
        assert.ok(sameCell(cells3.get("single")!, variant("Variant", { tag: "link", value: variant("Null", null) })));
        // Empty String link decodes back to "" cleanly without dropping case.
        const col = built.columns.find((c) => equalFor(StringType)(c.key, "single"))!;
        assert.equal(col.kind.type, "variant");
        const day = new Date("2026-06-01T00:00:00.000Z");
        const Draft = Sheet.Types.Draft(DictRow);
        const encodeWire = encodeBeast2For(Sheet.Types.Row);
        const encodeDraft = encodeBeast2For(Draft);
        const decodeDraft = decodeBeast2For(Draft);
        const baseBytes = some(encodeDraft({ id: variant("value", "R-3"), item: variant("value", "7"), single: variant("value", variant("link", "x")) }));
        const patched = decodeDraft(built.editing.decode(encodeWire(built.rows.value[2]!), baseBytes, none, day));
        assert.equal(patched.single.type, "value");
        assert.ok(equalFor(Mode)(patched.single.value, variant("link", "")));
    });
});
