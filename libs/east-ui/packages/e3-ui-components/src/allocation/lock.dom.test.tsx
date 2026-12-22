/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on an Allocation's bins (east-workspace#2063), over a composite
 * record of bins on e3 itself: a bin loads write says why it is locked as the
 * pointer rests on it, and takes no gesture — its form, a drag, a Delete —
 * each saying why.
 */

import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DateTimeType, DictType, East, FloatType, OptionType, SortedMap, StringType, StructType, compareFor, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { TimeStepType } from "@elaraai/east-ui";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED_REASON, heldLocked, type Whose } from "../shared/lock.test-utils.js";
import "./index.js";

const Bin = StructType({ bay: StringType, at: DateTimeType, load: OptionType(StringType), m3: FloatType, kilns: DictType(StringType, FloatType), dryFor: TimeStepType });
const Bins = DictType(StringType, Bin);
const DAY = new Date(Date.UTC(2027, 4, 11));
const binOf = (load: string, hour: number): ValueTypeOf<typeof Bin> => ({
    bay: "b1", at: new Date(Date.UTC(2027, 4, 11, hour)), load: some(load), m3: 30, kilns: new SortedMap<string, number>([], compareFor(StringType)), dryFor: variant("days", 2),
});
const feed = e3.input("allocation_lock_feed", Bins, variant("value", new Map([["E", binOf("l1", 2)]])));
const bins = e3.recordComposite("allocation_lock_bins", Bin, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, East.function([Bins], Bins, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", binOf("l2", 4)]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const loads = e3.record("allocation_lock_loads", DictType(StringType, StructType({ code: StringType, m3: FloatType })), {
    initial: new Map([["l1", { code: "Loaded load", m3: 30 }], ["l2", { code: "Own load", m3: 30 }]]),
});
const Named = StructType({ name: StringType });
const bays = e3.record("allocation_lock_bays", DictType(StringType, Named), { initial: new Map([["b1", { name: "Bay 1" }]]) });
const kilns = e3.record("allocation_lock_kilns", DictType(StringType, StructType({ name: StringType, min: FloatType, max: FloatType })), {
    initial: new Map([["k1", { name: "Kiln 1", min: 0, max: 100 }]]),
});
const BinKey = bins.type.key;
/** A fit that takes anything anywhere: no rule is under test. */
const fits = e3.function("allocation_lock_fit", {
    inputs: [kilns], args: [Allocation.Types.FitRequest({ key: BinKey })], output: Allocation.Types.FitResult({ key: BinKey }),
}, ($, rows, request) => {
    const takes = $.const(variant("fits", { score: 1.0, why: "open", warn: none }), Allocation.Types.Fit);
    return {
        ask: request.ask, resources: rows.map((_$2, _row) => takes), bins: new Map(), arrivals: new Map(), reserve: some(takes), basis: "",
    };
});

const h = e3Harness({ "allocation/lock": { feed, bins, loads, bays, kilns, fits } }, { main: "data-allocation-main" });

const surface: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(bins));
    const arrivals = $.let(Data.bind(loads));
    const lanes = $.let(Data.bind(bays));
    const resources = $.let(Data.bind(kilns));
    const fit = $.let(Func.bind(fits));
    return Allocation({
        id: "lock", fit, inspector: true, view: { layout: "timeline", date: DAY },
        events: { bin: Schedule.events(rows, {
            name: "Bin", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, arrival: "load",
            quantity: { field: "m3", unit: "m³" }, parts: { field: "kilns", of: "kilns" }, hold: "dryFor",
        }) },
        resources: {
            bays: Schedule.resources(lanes.read(), { name: "Bays", icon: "warehouse", label: (b) => b.name }),
            kilns: Schedule.resources(resources.read(), { name: "Kilns", icon: "fire", label: (k) => k.name, min: (k) => k.min, max: (k) => k.max }),
        },
        arrivals: Allocation.arrivals(arrivals.read(), { label: (l) => l.code, quantity: (l) => l.m3, hold: () => variant("days", 2.0) }),
    });
}))) };

const KEY: { readonly [W in Whose]: string } = { loaded: '.erp "E"', own: '.own "O"' };
const bin = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-allocation-card=${JSON.stringify(KEY[whose])}]`)!;
async function select(c: HTMLElement, whose: Whose) {
    await act(async () => { fireEvent.click(bin(c, whose)); });
    await settle();
}

describe("an Allocation's bins of a source loads write", () => {
    test("say they are locked and take no gesture, each saying why; one's own take every one", async () => {
        const user = userEvent.setup();
        const { container: c } = await h.mount(surface, { storageKey: "allocation-lock" });
        await settle();
        expect([bin(c, "loaded").title.includes(LOADED_REASON), bin(c, "own").title.includes(LOADED_REASON)]).toEqual([true, false]);
        await heldLocked({
            container: c, mark: (whose) => bin(c, whose),
            gestures: {
                edit: async (whose) => {
                    await select(c, whose);
                    const quantity = slot(c, "end").querySelector<HTMLInputElement>('[data-field="quantity"] input');
                    if (quantity === null || quantity.closest("fieldset")?.disabled === true) return slot(c, "end").textContent ?? "";
                    await user.clear(quantity);
                    await user.type(quantity, "25{Enter}");
                    return "";
                },
                delete: async (whose) => {
                    await select(c, whose);
                    await act(async () => { fireEvent.keyDown(bin(c, whose), { key: "Delete" }); });
                    await settle();
                    return c.querySelector('[role="alert"]')?.textContent ?? "";
                },
            },
        });
        // It is carried nowhere: no grip takes it, and it has no connector.
        const drags = [bin(c, "loaded"), bin(c, "own")].map((el) => [el.hasAttribute("data-draggable"), el.querySelector("[data-allocation-connector]") !== null]);
        expect(drags).toEqual([[false, false], [true, true]]);
    });
});
