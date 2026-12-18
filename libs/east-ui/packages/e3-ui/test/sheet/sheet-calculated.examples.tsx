/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * Calculated input columns (`Sheet.column.calculated`, east-workspace):
 * - `spanMeters`: pure 1-arg pre-built `East.function` converting imperial
 *   `(feet, inches)` into metric meters with `initial` back-conversion and
 *   `Sheet.calculated.ok` / `invalid` validation.
 * - `targetShip`: multi-type calculator (`DateTimeType`, `VariantType` radio
 *   selector, `IntegerType`, `BooleanType` checkbox, and `Option<String>` text
 *   input) computing a `DateTimeType` ship date output.
 * - `runHours`: 2-arg `(inputs, ctx)` formula combining typed user inputs with
 *   live row draft state (`targetQty`, `efficiency`), interleaved `note` blocks
 *   (static info + conditional warning), `readonly` row state readouts, and an
 *   external shift allowance captured from reactive scope.
 * - `pricing`: `Sheet.column.variant` combining `NullType`, scalar `quantity`,
 *   `StructType` (`tiered`), and a `Sheet.column.calculated` case (`converted`)
 *   that uses a `Sheet.field.reference` currency register dropdown and an
 *   external FX table bound via `Data.bind`.
 */

import {
    ArrayType,
    BooleanType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    example,
    none,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Box, Format, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Sheet } from "@elaraai/e3-ui";

export const ServiceTier = VariantType({
    standard: NullType,
    priority: NullType,
    express: NullType,
});

const ShipDateInput = StructType({
    startDate: DateTimeType,
    serviceTier: ServiceTier,
    buildDays: IntegerType,
    addInspectionDay: BooleanType,
    carrierRef: OptionType(StringType),
});

export const PricingTier = StructType({
    base: FloatType,
    volumeDiscount: FloatType,
});

export const PricingMode = VariantType({
    none: NullType,
    fixed: FloatType,
    converted: FloatType,
    tiered: PricingTier,
});

export const WorkOrderLine = StructType({
    code: StringType,
    item: StringType,
    targetQty: IntegerType,
    efficiency: FloatType,
    spanMeters: FloatType,
    targetShip: DateTimeType,
    runHours: FloatType,
    pricing: PricingMode,
});

type WorkOrderLineValue = ValueTypeOf<typeof WorkOrderLine>;

const INITIAL_WORK_ORDERS = new Map<string, WorkOrderLineValue>([
    [
        "WO-201",
        {
            code: "WO-201",
            item: "Aluminum Extrusion Rail",
            targetQty: 1200n,
            efficiency: 88,
            spanMeters: 2.44,
            targetShip: new Date("2026-06-15T00:00:00.000Z"),
            runHours: 14.5,
            pricing: variant("converted", 275),
        },
    ],
    [
        "WO-202",
        {
            code: "WO-202",
            item: "Steel Mounting Bracket",
            targetQty: 640n,
            efficiency: 74,
            spanMeters: 1.52,
            targetShip: new Date("2026-06-18T00:00:00.000Z"),
            runHours: 8.2,
            pricing: variant("fixed", 145),
        },
    ],
    [
        "WO-203",
        {
            code: "WO-203",
            item: "Conveyor Drive Shaft",
            targetQty: 320n,
            efficiency: 92,
            spanMeters: 3.05,
            targetShip: new Date("2026-06-22T00:00:00.000Z"),
            runHours: 6.4,
            pricing: variant("tiered", { base: 420, volumeDiscount: 12 }),
        },
    ],
    [
        "WO-204",
        {
            code: "WO-204",
            item: "Precision Linear Guide",
            targetQty: 180n,
            efficiency: 95,
            spanMeters: 1.83,
            targetShip: new Date("2026-06-25T00:00:00.000Z"),
            runHours: 4.1,
            pricing: variant("none", null),
        },
    ],
    [
        "WO-205",
        {
            code: "WO-205",
            item: "Modular Frame Beam",
            targetQty: 900n,
            efficiency: 82,
            spanMeters: 4.27,
            targetShip: new Date("2026-06-29T00:00:00.000Z"),
            runHours: 18.0,
            pricing: variant("converted", 610),
        },
    ],
]);

export const sheetCalculatedOrders = e3.record("sheet_calculated_orders", DictType(StringType, WorkOrderLine), {
    initial: INITIAL_WORK_ORDERS,
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

export const sheetCalculatedFxRates = e3.input(
    "sheet_calculated_fx_rates",
    DictType(StringType, FloatType),
    variant("value", new Map<string, number>([
        ["EUR", 1.10],
        ["GBP", 1.28],
        ["AUD", 0.66],
        ["JPY", 0.0067],
    ])),
);

const ImperialSpanInput = StructType({
    feet: IntegerType,
    inches: FloatType,
});

const FloatResult = Sheet.Types.CalculatedResult(FloatType);

/** Pre-built 1-arg synchronous East function converting imperial `(feet, inches)` to meters. */
export const imperialToMeters = East.function([ImperialSpanInput], FloatResult, ($, inp) => {
    const totalInches = $.let(inp.feet.toFloat().multiply(12.0).add(inp.inches));
    const meters = $.let(totalInches.multiply(0.0254));
    const rounded = $.let(East.Float.roundHalf(meters.multiply(100.0)).toFloat().divide(100.0));
    $.return(
        East.lessEqual(totalInches, 0.0).ifElse(
            () => East.value(Sheet.calculated.invalid("Enter a length greater than zero."), FloatResult),
            () => East.value(Sheet.calculated.ok(rounded), FloatResult),
        ),
    );
});

export const sheetCalculated = example({
    keywords: [
        "Sheet",
        "Sheet.column.calculated",
        "Sheet.calculated",
        "calculated",
        "unit conversion",
        "formula",
        "popover",
        "Sheet.column.variant",
        "inspector",
    ],
    description:
        "Calculated input columns in a Sheet (`Sheet.column.calculated`): `spanMeters` converts imperial feet and inches into meters with a pre-built 1-arg `East.function` and `initial` pre-fill; `targetShip` combines `DateTimeType`, `VariantType` radios, `IntegerType`, `BooleanType`, and `Option<String>` inputs to compute a `DateTimeType` ship date; `runHours` combines user inputs with live row draft `targetQty`/`efficiency` and interleaved notes/readouts; and `pricing` embeds a `calculated` currency-conversion case inside `Sheet.column.variant` alongside scalar and struct cases.",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orders = $.let(Record.bind(sheetCalculatedOrders));
            const fxRates = $.let(Data.bind(sheetCalculatedFxRates));
            const rates = $.let(fxRates.read());
            const shiftOverheadHours = $.let(0.25, FloatType);

            const CurrencyType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const currencies = $.let(
                [
                    { key: "EUR", label: "EUR — Euro", tone: variant("info", null) },
                    { key: "GBP", label: "GBP — British Pound", tone: variant("info", null) },
                    { key: "AUD", label: "AUD — Australian Dollar", tone: variant("neutral", null) },
                    { key: "JPY", label: "JPY — Japanese Yen", tone: variant("neutral", null) },
                ],
                ArrayType(CurrencyType),
            );

            return (
                <Box height="480px">
                    <Sheet
                        record={orders}
                        edits={{ insertRows: false }}
                        inspector={true}
                        registers={{
                            currencies: Sheet.register.members(currencies, {
                                kind: "entity",
                                key: (c) => c.key,
                                label: (c) => c.label,
                                tone: (c) => some(c.tone),
                            }),
                        }}
                        columns={{
                            code: Sheet.column.text(WorkOrderLine, { header: "Order", width: "78px", editable: false }),
                            item: Sheet.column.text(WorkOrderLine, { header: "Component", width: "148px" }),
                            targetQty: Sheet.column.integer(WorkOrderLine, { header: "Target qty", width: "86px" }),
                            efficiency: Sheet.column.quantity(WorkOrderLine, {
                                header: "Efficiency",
                                unit: "%",
                                width: "86px",
                                format: Format.Number({ maximumFractionDigits: 0n }),
                            }),
                            spanMeters: Sheet.column.calculated(WorkOrderLine, FloatType, {
                                header: "Cut span",
                                unit: "m",
                                width: "112px",
                                format: Format.Number({ minimumFractionDigits: 2n, maximumFractionDigits: 2n }),
                                outputLabel: "Metric length",
                                actionLabel: "Apply length",
                                override: Sheet.field.number({
                                    label: "Override length",
                                    unit: "m",
                                    min: 0.01,
                                    help: "Enter meters directly to bypass imperial conversion",
                                }),
                                inputs: [
                                    Sheet.calculated.note("Convert imperial specification dimensions into metric meters."),
                                    Sheet.calculated.field("feet", IntegerType, Sheet.field.number({ label: "Feet", unit: "ft", min: 0n })),
                                    Sheet.calculated.field("inches", FloatType, Sheet.field.number({ label: "Inches", unit: "in", min: 0, max: 11.99 })),
                                ],
                                initial: (current) => current.match({
                                    some: ($m, meters) => {
                                        const totalIn = $m.let(meters.divide(0.0254));
                                        const wholeFt = $m.let(East.Float.roundFloor(totalIn.divide(12.0)));
                                        const remIn = $m.let(
                                            East.Float.roundHalf(totalIn.subtract(wholeFt.toFloat().multiply(12.0)).multiply(10.0)).toFloat().divide(10.0),
                                        );
                                        return East.value(some({ feet: wholeFt, inches: remIn }), OptionType(ImperialSpanInput));
                                    },
                                    none: () => East.value(none, OptionType(ImperialSpanInput)),
                                }),
                                calculate: imperialToMeters,
                            }),
                            targetShip: Sheet.column.calculated(WorkOrderLine, DateTimeType, {
                                header: "Target ship",
                                width: "132px",
                                outputLabel: "Estimated ship date",
                                actionLabel: "Apply date",
                                override: Sheet.field.date({
                                    label: "Override ship date",
                                    precision: "date",
                                }),
                                inputs: [
                                    Sheet.calculated.note("Compute a target ship date from mixed East input types (date, radio variant, integer, checkbox, optional text)."),
                                    Sheet.calculated.field("startDate", DateTimeType, Sheet.field.date({ label: "Start date", precision: "date" })),
                                    Sheet.calculated.field("serviceTier", ServiceTier, Sheet.field.select({
                                        label: "Service tier",
                                        labels: { standard: "Standard (+3d)", priority: "Priority (+1d)", express: "Express (0d)" },
                                    })),
                                    Sheet.calculated.field("buildDays", IntegerType, Sheet.field.number({ label: "Build days", unit: "days", min: 0n, max: 60n })),
                                    Sheet.calculated.field("addInspectionDay", BooleanType),
                                    Sheet.calculated.field("carrierRef", OptionType(StringType), Sheet.field.text({
                                        label: "Carrier ref",
                                        placeholder: "Optional booking reference",
                                    })),
                                ],
                                initial: (current, ctx) => current.match({
                                    some: (_$m, d) => East.value(some({
                                        startDate: d,
                                        serviceTier: variant("standard", null),
                                        buildDays: 2n,
                                        addInspectionDay: false,
                                        carrierRef: none,
                                    }), OptionType(ShipDateInput)),
                                    none: () => East.value(some({
                                        startDate: ctx.today,
                                        serviceTier: variant("standard", null),
                                        buildDays: 2n,
                                        addInspectionDay: false,
                                        carrierRef: none,
                                    }), OptionType(ShipDateInput)),
                                }),
                                calculate: (inp) => {
                                    const tierDays = inp.serviceTier.match({
                                        standard: () => 3n,
                                        priority: () => 1n,
                                        express: () => 0n,
                                    });
                                    const qaDays = inp.addInspectionDay.ifElse(() => 1n, () => 0n);
                                    return inp.startDate.addDays(inp.buildDays.add(tierDays).add(qaDays));
                                },
                            }),
                            runHours: Sheet.column.calculated(WorkOrderLine, FloatType, {
                                header: "Run time",
                                unit: "h",
                                width: "108px",
                                format: Format.Number({ minimumFractionDigits: 1n, maximumFractionDigits: 1n }),
                                outputLabel: "Scheduled run time",
                                actionLabel: "Apply hours",
                                override: true,
                                inputs: [
                                    Sheet.calculated.note(
                                        "Target quantity and efficiency reflect the row's current draft, plus 0.25h standard shift allowance.",
                                        { tone: "info" },
                                    ),
                                    Sheet.calculated.readonly("Target quantity", (ctx) => ctx.row.targetQty.match(
                                        { value: (_$2, qty) => East.str`${qty} units` },
                                        () => "—",
                                    )),
                                    Sheet.calculated.readonly("Line efficiency", (ctx) => ctx.row.efficiency.match(
                                        { value: (_$2, eff) => East.str`${eff}%` },
                                        () => "—",
                                    ), {
                                        help: "Edit the Efficiency column to change this value live",
                                    }),
                                    Sheet.calculated.field("cycleSec", FloatType, Sheet.field.number({ label: "Cycle time", unit: "s/unit", min: 0.1 })),
                                    Sheet.calculated.field("setupMins", FloatType, Sheet.field.number({ label: "Changeover", unit: "min", min: 0 })),
                                    Sheet.calculated.note(
                                        (ctx) => ctx.row.efficiency.match(
                                            {
                                                value: (_$2, eff) => East.less(eff, 80.0).ifElse(
                                                    () => East.value(some("Line efficiency is below 80% — scheduled run hours are scaled up accordingly."), OptionType(StringType)),
                                                    () => East.value(none, OptionType(StringType)),
                                                ),
                                            },
                                            () => East.value(none, OptionType(StringType)),
                                        ),
                                        { tone: "warning" },
                                    ),
                                ],
                                calculate: (inp, ctx) => ctx.row.targetQty.match(
                                    {
                                        value: (_$2, qty) => ctx.row.efficiency.match(
                                            {
                                                value: (_$3, eff) => East.lessEqual(eff, 0.0).ifElse(
                                                    () => East.value(Sheet.calculated.invalid("Row efficiency must be above 0%."), FloatResult),
                                                    ($b) => {
                                                        const rawHours = $b.let(
                                                            qty.toFloat().multiply(inp.cycleSec).divide(3600.0)
                                                                .divide(eff.divide(100.0))
                                                                .add(inp.setupMins.divide(60.0))
                                                                .add(shiftOverheadHours),
                                                        );
                                                        const rounded = $b.let(East.Float.roundHalf(rawHours.multiply(10.0)).toFloat().divide(10.0));
                                                        return East.greater(rounded, 240.0).ifElse(
                                                            () => East.value(Sheet.calculated.invalid("Exceeds the 240h maximum planning window."), FloatResult),
                                                            () => East.value(Sheet.calculated.ok(rounded), FloatResult),
                                                        );
                                                    },
                                                ),
                                            },
                                            () => East.value(Sheet.calculated.invalid("Set a valid Line efficiency on this row first."), FloatResult),
                                        ),
                                    },
                                    () => East.value(Sheet.calculated.invalid("Set a valid Target quantity on this row first."), FloatResult),
                                ),
                            }),
                            pricing: Sheet.column.variant(WorkOrderLine, PricingMode, {
                                header: "Pricing",
                                width: "248px",
                                cases: {
                                    none: { label: "Unpriced", short: "None", tone: "neutral" },
                                    fixed: {
                                        label: "Fixed USD",
                                        short: "USD",
                                        tone: "info",
                                        cell: Sheet.column.quantity(WorkOrderLine, { unit: "$" }),
                                        default: 150,
                                    },
                                    converted: {
                                        label: "FX Converted",
                                        short: "FX",
                                        tone: "success",
                                        cell: Sheet.column.calculated(WorkOrderLine, FloatType, {
                                            unit: "$",
                                            format: Format.Number({ minimumFractionDigits: 2n, maximumFractionDigits: 2n }),
                                            outputLabel: "Converted USD",
                                            actionLabel: "Apply USD",
                                            override: true,
                                            inputs: [
                                                Sheet.calculated.note("Convert a supplier quote from foreign currency using current FX rates."),
                                                Sheet.calculated.field("currency", StringType, Sheet.field.reference({ of: "currencies", label: "Currency" })),
                                                Sheet.calculated.field("amount", FloatType, Sheet.field.number({ label: "Quote amount", min: 0 })),
                                                Sheet.calculated.field("includeWireFee", BooleanType),
                                                Sheet.calculated.readonly("Active FX rates", () => "EUR 1.10 · GBP 1.28 · AUD 0.66 · JPY 0.0067"),
                                            ],
                                            calculate: (inp) => {
                                                const rate = rates.get(inp.currency, () => 0.0);
                                                const feeFactor = inp.includeWireFee.ifElse(() => 1.02, () => 1.0);
                                                const usd = East.Float.roundHalf(inp.amount.multiply(rate).multiply(feeFactor).multiply(100.0)).toFloat().divide(100.0);
                                                return East.lessEqual(rate, 0.0).ifElse(
                                                    () => East.value(Sheet.calculated.invalid("Select a supported currency."), FloatResult),
                                                    () => East.lessEqual(inp.amount, 0.0).ifElse(
                                                        () => East.value(Sheet.calculated.invalid("Quote amount must be greater than zero."), FloatResult),
                                                        () => East.value(Sheet.calculated.ok(usd), FloatResult),
                                                    ),
                                                );
                                            },
                                        }),
                                    },
                                    tiered: {
                                        label: "Tiered",
                                        short: "Tier",
                                        tone: "warning",
                                        default: { base: 300, volumeDiscount: 10 },
                                        summary: (t) => East.str`$${t.base} (-${t.volumeDiscount}%)`,
                                        fields: {
                                            base: Sheet.field.number({ label: "Base rate", unit: "$", min: 0 }),
                                            volumeDiscount: Sheet.field.number({ label: "Volume discount", unit: "%", min: 0, max: 100 }),
                                        },
                                    },
                                },
                            }),
                        }}
                        name="sheetCalculated"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
