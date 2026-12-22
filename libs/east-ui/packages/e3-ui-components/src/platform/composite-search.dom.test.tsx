/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Search over a paged composite record, against the real `e3-web` engine
 * (east-workspace#2063): the text a person types starts the keys of every
 * source keyed by String, whichever builder the rows are drawn in — a Plan,
 * which seeks its own rows, and a Sheet, which seeks them as Search Records
 * does. Each is asked over a record of one String source, of two, and of
 * sources keyed by String and by Integer; the runs themselves are proved in
 * east-ui's `key-search.spec.ts`.
 */

import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import { ArrayType, DateTimeType, DictType, East, IntegerType, StringType, StructType, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Sheet } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { boundFrame } from "../sheet/frame.test-utils.js";
import { W } from "../plan/plan-move.test-utils.js";
import "../sheet/frame/index.js";
import "../plan/index.js";

const Job = StructType({ label: StringType, start: DateTimeType, end: DateTimeType });
const Press = StructType({ label: StringType, jobs: DictType(StringType, Job) });
const press = (label: string): ValueTypeOf<typeof Press> => ({ label, jobs: new Map() });

const FeedType = ArrayType(StringType);
const feed = e3.input("search_feed", FeedType, variant("value", ["E1", "E2", "Q1"]));
/** Each name of the feed, as a press of its own keyed by it. */
const pressOf = East.function([FeedType], DictType(StringType, Press),
    ($, names) => {
        const none = $.const(new Map(), DictType(StringType, Job));
        return names.toDict((_$2, name) => name, (_$2, name) => ({ label: name, jobs: none }));
    });

const one = e3.recordComposite("search_one", Press, {
    sources: (source) => ({ own: source.mutations(StringType) }),
    initial: { own: new Map([["E9", press("E9")], ["P1", press("P1")]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const two = e3.recordComposite("search_two", Press, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, pressOf), own: source.mutations(StringType) }),
    initial: { own: new Map([["E9", press("E9")], ["P1", press("P1")]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const mixed = e3.recordComposite("search_mixed", Press, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, pressOf), mes: source.mutations(IntegerType), own: source.mutations(StringType) }),
    initial: { mes: new Map([[7n, press("Seven")]]), own: new Map([["E9", press("E9")]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ comp_search: { feed, one, two, mixed } }, { measure: false });

/** Both builders over one record's pages, by the record. */
const BUILDERS = {
    Plan: (record: typeof one | typeof two | typeof mixed) => East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const rec = $.let(Record.bind(record as typeof two));
        const data = $.let(Data.bindPaged(record as typeof two));
        return Plan({
            axis: Plan.axis({ window: { min: W(27), max: W(39) }, resolution: "week" }),
            data, record: rec,
            series: [Plan.series.span(Press, {
                key: "jobs", title: "Jobs", label: (row) => row.label, edit: true,
                runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: "confirmed" })),
            })],
        });
    }))),
    Sheet: (record: typeof one | typeof two | typeof mixed) => East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const rec = $.let(Record.bind(record as typeof two));
        const window = $.let(Data.bindPaged(record as typeof two));
        return Sheet({ record: rec, window, name: "presses", columns: { label: Sheet.column.text(Press, { header: "Label" }) }, edits: { insertRows: false } });
    }))),
};

/** Types into the toolbar's search and says what it answered: how many, and each line it lists. */
async function search(container: HTMLElement, text: string): Promise<{ says: string; lines: string[] }> {
    const box = container.querySelector<HTMLElement>('[data-part="dataset-key-search"]')!;
    const input = box.querySelector("input")!;
    await act(async () => { input.focus(); fireEvent.change(input, { target: { value: text } }); });
    // The box asks once the text has held a moment.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 400); }); });
    await settle();
    return {
        says: /(\d+ match(es)?|No [^.]*match[^.]*)/.exec(box.textContent ?? "")?.[0] ?? box.textContent ?? "",
        lines: [...document.querySelectorAll('[role="listbox"] [role="option"]')].map((option) => option.textContent ?? ""),
    };
}

/** What a search of each record finds, by the words typed. */
const FOUND = [
    { what: "one String source", record: one, asks: [["E", ["Own: E9"]], ["own:P", ["Own: P1"]], ['.own "E9"', ["Own: E9"]]] },
    { what: "two String sources", record: two, asks: [["E", ["Erp: E1", "Erp: E2", "Own: E9"]], ["Q", ["Erp: Q1"]], ["P", ["Own: P1"]], ["erp:E", ["Erp: E1", "Erp: E2"]], ['.erp "E1"', ["Erp: E1"]]] },
    { what: "sources keyed by String and by Integer", record: mixed, asks: [["E", ["Erp: E1", "Erp: E2", "Own: E9"]], ["mes:7", ["Mes: 7"]]] },
] as const;

describe("search over a paged composite record", () => {
    for (const [builder, page] of Object.entries(BUILDERS)) {
        for (const { what, record, asks } of FOUND) {
            test(`a paged ${builder} over ${what} lists every row the text finds, in key order`, async () => {
                const restore = boundFrame(600);
                try {
                    const { container } = await h.mount({ fn: page(record) }, { storageKey: `${builder}-${record.name}` });
                    await settle();
                    for (const [text, lines] of asks) {
                        expect([text, await search(container, text)]).toEqual([text, { says: `${lines.length} match${lines.length === 1 ? "" : "es"}`, lines }]);
                    }
                } finally {
                    restore();
                }
            });
        }
    }

    test("a paged Plan goes to a match in the second source's run by the key it lists", async () => {
        const restore = boundFrame(600);
        try {
            const { container } = await h.mount({ fn: BUILDERS.Plan(two) }, { storageKey: "goes-to" });
            await settle();
            await search(container, "E");
            const line = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((option) => option.textContent === "Own: E9")!;
            await act(async () => { fireEvent.pointerDown(line); fireEvent.mouseDown(line); fireEvent.click(line); });
            await settle();
            expect(container.querySelector('[data-part="dataset-key-search"]')!.textContent).toContain("3 of 3");
        } finally {
            restore();
        }
    });
});

