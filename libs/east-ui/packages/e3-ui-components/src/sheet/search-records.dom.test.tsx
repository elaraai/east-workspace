/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Sheet's author leaving Search Records out of its toolbar (#1889), on e3
 * itself. Off, the toolbar holds no key search over any of the rows it seeks:
 * its rail's `rows` source, a record read a window at a time, or rows paged
 * straight from `data`; Go to issue, the pager and the rail are not the
 * search's, and stay. Each is checked with two sheets, alike but for the prop:
 * the work orders over the rail's `rows` source (`sheetRecordIndexes`,
 * `sheetNoSearchRecords`), and the same 50,000 work orders read a window at a
 * time beside their record and paged straight from `data` with the record's
 * Save, each under a rail of the operations its library's tab lists, so the
 * row — the box, the rail, the scope badge and the history — has items to
 * fold at its floor. Left as it is, the box is in the row at every width and
 * a key typed into it is sought through e3; turned off, it is drawn at no
 * width, every other item of the row stands where it stands with no row to
 * search, and a search made at each width seeks nothing
 * (`shared/search-left-out.test-utils.ts`).
 */
import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import { East } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet";
import * as records from "@elaraai/e3-ui/examples/sheet/sheet-records";
import { searchAsksNothing, searchLeftOut, searchShown, type SearchRecordsExamples } from "../shared/search-left-out.test-utils.js";
import { act, settle, sheetHarness, slot } from "./frame/harness.test-utils.js";

const h = sheetHarness({ modules: { "sheet/sheet": ex, "sheet/sheet-records": records } });

const COLUMNS = {
    reference: Sheet.column.text(records.IndexedWork, { header: "Reference", width: "136px" }),
    job: Sheet.column.text(records.IndexedWork, { header: "Job", width: "180px" }),
};

/**
 * The 50,000 work orders, their rows read a page at a time — `record`, beside their record, or `data`, its Save the
 * record's — under a rail of the operations its library's tab lists, and Search Records as its author leaves it, or left
 * out.
 *
 * @param rows - Where the rows come from
 * @param searchRecords - `false` to leave Search Records out; left as it is otherwise
 * @returns The page's program
 */
function ordersOver(rows: "record" | "data", searchRecords?: false) {
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const orders = $.let(Record.bind(records.indexedWorkOrders));
        const page = $.let(Data.bindPaged(records.indexedWorkOrders));
        const operations = $.let(Data.bind(ex.sheetWorkshopOperationTemplates));
        const slice = $.let(Slice.bindRecords(`test.sheetSearchRecords.${rows}`, {
            operations: {
                source: Data.bindPaged(ex.sheetWorkshopOperationTemplates, { indexes: ["sheet_workshop_operation_templates_by_group"] }),
                fields: { group: { label: "Group", hints: ["Operations", "Dispatch"] } },
            },
        }));
        return Sheet({
            ...(rows === "record" ? { record: orders, window: page } : { data: page, onApply: Record.onApply(orders) }),
            // A work order's fields beside these columns, which nothing here sets: the sheet adds none.
            name: `orders-${rows}`, columns: COLUMNS, slice: { slice }, edits: { insertRows: false },
            library: [Sheet.library.tab(operations.read(), { name: "Operations", key: (_o, key) => key, label: (o) => o.name, source: "operations" })],
            ...(searchRecords === undefined ? {} : { searchRecords }),
        });
    }))) };
}

/** The work orders, their rows the rail's `rows` source, with Search Records and without; what is typed, the start of their references. */
const rail: SearchRecordsExamples = {
    h,
    shown: () => h.mount(records.sheetRecordIndexes),
    leftOut: () => h.mount(records.sheetNoSearchRecords),
    typed: "JOB-1234",
    // The views' chip folds last into the search's popover where the row holds one (#1345): with no search it stays in the row.
    intoView: ["tabs>5"],
};

/** The work orders read a window at a time beside their record, with Search Records and without; what is typed, the start of a reference past the first window. */
const record: SearchRecordsExamples = {
    h,
    shown: () => h.mount(ordersOver("record")),
    leftOut: () => h.mount(ordersOver("record", false)),
    typed: "JOB-2345",
};

/** The work orders paged straight from `data`, with Search Records and without; what is typed, the start of a reference past the first window. */
const data: SearchRecordsExamples = {
    h,
    shown: () => h.mount(ordersOver("data")),
    leftOut: () => h.mount(ordersOver("data", false)),
    typed: "JOB-2345",
};

describe("over its rail's `rows` source", () => {
    test("left as it is, Search Records is in the toolbar at every width, and a work order's reference typed into it is sought through e3 (#1889)", async () => {
        await searchShown(rail);
    });

    test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no row to search (#1889)", async () => {
        await searchLeftOut(rail);
    });

    test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1889)", async () => {
        await searchAsksNothing(rail);
    });

    test("⌘F and ⌘/ in the grid: left as it is, the grid takes them from the browser, the focus in Search Records' box; `searchRecords={false}`, the row — its views, its rail and its history — holds no box, and they are the browser's (#1889)", async () => {
        for (const [mount, shown] of [[rail.shown, true], [rail.leftOut, false]] as const) {
            const { container, unmount } = await mount();
            await settle();
            const grid = container.querySelector<HTMLElement>('[role="grid"]')!;
            const box = slot(container, "toolbar")?.querySelector("[data-toolbar-item='seek'] input") ?? null;
            expect(box !== null, "Search Records' box in the row").toBe(shown);
            for (const key of ["f", "/"]) {
                grid.focus();
                let browsers = true;
                await act(async () => { browsers = fireEvent.keyDown(grid, { key, metaKey: true }); });
                await settle();
                expect(browsers, `the browser keeps ⌘${key}`).toBe(!shown);
                expect(document.activeElement, `the focus after ⌘${key}`).toBe(shown ? box : grid);
            }
            unmount();
        }
    });
});

describe("over a record read a window at a time", () => {
    test("left as it is, Search Records is in the toolbar at every width, and a job's key typed into it is sought through e3 (#1889)", async () => {
        await searchShown(record);
    });

    test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no row to search (#1889)", async () => {
        await searchLeftOut(record);
    });

    test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1889)", async () => {
        await searchAsksNothing(record);
    });
});

describe("over rows paged straight from `data`", () => {
    test("left as it is, Search Records is in the toolbar at every width, and a job's key typed into it is sought through e3 (#1889)", async () => {
        await searchShown(data);
    });

    test("`searchRecords={false}` draws Search Records at no width, a phone's included, and every other item of the toolbar stands where it stands with no row to search (#1889)", async () => {
        await searchLeftOut(data);
    });

    test("`searchRecords={false}` seeks nothing for a search, at a desktop's width, the row's floor or a phone's (#1889)", async () => {
        await searchAsksNothing(data);
    });
});
