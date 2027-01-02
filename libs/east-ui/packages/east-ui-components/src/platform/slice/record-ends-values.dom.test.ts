/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * A field's ends and its first values through a record Slice's own handle, as
 * a colouring's renderer asks them: by the handle a page's bind gives and by
 * one decoded from its payload, each read tracked, none while it is on its
 * way, a failure the tracked evaluation's, and the handle's `retry` the way
 * back from one. Which index answers, what each read costs and every value's
 * case are the controller's, tested beside it in east-ui.
 */
import { useCallback } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import {
    ArrayType, East, Expr, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType, compareFor, decodeBeast2For, encodeBeast2For, equalFor,
    none, printFor, some, variant, type ValueTypeOf, type option,
} from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { SeekQueryType, SeekRangeType, Slice } from "@elaraai/east-ui";
import { IndexedSourceType, RecordSliceEndsType, RecordSliceValueType } from "@elaraai/east-ui/internal";
import { createRecordSliceImplementation } from "./record.js";
import { useTrackedEvaluation } from "../../reactive/index.js";
import { getStore, initializeStore, trackKey } from "../state-runtime.js";
import { UIStore } from "../state-store.js";

const Job = StructType({ customer: StringType, hours: FloatType });
/** Its two indexes, `index.on(["customer"])` and `index.on(["hours"])`, as a binding marks them. */
const Indexes = StructType({
    by_customer: StructType({ fields: StructType({ customer: NullType }), kind: VariantType({ plain: NullType }) }),
    by_hours: StructType({ fields: StructType({ hours: NullType }), kind: VariantType({ plain: NullType }) }),
});
const Nothing = OptionType(NullType);
const Jobs = IndexedSourceType(StringType, Job, NullType, Indexes,
    VariantType({ primary: StringType, by_customer: StringType, by_hours: FloatType }), Nothing, Nothing, Nothing);
type Entry = ValueTypeOf<typeof Jobs.fields.page.output.cases.some>[number];

// The record's reads, a host's own platform functions: what a decoded handle's source calls wherever it is decoded.
const jobsPage = East.platform("jobs_page", [StringType, IntegerType, IntegerType], Jobs.fields.page.output);
const jobsSeek = East.platform("jobs_seek", [StringType, SeekQueryType], OptionType(SeekRangeType));
const jobsTotal = East.platform("jobs_total", [StringType], OptionType(IntegerType));
const jobsRefresh = East.platform("jobs_refresh", [], NullType);

const jobs: ReadonlyMap<string, ValueTypeOf<typeof Job>> = new Map([
    ["j1", { customer: "Chuck", hours: 4 }], ["j2", { customer: "Awl", hours: 1.5 }], ["j3", { customer: "Bolt", hours: 9 }], ["j4", { customer: "Awl", hours: NaN }],
]);
/** Each listed index, filed in East's order. */
const filed: Readonly<Record<string, readonly { readonly entry: Entry; readonly literal: string }[]>> = (() => {
    const text = compareFor(StringType), number = compareFor(FloatType), printText = printFor(StringType), printNumber = printFor(FloatType);
    const rows = [...jobs].map(([key, row]) => ({ key, row }));
    const filedAs = (ik: Entry["ik"], key: string, literal: string) => ({ entry: { ik, key, value: none, row: none }, literal });
    return {
        by_customer: [...rows].sort((a, b) => text(a.row.customer, b.row.customer)).map(({ key, row }) => filedAs(variant("by_customer", row.customer), key, printText(row.customer))),
        by_hours: [...rows].sort((a, b) => number(a.row.hours, b.row.hours)).map(({ key, row }) => filedAs(variant("by_hours", row.hours), key, printNumber(row.hours))),
    };
})();

/** How the record's reads stand: landed, on their way, or failed, and how many were made. */
const network = { state: "landed" as "landed" | "pending" | "failed", reads: 0 };
const NETWORK = "jobs.network";
const pulse = (state: typeof network.state) => {
    network.state = state;
    getStore().write(NETWORK, encodeBeast2For(StringType)(`${state} ${network.reads}`));
};
/** One read of the record, tracked: none until it has landed, and a throw once it has failed. */
function read<T>(answer: () => T): option<T> {
    trackKey(NETWORK);
    network.reads += 1;
    if (network.state === "failed") throw new Error("The record could not be read");
    return network.state === "pending" ? none : some(answer());
}

const sources = [
    jobsPage.implement((index, offset, limit) => read(() => filed[index]!.slice(Number(offset), Number(offset + limit)).map(({ entry }) => entry))),
    jobsTotal.implement(index => read(() => BigInt(filed[index]!.length))),
    jobsSeek.implement((index, query) => read(() => {
        if (query.type !== "key") throw new Error("An index on one field is searched by its key");
        const held = filed[index]!.map(({ literal }) => literal);
        const row = held.indexOf(query.value);
        return { found: row >= 0, row: BigInt(Math.max(row, 0)), count: BigInt(held.filter(literal => literal === query.value).length) };
    })),
    jobsRefresh.implement(() => { pulse("landed"); return null; }),
];
const platform: PlatformFunction[] = [...createRecordSliceImplementation(() => platform), ...sources];

/** A page's bind: its rail offers the customer alone. */
const bindJobs = East.function([], undefined, ($) => {
    const source = $.const({
        id: "jobs", recordId: "jobs", nested: none, joined: false, defaultIndex: "primary", maintenance: none, copies: none, fill: none,
        indexes: {
            by_customer: { fields: { customer: null }, kind: variant("plain", null) },
            by_hours: { fields: { hours: null }, kind: variant("plain", null) },
        },
        entryKeys: East.function([StringType, StringType, Job], ArrayType(StringType), () => []),
        page: East.function([StringType, IntegerType, IntegerType], Jobs.fields.page.output, (_$, index, offset, limit) => jobsPage(index, offset, limit)),
        seek: East.function([StringType, SeekQueryType], OptionType(SeekRangeType), (_$, index, query) => jobsSeek(index, query)),
        total: East.function([StringType], OptionType(IntegerType), (_$, index) => jobsTotal(index)),
        revision: East.function([], OptionType(StringType), () => some("r1")),
        refresh: East.function([OptionType(StringType)], NullType, $ => $.return(jobsRefresh())),
    }, Jobs);
    return Slice.bindRecord("jobs", source, { fields: { customer: {} } });
});
const Handle = Expr.type(bindJobs).output;
const handle = East.compile(bindJobs, platform);
/** The handle as another host gets it: its payload written and read. */
const decoded = () => decodeBeast2For(Handle, { platform })(encodeBeast2For(Handle)(handle()));

const sameEnds = equalFor(OptionType(OptionType(RecordSliceEndsType)));
const sameValues = equalFor(OptionType(ArrayType(RecordSliceValueType)));
const ENDS = some(some({ min: 1.5, max: 9 }));
const FIRST_TWO = some([{ value: '"Awl"', label: "Awl" }, { value: '"Bolt"', label: "Bolt" }]);

beforeEach(() => { initializeStore(new UIStore()); network.state = "landed"; network.reads = 0; });
afterEach(cleanup);

test("a page's own handle and one decoded from its payload answer a field's ends and its first values, the field offered by the rail or not", () => {
    for (const slice of [handle(), decoded()]) {
        expect(sameEnds(slice.ends("hours"), ENDS)).toBe(true);
        expect(sameValues(slice.firstValues("customer", 2n), FIRST_TWO)).toBe(true);
        expect(() => slice.ends("customer")).toThrow(/holds no number/);
    }
});

test("a page's East code reads them off its handle", () => {
    const Answers = StructType({ ends: OptionType(OptionType(RecordSliceEndsType)), first: OptionType(ArrayType(RecordSliceValueType)) });
    const ask = East.function([Handle], Answers, ($, slice) => {
        const ends = $.let(slice.ends("hours"));
        const first = $.let(slice.firstValues("customer", 2n));
        return { ends, first };
    });
    const answers = East.compile(ask, platform)(handle());
    expect([sameEnds(answers.ends, ENDS), sameValues(answers.first, FIRST_TWO)]).toEqual([true, true]);
});

test("a tracked reader has none while either is read, its values as they land, and no read again for a choice, which neither follows", () => {
    const slice = decoded();
    network.state = "pending";
    const hook = renderHook(() => ({
        ends: useTrackedEvaluation(useCallback(() => slice.ends("hours"), [])).result,
        first: useTrackedEvaluation(useCallback(() => slice.firstValues("customer", 2n), [])).result,
    }));
    expect([hook.result.current.ends, hook.result.current.first]).toEqual([{ ok: true, value: none }, { ok: true, value: none }]);
    act(() => pulse("landed"));
    const { ends, first } = hook.result.current;
    expect([ends.ok && sameEnds(ends.value, ENDS), first.ok && sameValues(first.value, FIRST_TWO)]).toEqual([true, true]);
    const made = network.reads;
    act(() => { slice.choose("customer", ['"Chuck"']); });
    expect(network.reads).toBe(made);
    expect([hook.result.current.ends === ends, hook.result.current.first === first]).toEqual([true, true]);
});

test("a read that fails is the tracked evaluation's error, and the handle's retry reads it again: the evaluation runs again by itself", () => {
    const slice = decoded();
    network.state = "failed";
    const hook = renderHook(() => ({
        ends: useTrackedEvaluation(useCallback(() => slice.ends("hours"), [])).result,
        first: useTrackedEvaluation(useCallback(() => slice.firstValues("customer", 2n), [])).result,
    }));
    for (const result of [hook.result.current.ends, hook.result.current.first]) {
        expect(result.ok).toBe(false);
        if (!result.ok) expect(String(result.error)).toMatch(/The record could not be read/);
    }
    act(() => { slice.retry(); });
    const { ends, first } = hook.result.current;
    expect([ends.ok && sameEnds(ends.value, ENDS), first.ok && sameValues(first.value, FIRST_TWO)]).toEqual([true, true]);
});
