/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A redeploy that declares a record's sources anew, under a page that is open,
 * against the real `e3-web` engine (east-workspace#2063). The deployed package
 * loads `erp`; the page was built while a person still edited it. The page
 * locks what is loaded now, whether its rows are read whole or a page at a
 * time, and its output written again draws in place of the old, over the
 * sources as they are declared now.
 */

import { useMemo, useState } from "react";
import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import { ArrayType, DictType, East, StringType, StructType, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { EastChakraComponent, getRegisteredPlatformImplementations } from "@elaraai/east-ui-components";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { act, e3Harness, programOf, settle, type Example } from "../e3-web-mount.test-utils.js";
import { boundFrame } from "../sheet/frame.test-utils.js";
import { defaultRecordRuntime } from "./record-runtime.js";
import "../sheet/frame/index.js";

const Order = StructType({ code: StringType, title: StringType });
type OrderValue = ValueTypeOf<typeof Order>;

const FeedType = ArrayType(Order);
const feed = e3.input("redeploy_feed", FeedType, variant("value", [{ code: "ERP-1", title: "Steel Coil" }]));
const own = new Map<string, OrderValue>([["PLAN-1", { code: "PLAN-1", title: "Local Draft" }]]);

/** The record as it is deployed: `erp` is loaded. */
const orders = e3.recordComposite("redeploy_orders", Order, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, feed, East.function([FeedType], DictType(StringType, Order),
            (_$, rows) => rows.toDict((_$2, row) => row.code, (_$2, row) => row))),
        own: source.mutations(StringType),
    }),
    initial: { own },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** The same record as an older package declared it: `erp` was edited by hand. The page is built against it. */
const older = e3.recordComposite("redeploy_orders", Order, {
    sources: (source) => ({ erp: source.mutations(StringType), own: source.mutations(StringType) }),
    initial: { erp: new Map(), own: new Map() },
    mutations: (mutation) => ({ patch: mutation.patch() }),
}) as unknown as typeof orders;

const h = e3Harness({ redeploy: { feed, orders } }, { measure: false });

/** A Sheet over a declaration of the record, its rows read whole or a page at a time. */
const sheetOf = (record: typeof orders, paged: boolean): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const rec = $.let(Record.bind(record));
        const columns = { code: Sheet.column.text(Order, { header: "Code" }), title: Sheet.column.text(Order, { header: "Title" }) };
        const shared = { record: rec, columns, name: "orders", edits: { insertRows: false }, inspector: true } as const;
        if (!paged) return Sheet(shared);
        const window = $.let(Data.bindPaged(record));
        return Sheet({ ...shared, window });
    }))),
});

const rowOf = (container: HTMLElement, text: string): HTMLElement =>
    [...container.querySelectorAll<HTMLElement>('[data-slot="row"]')].find((row) => row.textContent?.includes(text))!;

/** Selects a row's title, and says whether the inspector draws a field for it that takes a change. */
async function takesEdit(container: HTMLElement, title: string): Promise<boolean> {
    await act(async () => { fireEvent.mouseDown(rowOf(container, title).querySelector('[data-key="title"]')!, { button: 0 }); });
    await settle();
    const field = [...container.querySelectorAll<HTMLInputElement>('[data-inspector-fields="form"] input')].find((input) => input.value === title);
    return field !== undefined && !field.readOnly && !field.disabled;
}

describe("a redeploy that makes a source a load, under an open page", () => {
    for (const paged of [false, true]) {
        test(`a page built before it, over rows read ${paged ? "a page at a time" : "whole"}, locks the rows loads write now, and no other`, async () => {
            const restore = boundFrame(400);
            try {
                const { container } = await h.mount(sheetOf(older, paged), { storageKey: `older-${paged}` });
                await settle();
                expect(rowOf(container, "Steel Coil").hasAttribute("data-locked")).toBe(true);
                expect(await takesEdit(container, "Steel Coil")).toBe(false);
                expect(rowOf(container, "Local Draft").hasAttribute("data-locked")).toBe(false);
                expect(await takesEdit(container, "Local Draft")).toBe(true);
                expect(defaultRecordRuntime.sourceDriftOf("redeploy_orders")?.newlyExternal).toEqual(["erp"]);
            } finally {
                restore();
            }
        });
    }

    test("the page's output written again binds the record as it is declared now, in place of the old", async () => {
        const restore = boundFrame(400);
        try {
            const before = programOf(sheetOf(older, false));
            const after = programOf(sheetOf(orders, false));
            let redeploy = (): void => {};
            // As a UI task's preview does: the task's output is evaluated again where it is mounted, once its value has moved.
            const Task = () => {
                const [now, setNow] = useState(false);
                redeploy = () => { setNow(true); };
                const value = useMemo(() => (now ? after() : before()), [now]);
                return <EastChakraComponent value={value} storageKey="task" />;
            };
            const { container } = await h.mount(sheetOf(older, false), { view: <Task /> });
            await settle();
            await act(async () => { redeploy(); });
            await settle();
            expect(container.textContent).not.toContain("conflicting source declarations");
            expect(rowOf(container, "Steel Coil").hasAttribute("data-locked")).toBe(true);
            expect(rowOf(container, "Local Draft").hasAttribute("data-locked")).toBe(false);
            // The page is the deployed one's: nothing to reload for.
            expect(defaultRecordRuntime.sourceDriftOf("redeploy_orders")).toBeNull();
        } finally {
            restore();
        }
    });

    test("the declaration bound last is the page's, whichever came first, and each is held to the deployed record's", async () => {
        const stop = await h.install(sheetOf(orders, false));
        try {
            const platform = getRegisteredPlatformImplementations();
            const bind = (record: typeof orders) => East.compile(East.function([], undefined, () => Record.bind(record)), platform);
            const now = bind(orders), then = bind(older);
            const read = async (made: () => unknown) => {
                const handle = made() as { binding: { sources: readonly { name: string; external: boolean }[] } };
                await settle();
                return [handle.binding.sources.filter((source) => source.external).map((source) => source.name),
                    defaultRecordRuntime.sourceDriftOf("redeploy_orders")?.newlyExternal];
            };
            expect(await read(now)).toEqual([["erp"], undefined]);
            expect(await read(then)).toEqual([[], ["erp"]]);
            expect(await read(now)).toEqual([["erp"], undefined]);
            // A source loads write is locked under either.
            expect(defaultRecordRuntime.externalSourceForId("redeploy_orders", orders.type.key, '.erp "ERP-1"')).toBe("erp");
        } finally {
            stop();
        }
    });
});
