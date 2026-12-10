/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Typed variant columns in a Record (`Record.column.variant`,
 * east-workspace#1955):
 * - A `Dict<String, ShiftTarget>` column expanded via `each: "shifts"` into a
 *   foldable column group where each day's cell is a variant (`off` NullType,
 *   `hours` FloatType quantity, `fixed` BooleanType inline checkbox).
 * - A direct `OvertimeRule` variant column whose `tiered` case holds a
 *   `StructType` containing a nested `VariantType` (`OvertimeTier`), rendered
 *   as a summary + popover in the grid and nested block-in-block in `FieldForm`.
 */

import {
    ArrayType,
    BooleanType,
    DictType,
    East,
    FloatType,
    NullType,
    StringType,
    StructType,
    VariantType,
    example,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";

export const ShiftTarget = VariantType({
    off: NullType,
    hours: FloatType,
    fixed: BooleanType,
});

export const OvertimeTier = VariantType({
    flat: FloatType,
    step: StructType({
        threshold: FloatType,
        rate: FloatType,
    }),
});

export const OvertimeRule = VariantType({
    none: NullType,
    capped: FloatType,
    tiered: StructType({
        cap: FloatType,
        tier: OvertimeTier,
    }),
});

export const CrewScheduleRow = StructType({
    id: StringType,
    name: StringType,
    team: StringType,
    shifts: DictType(StringType, ShiftTarget),
    overtime: OvertimeRule,
});

type ShiftTargetValue = ValueTypeOf<typeof ShiftTarget>;
type CrewScheduleValue = ValueTypeOf<typeof CrewScheduleRow>;

const INITIAL_CREW = new Map<string, CrewScheduleValue>([
    [
        "CR-1",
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
    ],
    [
        "CR-2",
        {
            id: "CR-2",
            name: "C. Patel",
            team: "south",
            shifts: new Map<string, ShiftTargetValue>([
                ["mon", variant("fixed", false)],
                ["tue", variant("hours", 6.5)],
            ]),
            overtime: variant("tiered", {
                cap: 16,
                tier: variant("step", { threshold: 8, rate: 1.5 }),
            }),
        },
    ],
    [
        "CR-3",
        {
            id: "CR-3",
            name: "D. Okafor",
            team: "north",
            shifts: new Map<string, ShiftTargetValue>([
                ["mon", variant("off", null)],
                ["wed", variant("hours", 10)],
            ]),
            overtime: variant("none", null),
        },
    ],
]);

export const recordVariantCrew = e3.record("record_variant_crew", DictType(StringType, CrewScheduleRow), {
    initial: INITIAL_CREW,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

export const recordVariant = example({
    keywords: [
        "Record",
        "Record.column.variant",
        "variant",
        "DictType",
        "each",
        "columnGroups",
        "nested variant",
        "boolean subcell",
        "inspector",
        "#1955",
    ],
    description:
        "Variant columns in a Record (`Record.column.variant`): `shifts` expands a `Dict<String, ShiftTarget>` via `each: \"shifts\"` into a foldable column group of split variant cells (`off`, `hours` quantity, `fixed` inline boolean), alongside an `overtime` column whose `tiered` struct holds a nested `VariantType` (`OvertimeTier`).",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const crew = $.let(Record.bind(recordVariantCrew));
            const ShiftDay = StructType({ key: StringType, label: StringType });
            const shiftDays = $.let(
                [
                    { key: "mon", label: "Mon" },
                    { key: "tue", label: "Tue" },
                    { key: "wed", label: "Wed" },
                ],
                ArrayType(ShiftDay),
            );
            const TeamType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const teams = $.let(
                [
                    { key: "north", label: "North", tone: variant("info", null) },
                    { key: "south", label: "South", tone: variant("success", null) },
                ],
                ArrayType(TeamType),
            );
            return (
                <Box height="460px">
                    <Record
                        record={crew}
                        title="Crew shift targets"
                        noun={{ singular: "crew member", plural: "crew" }}
                        edits={{ insertRows: false }}
                        inspector={true}
                        registers={{
                            shifts: Record.register.members(shiftDays, { kind: "entity", key: (d) => d.key, label: (d) => d.label }),
                            teams: Record.register.members(teams, { kind: "status", key: (t) => t.key, label: (t) => t.label, tone: (t) => some(t.tone) }),
                        }}
                        columns={{
                            name: Record.column.title(CrewScheduleRow, { header: "Crew member", width: "160px" }),
                            team: Record.column.enum(CrewScheduleRow, "teams", { header: "Team", width: "108px" }),
                            shifts: Record.column.variant(CrewScheduleRow, ShiftTarget, {
                                each: "shifts",
                                width: "172px",
                                cases: {
                                    off: { label: "Off", tone: "neutral" },
                                    hours: {
                                        label: "Hours",
                                        short: "Hrs",
                                        tone: "info",
                                        cell: Record.column.quantity(CrewScheduleRow, { unit: "h" }),
                                        default: 8,
                                    },
                                    fixed: {
                                        label: "Fixed",
                                        tone: "success",
                                        cell: Record.column.boolean(CrewScheduleRow),
                                        default: true,
                                    },
                                },
                            }),
                            overtime: Record.column.variant(CrewScheduleRow, OvertimeRule, {
                                header: "Overtime",
                                width: "228px",
                                cases: {
                                    none: { label: "None", tone: "neutral" },
                                    capped: {
                                        label: "Capped",
                                        short: "Cap",
                                        tone: "warning",
                                        cell: Record.column.quantity(CrewScheduleRow, { unit: "h" }),
                                        default: 10,
                                    },
                                    tiered: {
                                        label: "Tiered",
                                        tone: "info",
                                        default: { cap: 16, tier: variant("flat", 1.5) },
                                        summary: (t) => East.str`Cap ${t.cap}h`,
                                        fields: {
                                            cap: Record.field.number({ label: "Max hours", unit: "h", min: 0 }),
                                            tier: Record.field.select({ label: "Rate tier" }),
                                        },
                                    },
                                },
                            }),
                        }}
                        columnGroups={[
                            { label: "Rules", columnKeys: ["overtime"] },
                        ]}
                        name="recordVariant"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
