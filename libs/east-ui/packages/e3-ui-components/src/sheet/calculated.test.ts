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
import { fieldSpecs } from "@elaraai/east-ui/internal";
import { formatters } from "@elaraai/east-ui-components";
import {
    evaluateCalculated,
    seedCalculatedInputs,
    type SheetCalculatedKindValue,
    type SheetCalculatedResultValue,
} from "./calculated.js";

const words = formatters("en-US");

function makeKind(
    inputType: ReturnType<typeof StructType>,
    calculate: (decoded: Record<string, unknown>) => SheetCalculatedResultValue,
): SheetCalculatedKindValue {
    const specs = fieldSpecs(inputType);
    const decode = decodeBeast2For(inputType);
    return {
        inputType: toEastTypeValue(inputType),
        outputType: toEastTypeValue(StringType),
        specs,
        items: Object.keys(inputType.fields).map((name) => variant("field", name)),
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
});
