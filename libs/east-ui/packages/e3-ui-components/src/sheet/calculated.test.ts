/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Pure model tests for `sheet/calculated.ts` across arbitrary East input types:
 * String, Boolean, DateTime, Option, Variant (flat & payload cases), and nested Structs.
 */

import { describe, expect, test } from "vitest";
import {
    BooleanType,
    DateTimeType,
    FloatType,
    IntegerType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    decodeBeast2For,
    none,
    printFor,
    some,
    toEastTypeValue,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Fields, fieldSpecs, type FieldHint } from "@elaraai/east-ui/internal";
import { formatters } from "@elaraai/east-ui-components";
import {
    evaluateCalculated,
    evaluateCalculatedOverride,
    resolveOverrideSpec,
    seedCalculatedInputs,
    type SheetCalculatedKindValue,
    type SheetCalculatedResultValue,
} from "./calculated.js";

const words = formatters("en-US");

function makeKind(
    inputType: ReturnType<typeof StructType>,
    calculate: (decoded: Record<string, unknown>) => SheetCalculatedResultValue,
    outputType: typeof StringType | typeof FloatType | typeof IntegerType | typeof DateTimeType | typeof BooleanType = StringType,
    overrideHint?: FieldHint<typeof outputType>,
): SheetCalculatedKindValue {
    const specs = fieldSpecs(inputType);
    const decode = decodeBeast2For(inputType);
    const ovSpec = overrideHint !== undefined
        ? fieldSpecs(
            StructType({ override: OptionType(outputType) }),
            { override: overrideHint } as never,
        )[0]
        : undefined;
    return {
        inputType: toEastTypeValue(inputType),
        outputType: toEastTypeValue(outputType),
        specs,
        items: Object.keys(inputType.fields).map((name) => variant("field", name)),
        overrideSpec: ovSpec !== undefined ? some(ovSpec) : none,
        calculate: (bytes: Uint8Array) => calculate(decode(bytes) as Record<string, unknown>),
        initial: none,
        evaluateContext: none,
        outputLabel: none,
        actionLabel: none,
        unit: none,
        uom: none,
        format: none,
        print: none,
    };
}

describe("sheet/calculated — arbitrary East input types", () => {
    test("seeds nested StructType defaults (Option -> none, Boolean -> false) and tracks missing nested required fields", () => {
        const Input = StructType({
            tag: StringType,
            express: BooleanType,
            when: DateTimeType,
            dims: StructType({
                inner: StructType({
                    width: FloatType,
                    note: OptionType(StringType),
                    metric: BooleanType,
                }),
            }),
        });

        const kind = makeKind(Input, (inp) => {
            const dims = inp["dims"] as { inner: { width: number; metric: boolean } };
            return variant(
                "ok",
                variant(
                    "String",
                    `${String(inp["tag"])}:${Boolean(inp["express"])}:${dims.inner.width}:${dims.inner.metric}:${(inp["when"] as Date).toISOString().slice(0, 10)}`,
                ),
            );
        });

        const seeded = seedCalculatedInputs(kind, undefined, undefined);
        expect(seeded["express"]).toBe(false);
        expect((seeded["dims"] as { inner: Record<string, unknown> }).inner["metric"]).toBe(false);
        expect((seeded["dims"] as { inner: Record<string, unknown> }).inner["note"]).toEqual(none);

        // Missing required fields across String, DateTime, and 2-level nested Struct.
        const empty = evaluateCalculated(kind, seeded, undefined, words, undefined);
        expect(empty.state).toBe("empty");
        if (empty.state === "empty") {
            expect(empty.missingLabels).toContain("Tag");
            expect(empty.missingLabels).toContain("When");
            expect(empty.missingLabels).toContain("Width");
            // Optional nested field & seeded booleans are NOT reported missing.
            expect(empty.missingLabels).not.toContain("Note");
            expect(empty.missingLabels).not.toContain("Express");
            expect(empty.missingLabels).not.toContain("Metric");
        }

        // Fill all required fields -> computes cleanly and encodes optional nested `none`.
        const filled = {
            ...seeded,
            tag: "LOT-7",
            express: true,
            when: new Date("2026-08-15T00:00:00.000Z"),
            dims: {
                inner: {
                    ...(seeded["dims"] as { inner: Record<string, unknown> }).inner,
                    width: 42.5,
                },
            },
        };
        const ok = evaluateCalculated(kind, filled, undefined, words, undefined);
        expect(ok.state).toBe("ok");
        if (ok.state === "ok") {
            expect(ok.formatted).toBe("LOT-7:true:42.5:false:2026-08-15");
        }
    });

    test("handles VariantType inputs with both scalar and struct payload cases without requiring inactive case fields", () => {
        const Rule = VariantType({
            flat: FloatType,
            tiered: StructType({
                qty: IntegerType,
                rate: FloatType,
                label: OptionType(StringType),
            }),
        });
        const Input = StructType({
            rule: Rule,
        });

        const printFloat = printFor(FloatType);
        const printInt = printFor(IntegerType);
        const kind = makeKind(Input, (inp) => {
            const rule = inp["rule"] as ValueTypeOf<typeof Rule>;
            if (rule.type === "flat") {
                return variant("ok", variant("String", `flat:${printFloat(rule.value)}`));
            }
            return variant("ok", variant("String", `tiered:${printInt(rule.value.qty)}x${printFloat(rule.value.rate)}`));
        });

        // Initially only the variant selector itself is missing — NOT its inactive case fields.
        const seeded = seedCalculatedInputs(kind, undefined, undefined);
        const init = evaluateCalculated(kind, seeded, undefined, words, undefined);
        expect(init.state).toBe("empty");
        if (init.state === "empty") {
            expect(init.missingLabels).toEqual(["Rule"]);
        }

        // Choosing scalar `flat` case with value succeeds without needing `tiered` fields.
        const flatOk = evaluateCalculated(kind, { rule: variant("flat", 99.5) }, undefined, words, undefined);
        expect(flatOk.state).toBe("ok");
        if (flatOk.state === "ok") {
            expect(flatOk.formatted).toBe("flat:99.5");
        }

        // Choosing `tiered` with missing `rate` reports only `Rate` (not `Flat`).
        const tieredMissing = evaluateCalculated(
            kind,
            { rule: variant("tiered", { qty: 10n, rate: undefined, label: none }) },
            undefined,
            words,
            undefined,
        );
        expect(tieredMissing.state).toBe("empty");
        if (tieredMissing.state === "empty") {
            expect(tieredMissing.missingLabels).toEqual(["Rate"]);
        }

        // Filling `tiered` computes cleanly.
        const tieredOk = evaluateCalculated(
            kind,
            { rule: variant("tiered", { qty: 10n, rate: 4.5, label: some("bulk") }) },
            undefined,
            words,
            undefined,
        );
        expect(tieredOk.state).toBe("ok");
        if (tieredOk.state === "ok") {
            expect(tieredOk.formatted).toBe("tiered:10x4.5");
        }
    });

    test("evaluates optional override across Float, Integer, String, DateTime, and Boolean types with bound validation and unit hydration", () => {
        const Input = StructType({ x: FloatType });
        const floatKind = makeKind(
            Input,
            () => variant("invalid", "unused"),
            FloatType,
            Fields.number({ label: "Manual length", min: 0.5, max: 50 }),
        );

        // Dynamic unit hydration onto numeric override spec.
        const hydrated = resolveOverrideSpec(floatKind, "m");
        expect(hydrated?.editor.type).toBe("number");
        if (hydrated?.editor.type === "number") {
            expect(hydrated.editor.value.unit).toEqual(some("m"));
        }

        // Unset override returns undefined (formula governs).
        expect(evaluateCalculatedOverride(floatKind, none, words, "m")).toBeUndefined();

        // Out-of-bounds override returns invalid with bound message.
        const breach = evaluateCalculatedOverride(floatKind, some(0.1), words, "m");
        expect(breach?.state).toBe("invalid");
        if (breach?.state === "invalid") {
            expect(breach.reason).toContain("Manual length");
            expect(breach.reason).toContain("0.5");
        }

        // Valid Float override produces Float cell & formatted text with unit.
        const floatOk = evaluateCalculatedOverride(floatKind, some(4.25), words, "m");
        expect(floatOk?.state).toBe("ok");
        if (floatOk?.state === "ok") {
            expect(floatOk.cell).toEqual(variant("Float", 4.25));
            expect(floatOk.formatted).toContain("4.25");
            expect(floatOk.formatted).toContain("m");
        }

        // Integer, String, DateTime, and Boolean overrides map to exact SheetCellValue arms.
        const intKind = {
            ...makeKind(Input, () => variant("invalid", ""), IntegerType),
            overrideSpec: some(fieldSpecs(StructType({ override: OptionType(IntegerType) }))[0]!),
        };
        expect(evaluateCalculatedOverride(intKind, some(42n), words, undefined)).toMatchObject({
            state: "ok",
            cell: variant("Integer", 42n),
        });

        const strKind = {
            ...makeKind(Input, () => variant("invalid", ""), StringType),
            overrideSpec: some(fieldSpecs(StructType({ override: OptionType(StringType) }))[0]!),
        };
        expect(evaluateCalculatedOverride(strKind, some("CUSTOM-7"), words, undefined)).toMatchObject({
            state: "ok",
            cell: variant("String", "CUSTOM-7"),
            formatted: "CUSTOM-7",
        });

        const d = new Date("2026-07-04T00:00:00.000Z");
        const dateKind = {
            ...makeKind(Input, () => variant("invalid", ""), DateTimeType),
            overrideSpec: some(fieldSpecs(StructType({ override: OptionType(DateTimeType) }))[0]!),
        };
        expect(evaluateCalculatedOverride(dateKind, some(d), words, undefined)).toMatchObject({
            state: "ok",
            cell: variant("DateTime", d),
        });

        const boolKind = {
            ...makeKind(Input, () => variant("invalid", ""), BooleanType),
            overrideSpec: some(fieldSpecs(StructType({ override: OptionType(BooleanType) }))[0]!),
        };
        expect(evaluateCalculatedOverride(boolKind, some(true), words, undefined)).toMatchObject({
            state: "ok",
            cell: variant("Boolean", true),
        });
    });
});
