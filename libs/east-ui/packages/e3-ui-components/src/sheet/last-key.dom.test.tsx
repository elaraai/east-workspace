/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A new row's key over a record keyed by Integer and read a page at a time, on
 * e3 itself (east-workspace#2063): it is one past the record's largest, which
 * the page keeps read before a gesture asks for it — so the first Duplicate
 * makes a row, and so does the first after a Save.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { DictType, East, IntegerType, StringType, StructType } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { editingMessages } from "@elaraai/east-ui-components";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { boundFrame } from "./frame.test-utils.js";
import "../record/index.js";
import "./index.js";

const Order = StructType({ title: StringType });
// More orders than a page holds: the last key is on a page nothing shows.
const LAST = 1200n;
const orders = e3.record("last_key_orders", DictType(IntegerType, Order), {
    initial: new Map(Array.from({ length: Number(LAST) }, (_, i) => [BigInt(i + 1), { title: `Order ${i + 1}` }])),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "sheet/last-key": { orders } }, { measure: false });
let restore: () => void;
beforeEach(() => { restore = boundFrame(400); });
afterEach(() => { restore(); });

const BUILDERS: { readonly [name: string]: Example } = {
    Sheet: { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(orders));
        const window = $.let(Data.bindPaged(orders));
        return Sheet({ record, window, name: "last-key-sheet", columns: { title: Sheet.column.text(Order, { header: "Title" }) }, inspector: true });
    }))) },
    Record: { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(orders));
        const window = $.let(Data.bindPaged(orders));
        return Record({
            record, window, title: "Orders", noun: { singular: "order", plural: "orders" }, name: "last-key-record",
            columns: { title: Record.column.title(Order, { header: "Title" }) }, inspector: true,
        });
    }))) },
};

async function press(node: Element) {
    await act(async () => { fireEvent.click(node); });
    await settle();
}

/** Presses Duplicate on the first order, and says what the status line and the footer answer. */
async function duplicate(c: HTMLElement): Promise<string> {
    const cell = [...c.querySelectorAll<HTMLElement>('[data-slot="cell"][data-key="title"]')].find((el) => el.textContent?.trim() === "Order 1")!;
    await act(async () => { fireEvent.mouseDown(cell, { button: 0 }); fireEvent.mouseUp(cell, { button: 0 }); });
    await settle();
    await press(c.querySelector('[data-inspector-action="duplicate"]')!);
    return `${slot(c, "toolbar").textContent ?? ""} ${slot(c, "footer").textContent ?? ""}`;
}
const button = (c: HTMLElement, name: string) => within(slot(c, "toolbar")).getByRole<HTMLButtonElement>("button", { name });

describe("a new row's key one past the largest of a record read a page at a time", () => {
    for (const [name, surface] of Object.entries(BUILDERS)) test(`a ${name}'s first Duplicate makes a row`, async () => {
        const { container: c } = await h.mount(surface, { storageKey: `last-key-${name}` });
        await settle();
        expect(await duplicate(c)).not.toContain("No new key");
        expect(button(c, editingMessages.discard()).disabled).toBe(false);
    });

    test("and so does its first after a Save, one past the row the Save added", async () => {
        const { container: c } = await h.mount(BUILDERS.Sheet!, { storageKey: "last-key-again" });
        await settle();
        for (const made of [LAST + 1n, LAST + 2n]) {
            expect(await duplicate(c)).not.toContain("No new key");
            await press(button(c, editingMessages.apply()));
            expect((await h.read(orders)).get(made)?.title).toBe("Order 1");
        }
    });
});
