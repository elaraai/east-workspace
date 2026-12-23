/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The canvas's key search over rows keyed by another type than String
 * (east-workspace#1696): a query that names no one key — a range of numbers —
 * answers once its first match's own key is read, and the canvas goes to that
 * match's row; a query that names its key answers at once.
 *
 * And over a composite record's rows, whose keys name their source
 * (east-workspace#2063): text starts the keys of every source keyed by String,
 * so its matches stand in several runs of the rows. The search lists them one
 * run after another and goes to each where it is.
 */

import { describe, expect, test } from "vitest";
import { IntegerType, StringType, VariantType, compareFor, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { SeekQueryType } from "@elaraai/east-ui";
import { findKeyInline } from "@elaraai/east-ui/internal";
import type { PlanRowValue } from "../model.js";
import type { PlanPagedSourceValue } from "../use-plan-paging.js";
import { createSeekDriver, firstAtOrAfter, planRowKeys } from "./seek.js";

/** The jobs' keys, numbers, in their order. */
const KEYS = [2n, 9n, 10n, 120n, 300n];
const keyText = printFor(IntegerType);
/** A row of each job, as the canvas holds them: its id names its job's key by its text. */
const ROWS = KEYS.map((key) => ({ id: variant("entry", { path: [keyText(key)] }) })) as unknown as PlanRowValue[];
const NUMBERED = planRowKeys(some(toEastTypeValue(IntegerType)));

/** The jobs as a paged source: a page of the rows at a place, and a `seek` whose every run starts at the second job. */
function jobs(): PlanPagedSourceValue {
    return {
        id: "jobs",
        page: (offset: bigint, count: bigint) => some({ rows: [{ fixed: false, rows: ROWS.slice(Number(offset), Number(offset + count)) }] }),
        seek: some(() => some({ found: true, row: 1n, count: 3n })),
    } as unknown as PlanPagedSourceValue;
}

/** The search over the jobs, its rows keyed as given. */
function searchOf(keys = NUMBERED) {
    const seek = createSeekDriver({ clearJump: () => undefined, onChange: () => undefined, keys: () => keys });
    seek.setSource(jobs());
    return seek;
}

describe("the key search over rows keyed by another type than String (east-workspace#1696)", () => {
    test("review finding 2 — a range of numbers answers once its first match's own key is read, and the canvas goes to that match's row: never to none, by a key no row's text sorts beside", async () => {
        const seek = searchOf();
        expect(await seek.find({ from: ["9"], to: ["120"] })).toEqual({ found: true, row: 1, count: 3 });
        expect([seek.keyAt(1), seek.getSnapshot().sought]).toEqual(["9", { key: "9", row: 1 }]);
        expect(firstAtOrAfter(ROWS, seek.getSnapshot().sought!.key, NUMBERED)).toBe(1);
    });

    test("a whole key answers at once, sought by itself; and over String keys a range too, by its lower bound", async () => {
        const numbered = searchOf();
        await numbered.find({ key: "9" });
        expect([numbered.keyAt(1), numbered.getSnapshot().sought]).toEqual([undefined, { key: "9", row: 1 }]);
        const named = searchOf(planRowKeys(some(toEastTypeValue(StringType))));
        await named.find({ from: ['"b"'], to: ['"d"'] });
        expect([named.keyAt(1), named.getSnapshot().sought]).toEqual([undefined, { key: "b", row: 1 }]);
    });
});

describe("the key search over the rows of several sources (east-workspace#2063)", () => {
    const KeyType = VariantType({ erp: StringType, mes: IntegerType, own: StringType });
    const KEY_TYPE = toEastTypeValue(KeyType);
    const printKey = printFor(KeyType);
    const printQuery = printFor(SeekQueryType);
    const COMPOSITE = planRowKeys(some(KEY_TYPE));
    const HELD: ValueTypeOf<typeof KeyType>[] = [
        variant("erp", "A-1"), variant("erp", "E-1"), variant("erp", "E-2"), variant("mes", 7n), variant("own", "E-9"), variant("own", "P-1"),
    ].sort(compareFor(KeyType));
    const rowsHeld = HELD.map((key) => ({ id: variant("entry", { path: [printKey(key)] }) })) as unknown as PlanRowValue[];

    /** The rows as a paged source, which answers one run a query as the server does, and what its `seek` was asked. */
    function searched() {
        const asked: string[] = [];
        const seek = createSeekDriver({ clearJump: () => undefined, onChange: () => undefined, keys: () => COMPOSITE });
        seek.setSource({
            id: "composite",
            revision: () => some("r1"),
            page: (offset: bigint, count: bigint) => some({ rows: [{ fixed: false, rows: rowsHeld.slice(Number(offset), Number(offset + count)) }] }),
            seek: some((query: ValueTypeOf<typeof SeekQueryType>) => {
                asked.push(printQuery(query));
                if (query.type === "prefix") throw new Error("prefix search needs String or Option<String> keys");
                const at = findKeyInline(KEY_TYPE, HELD, query.type === "key" ? { key: query.value } : query.type === "range" ? { from: query.value.from, to: query.value.to }
                    : { fields: query.value.values, ...(query.value.prefix.type === "some" && { prefix: query.value.prefix.value }) });
                return some({ found: at.found, row: BigInt(at.row), count: BigInt(at.count) });
            }),
        } as unknown as PlanPagedSourceValue);
        return { seek, asked };
    }

    test("text is sought in each source keyed by String, never as typed, and every match is counted from the first run's first row", async () => {
        const { seek, asked } = searched();
        expect(await seek.find({ prefix: "E" })).toEqual({ found: true, row: 1, count: 3 });
        expect(asked).toEqual([
            printQuery(variant("fields", { values: ['"erp"'], prefix: some("E") })), printQuery(variant("fields", { values: ['"own"'], prefix: some("E") })),
        ]);
        expect(seek.getSnapshot().sought).toEqual({ key: '.erp "E-1"', row: 1 });
    });

    test("the list reads the matches one run after another, each where it is, and a pick goes to the row it names", async () => {
        const { seek } = searched();
        await seek.find({ prefix: "E" });
        expect((await seek.listRange!(1, 20)).map((line) => (typeof line === "string" ? line : [line.row, line.text]))).toEqual([
            [1, "Erp: E-1"], [2, "Erp: E-2"], [3, "Own: E-9"],
        ]);
        expect([1, 2, 3, 4].map((row) => seek.elementAt(row))).toEqual([1, 2, 4, undefined]);
        expect([seek.keyAt(3), firstAtOrAfter(rowsHeld, seek.keyAt(3)!, COMPOSITE)]).toEqual(['.own "E-9"', 4]);
    });

    test("one source's matches, a whole key and a number's stand where their one run does", async () => {
        const { seek } = searched();
        expect(await seek.find({ fields: ['"own"'], prefix: "E" })).toEqual({ found: true, row: 4, count: 1 });
        expect(seek.elementAt(4)).toBe(4);
        expect(await seek.find({ key: ".mes 7" })).toEqual({ found: true, row: 3, count: 1 });
        expect(seek.elementAt(3)).toBe(3);
        expect(await seek.find({ prefix: "Q" })).toEqual({ found: false, row: 3, count: 0 });
    });

    test("an answer waits for every source's, and a query let go is asked of none", async () => {
        const { seek } = searched();
        let landed = false;
        const pending = createSeekDriver({ clearJump: () => undefined, onChange: () => undefined, keys: () => COMPOSITE });
        let asked = 0;
        pending.setSource({
            id: "pending",
            page: () => none,
            seek: some(() => { asked += 1; return landed || asked % 2 === 1 ? some({ found: false, row: 0n, count: 0n }) : none; }),
        } as unknown as PlanPagedSourceValue);
        const answer = pending.find({ prefix: "E" });
        let settled = false;
        void answer.then(() => { settled = true; });
        await Promise.resolve();
        expect([settled, asked]).toEqual([false, 2]);
        landed = true;
        pending.refresh();
        expect(await answer).toEqual({ found: false, row: 0, count: 0 });
        await seek.find({ prefix: "E" });
        seek.clear();
        expect(seek.elementAt(3)).toBe(3);
    });
});
