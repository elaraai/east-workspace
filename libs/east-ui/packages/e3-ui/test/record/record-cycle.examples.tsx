/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * A Record's cycle whose value is optional (east-workspace#1844): a print
 * works' presses, each with the crew on it — or none — the stock it runs, and
 * what each of its checks found, a check not made holding no entry. Empty is
 * a state of a cycle whose value is optional: a step past its last member, or
 * back before its first, lands on it, ⌫ empties it, and Save writes none —
 * an Option field's `none`, a Dict's entry removed. A cycle over a field that
 * is no Option goes round its members, and ⌫ sets its first.
 */

import { ArrayType, DictType, East, OptionType, StringType, StructType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Data, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** A check a press is given, keyed by its code. */
export const Check = StructType({ name: StringType });

/** A press: the crew on it, or none; the stock it runs; and what each check found, by the check's code — a check not made has no entry. */
export const Press = StructType({ name: StringType, crew: OptionType(StringType), stock: StringType, checks: DictType(StringType, StringType) });

/** The checks, by code. */
export const recordCycleChecks = e3.record("record_cycle_checks", DictType(StringType, Check), {
    initial: new Map([["blanket", { name: "Blanket" }], ["ink", { name: "Ink" }], ["rollers", { name: "Rollers" }]]),
});

/** The presses. Press 2 has no crew, and Press 3 no check made. */
export const recordCyclePresses = e3.record("record_cycle_presses", DictType(StringType, Press), {
    initial: new Map([
        ["P-01", { name: "Press 1", crew: some("amber"), stock: "coated", checks: new Map([["blanket", "clear"], ["ink", "minor"]]) }],
        ["P-02", { name: "Press 2", crew: none, stock: "uncoated", checks: new Map([["rollers", "stop"]]) }],
        ["P-03", { name: "Press 3", crew: some("green"), stock: "board", checks: new Map() }],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordCycleOptional = example({
    keywords: ["Record", "Record.column.cycle", "cycle", "Option", "optional", "empty", "none", "no value", "clear", "Backspace", "step", "register",
        "columns from data", "each", "Dict", "#1844"],
    description: "Cycles whose value is optional, beside one whose value is not: a print works' presses, each with the crew on it or none (an `Option<String>` field over the crews), the stock it runs (a `String` field over the stocks) and what each check found (a Dict keyed by the check's code, a column a check, over the findings). Where the value is optional, empty is one of the cycle's states: a click steps Amber, Blue, Green, empty and round again, a ⇧-click the other way, ⌫ empties the cell, and Save writes `none` for the crew and removes the check's entry. The stock, which is no Option, steps round its members and ⌫ sets its first",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordCyclePresses));
            const checkRows = $.let(Data.bind(recordCycleChecks));
            const CrewType = StructType({ key: StringType, name: StringType });
            const crews = $.let([
                { key: "amber", name: "Amber" },
                { key: "blue", name: "Blue" },
                { key: "green", name: "Green" },
            ], ArrayType(CrewType));
            const FindingType = StructType({ key: StringType, name: StringType, tone: StatusValueType });
            const findings = $.let([
                { key: "clear", name: "Clear", tone: variant("success", null) },
                { key: "minor", name: "Minor", tone: variant("warning", null) },
                { key: "stop",  name: "Stop",  tone: variant("danger", null) },
            ], ArrayType(FindingType));
            const stocks = $.let(["coated", "uncoated", "board"], ArrayType(StringType));
            return (
                <Box height="320px">
                    <Record
                        record={presses}
                        title="Presses"
                        noun={{ singular: "press", plural: "presses" }}
                        registers={{
                            crews: Record.register.members(crews, { kind: "crew", key: c => c.key, label: c => c.name }),
                            stocks: Record.register.members(stocks, { kind: "stock", key: s => s, label: s => s }),
                            checks: Record.register.members(checkRows.read(), { kind: "check", key: (_check, code) => code, label: (check) => check.name }),
                            findings: Record.register.members(findings, { kind: "finding", key: f => f.key, label: f => f.name, tone: f => some(f.tone) }),
                        }}
                        columns={{
                            name:   Record.column.title(Press, { header: "Press", width: "144px" }),
                            // An Option field: empty is a state — after Green, before Amber — and ⌫ empties the cell.
                            crew:   Record.column.cycle(Press, "crews", { header: "Crew", width: "104px" }),
                            // No Option: round its members, and ⌫ sets the first.
                            stock:  Record.column.cycle(Press, "stocks", { header: "Stock", width: "112px" }),
                            // A column a check, each cell what it found: a Dict's entry, so an empty cell removes it.
                            checks: Record.column.cycle(Press, "findings", { each: "checks", width: "96px" }),
                        }}
                        name="recordCycleOptional"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
