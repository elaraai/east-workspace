/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * A Set field's narrowing takes one value. An index files a row under each
 * member of its Set, so two values' rows would hold a row twice: the record
 * Slice reads a Set field by exactly one value, and refuses more — a choice of
 * two, and a narrowing written whole that holds two, as a saved view's is.
 * Asked through the record arm's own operations, as a handle's methods call
 * them, so the refusal is the controller's and no control's.
 */

import { beforeEach, describe, expect, test } from "vitest";
import { IntegerType, SetType, SortedMap, StringType, StructType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, isValueOf, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { RecordSliceConfigType, RecordSliceController, RecordSliceWhereType, type RecordSliceBinding, type RecordSliceEntry } from "@elaraai/east-ui/internal";
import { recordArm, recordState } from "./record-arm.test-utils.js";
import { initializeStore } from "../state-runtime.js";
import { UIStore } from "../state-store.js";

const sameWhere = equalFor(RecordSliceWhereType);
const print = printFor(StringType);
const encodeConfig = encodeBeast2For(RecordSliceConfigType);
const decodeConfig = decodeBeast2For(RecordSliceConfigType);
const compareString = compareFor(StringType);
const toConfig = (c: ValueTypeOf<RecordSliceConfigType>) => decodeConfig(encodeConfig(c));
/** A narrowing of the staff's skills to some, each as its `.east` literal. */
const skilled = (...skills: string[]) => recordState({ where: new Map([["skills", variant("values", skills.map(skill => print(skill)))]]), preset: none, resolution: none }).where;

/** The staff, each holding a Set of skills, which the Slice offers through the index that files a person under each. */
const { op, read } = recordArm(StructType({ name: StringType, skills: SetType(StringType) }), {
    fields: [{ fieldId: "skills", label: "Skills", kind: "string", optional: false, multiple: false, set: true, values: [], format: none }],
    indexes: [{ name: "by_skill", fields: ["skills"], sets: new Set(["skills"]), structured: false, interval: none, area: none, series: none, summary: none, entries: false }],
    range: none, search: ["skills"], presets: [], scope: new Map(),
}, recordState({ where: new Map(), preset: none, resolution: none }));

describe("a record Slice — a Set field's narrowing takes one value", () => {
    beforeEach(() => { initializeStore(new UIStore()); });

    test("one value is chosen, and a second choice replaces it", () => {
        op("choose", "staff.one", "skills", [print("Forklift")]);
        expect(sameWhere(read("staff.one").where, skilled("Forklift"))).toBe(true);
        op("choose", "staff.one", "skills", [print("First aid")]);
        expect(sameWhere(read("staff.one").where, skilled("First aid"))).toBe(true);
    });

    test("two values at once are refused — by a choice, and by a narrowing written whole, as a saved view's is — and what was chosen stands", () => {
        op("choose", "staff.two", "skills", [print("Forklift")]);
        expect(() => op("choose", "staff.two", "skills", [print("Forklift"), print("First aid")])).toThrow(/Choose one value/);
        expect(() => op("write", "staff.two", recordState({ where: skilled("Forklift", "First aid"), preset: none, resolution: none }))).toThrow(/Choose one value/);
        expect(sameWhere(read("staff.two").where, skilled("Forklift"))).toBe(true);
    });

    test("one value named twice is that one value", () => {
        op("choose", "staff.twice", "skills", [print("Forklift"), print("Forklift")]);
        expect(sameWhere(read("staff.twice").where, skilled("Forklift"))).toBe(true);
    });
});

/** In-memory indexed binding supporting prefix/fields seeks over sorted index entries for unit tests (#1904). */
function memorySetBinding(entriesByIndex: Readonly<Record<string, readonly RecordSliceEntry[]>>): RecordSliceBinding {
    return {
        id: "halls",
        recordId: "halls",
        defaultIndex: "primary",
        revision: () => some("r1"),
        refresh: () => null,
        total: (index) => some(BigInt((entriesByIndex[index] ?? []).length)),
        entryKeys: () => [],
        seek: (index, query) => {
            const list = entriesByIndex[index] ?? [];
            const matches = (entry: RecordSliceEntry): boolean => {
                if (query.type === "prefix") {
                    const ik = entry.ik.value;
                    const s = isValueOf(ik, StringType) ? ik : Object.values(ik as Record<string, unknown>)[0];
                    return isValueOf(s, StringType) && (s as string).startsWith(query.value);
                }
                if (query.type === "fields") {
                    const ik = entry.ik.value as Record<string, unknown>;
                    const vals = Object.values(ik);
                    for (let i = 0; i < query.value.values.length; i++) {
                        if (print(String(vals[i])) !== query.value.values[i]) return false;
                    }
                    if (query.value.prefix.type === "some") {
                        const target = vals[query.value.values.length];
                        return isValueOf(target, StringType) && (target as string).startsWith(query.value.prefix.value);
                    }
                    return true;
                }
                return false;
            };
            const first = list.findIndex(matches);
            if (first < 0) return some({ found: false, row: BigInt(list.length), count: 0n });
            let last = first;
            while (last + 1 < list.length && matches(list[last + 1]!)) last += 1;
            return some({ found: true, row: BigInt(first), count: BigInt(last - first + 1) });
        },
        page: (index, offset, limit) => {
            const list = entriesByIndex[index] ?? [];
            return some([...list.slice(Number(offset), Number(offset + limit))]);
        },
    };
}

describe("RecordSliceController base-scoped Set prefix search (#1904)", () => {
    const HallRow = StructType({
        name: StringType,
        site: StringType,
        code: SetType(StringType),
        line: SetType(StringType),
        num: SetType(IntegerType),
    });

    const pressEntries: RecordSliceEntry[] = [
        { ik: variant("by_press", { code: "P100" }), key: "H10", row: some({ name: "Hall 10", site: "North" }) },
        { ik: variant("by_press", { code: "P101" }), key: "H10", row: some({ name: "Hall 10", site: "North" }) },
        { ik: variant("by_press", { code: "P102" }), key: "H11", row: some({ name: "Hall 11", site: "South" }) },
        { ik: variant("by_press", { code: "P200" }), key: "H20", row: some({ name: "Hall 20", site: "South" }) },
    ];
    const scopedEntries: RecordSliceEntry[] = [
        { ik: variant("by_site_press", { site: "North", code: "P100" }), key: "H10", row: some({ name: "Hall 10", site: "North" }) },
        { ik: variant("by_site_press", { site: "North", code: "P101" }), key: "H10", row: some({ name: "Hall 10", site: "North" }) },
        { ik: variant("by_site_press", { site: "South", code: "P102" }), key: "H11", row: some({ name: "Hall 11", site: "South" }) },
    ];

    const makeController = (
        overrides: Partial<ValueTypeOf<RecordSliceConfigType>> = {},
        activeWhere: Map<string, ValueTypeOf<RecordSliceWhereType> extends Map<string, infer V> ? V : never> = new Map(),
    ) => {
        const config = toConfig({
            fields: [
                { fieldId: "name", label: "Hall", kind: "string", optional: false, multiple: false, set: false, values: [], format: none },
                { fieldId: "site", label: "Site", kind: "string", optional: false, multiple: false, set: false, values: [], format: none },
                { fieldId: "code", label: "Press", kind: "string", optional: false, multiple: false, set: true, values: [], format: none },
                { fieldId: "line", label: "Line", kind: "string", optional: false, multiple: false, set: true, values: [], format: none },
                { fieldId: "num", label: "Num", kind: "integer", optional: false, multiple: false, set: true, values: [], format: none },
            ],
            indexes: [
                { name: "by_name", fields: ["name"], sets: new Set(), structured: false, interval: none, area: none, series: none, summary: none, entries: false },
                { name: "by_site", fields: ["site"], sets: new Set(), structured: false, interval: none, area: none, series: none, summary: none, entries: false },
                { name: "by_press", fields: ["code"], sets: new Set(["code"]), structured: true, interval: none, area: none, series: none, summary: none, entries: false },
                { name: "by_site_press", fields: ["site", "code"], sets: new Set(["code"]), structured: true, interval: none, area: none, series: none, summary: none, entries: false },
                // Composite index where `line` is NOT the final field: cannot guarantee unique `(line, key)` entries.
                { name: "by_line_code", fields: ["line", "code"], sets: new Set(["line", "code"]), structured: true, interval: none, area: none, series: none, summary: none, entries: false },
            ],
            range: none,
            search: ["name", "line", "code"],
            presets: [],
            scope: new SortedMap([], compareString),
            ...overrides,
        });
        let state = recordState({ where: activeWhere, preset: none, resolution: none });
        const binding = memorySetBinding({ by_press: pressEntries, by_site_press: scopedEntries });
        return new RecordSliceController(binding, config, HallRow, () => state, (next) => { state = next; }, StringType);
    };

    test("setPrefixCanSearch accepts indexed Set String fields ending the index and rejects non-set, non-string, unindexed, scoped, or non-final fields", () => {
        const controller = makeController();
        expect(controller.setPrefixCanSearch("code")).toBe(true);
        // Scalar string field is handled by namedBy, not setPrefix.
        expect(controller.setPrefixCanSearch("name")).toBe(false);
        // Composite index with `line` before `code` is rejected because `line` is not final.
        expect(controller.setPrefixCanSearch("line")).toBe(false);
        // Non-string Set field rejected.
        expect(controller.setPrefixCanSearch("num")).toBe(false);
        // Unknown field rejected.
        expect(controller.setPrefixCanSearch("missing")).toBe(false);

        // Scoped page: `by_site_press` leads with `site` and ends with `code`.
        const scoped = makeController({ scope: new SortedMap([["site", variant("values", [print("North")])]], compareString) });
        expect(scoped.setPrefixCanSearch("code")).toBe(true);
        expect(scoped.setPrefixCanSearch("site")).toBe(false);

        // Scoped page without an index led by the scope before `code` rejects `code`.
        const unscopedIndexOnly = makeController({
            scope: new SortedMap([["site", variant("values", [print("North")])]], compareString),
            indexes: [
                { name: "by_site", fields: ["site"], sets: new Set(), structured: false, interval: none, area: none, series: none, summary: none, entries: false },
                { name: "by_press", fields: ["code"], sets: new Set(["code"]), structured: true, interval: none, area: none, series: none, summary: none, entries: false },
            ],
        });
        expect(unscopedIndexOnly.setPrefixCanSearch("code")).toBe(false);
    });

    test("setPrefixCount and setPrefixPage match across the base scope (ignoring viewer rail filters) and paginate cleanly", () => {
        // Active viewer rail filter restricts to North, hiding H11/P102 (South).
        const controller = makeController({}, new Map([["site", variant("values", [print("North")])]]));
        expect(controller.setPrefixCount("code", "P1")).toEqual(some(3n));
        const page = controller.setPrefixPage("code", "P1", 1n, 2n);
        expect(page.type).toBe("some");
        if (page.type === "some") {
            expect(page.value.map(e => [(e.ik.value as { code: string }).code, e.key])).toEqual([
                ["P101", "H10"],
                ["P102", "H11"],
            ]);
        }
        // Non-matching prefix and unindexed field return 0 / empty.
        expect(controller.setPrefixCount("code", "Z9")).toEqual(some(0n));
        expect(controller.setPrefixPage("code", "Z9", 0n, 10n)).toEqual(some([]));
        expect(controller.setPrefixCount("line", "L1")).toEqual(some(0n));
        expect(controller.setPrefixPage("line", "L1", 0n, 10n)).toEqual(some([]));
    });

    test("setPrefixCount and setPrefixPage honor page scope and empty scope (unread)", () => {
        const scoped = makeController({ scope: new SortedMap([["site", variant("values", [print("North")])]], compareString) });
        expect(scoped.setPrefixCount("code", "P1")).toEqual(some(2n));
        const page = scoped.setPrefixPage("code", "P1", 0n, 10n);
        expect(page.type).toBe("some");
        if (page.type === "some") {
            expect(page.value.map(e => [(e.ik.value as { code: string }).code, e.key])).toEqual([
                ["P100", "H10"],
                ["P101", "H10"],
            ]);
        }
        // Empty scope (`unread === true`): eligible by schema, returns 0 / [] without reading.
        const emptyScope = makeController({ scope: new SortedMap([["site", variant("values", [])]], compareString) });
        expect(emptyScope.setPrefixCanSearch("code")).toBe(true);
        expect(emptyScope.setPrefixCount("code", "P1")).toEqual(some(0n));
        expect(emptyScope.setPrefixPage("code", "P1", 0n, 10n)).toEqual(some([]));
    });
});
