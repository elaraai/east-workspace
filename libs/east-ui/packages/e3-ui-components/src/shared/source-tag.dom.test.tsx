/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The tag that says which source a row came from (`source-tag.tsx`,
 * east-workspace#2079): what each kind of locked row draws, and which tag a
 * source has as the bindings on a page come and go; and that it keeps its own
 * ink on an item Colour by fills. Its look, and the room it leaves a row's own
 * words, are the showcase's responsive suite's to measure.
 */

import { StrictMode, useCallback, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { ArrayType, DictType, East, SortedMap, StringType, StructType, VariantType, compareFor, none, toEastTypeValue, variant } from "@elaraai/east";
import { Record, RecordBindHandleType, RecordBindingSourceType, externalLockMessage, type RecordSourceTag, type RecordSourceTags } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { system } from "@elaraai/east-ui-components";
import { act } from "../e3-web-mount.test-utils.js";
import { RecordRuntime, defaultRecordRuntime, recordDriftChannelKey, type RecordApi } from "../platform/record-runtime.js";
import { LOCK_TEXT, lockOrigin } from "./lock.js";
import { SourceTag } from "./source-tag.js";

const KeyType = VariantType({ erp: StringType, warehouse_management: StringType, own: StringType });
const HANDLE = toEastTypeValue(RecordBindHandleType(DictType(KeyType, StringType), {}));
const SOURCES = [{ name: "erp", external: true }, { name: "own", external: false }, { name: "warehouse_management", external: true }];

/** Tags, by source, as a binding hands them over. */
const tags = (given: Readonly<{ [source: string]: RecordSourceTag }>): RecordSourceTags => new SortedMap(Object.entries(given), compareFor(StringType));
const ERP = variant("label", "ERP");
const WAREHOUSE = variant("icon", { prefix: "fas", name: "warehouse", label: none, style: none });

/** An e3 that has described no record yet: a page's own tags are known without it. */
const API = { describe: () => new Promise<never>(() => undefined) } as unknown as RecordApi;

/** Binds `orders` as an evaluation does, and stands for it until it is let go: what a drawn task's subscription is. */
function bind(runtime: RecordRuntime, given: RecordSourceTags): () => void {
    runtime.enableTracking();
    runtime.buildHandle(HANDLE, "orders", SOURCES, given);
    const stops = [...runtime.disableTracking().keys()].map((key) => runtime.subscribe(key, () => undefined));
    return () => { for (const stop of stops) stop(); };
}
/** What each declaration standing settles to, once the runtime has heard of it. */
const settled = async (): Promise<void> => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => { defaultRecordRuntime.initialize(API, {} as never, "ws"); });
afterEach(() => {
    cleanup();
    defaultRecordRuntime.clear();
});

describe("a source's tag, as the bindings on a page give it", () => {
    test("is the binding's, under any name of the record; a source it does not tag has none, nor has one of another record", () => {
        bind(defaultRecordRuntime, tags({ erp: ERP }));
        for (const name of ["orders", ".records.orders", "orders@by_time", 'orders#.erp "E1"']) expect(defaultRecordRuntime.sourceTagOf(name, "erp")).toEqual(ERP);
        expect(defaultRecordRuntime.sourceTagOf("orders", "warehouse_management")).toBeUndefined();
        expect(defaultRecordRuntime.sourceTagOf("jobs", "erp")).toBeUndefined();
    });

    test("of two that tag it apart is the first's, however often either is bound again, and the other's once the first is gone", async () => {
        const first = bind(defaultRecordRuntime, tags({ erp: ERP }));
        const second = bind(defaultRecordRuntime, tags({ erp: variant("label", "SAP"), warehouse_management: WAREHOUSE }));
        await settled();
        const now = () => ["erp", "warehouse_management"].map((source) => defaultRecordRuntime.sourceTagOf("orders", source));
        expect(now()).toEqual([ERP, WAREHOUSE]);
        const version = defaultRecordRuntime.getKeyVersion(recordDriftChannelKey("ws", "orders"));
        for (const given of [{ erp: variant("label", "SAP"), warehouse_management: WAREHOUSE }, { erp: ERP }]) {
            bind(defaultRecordRuntime, tags(given))();
            await settled();
            expect(now()).toEqual([ERP, WAREHOUSE]);
        }
        expect(defaultRecordRuntime.getKeyVersion(recordDriftChannelKey("ws", "orders"))).toBe(version);
        first();
        await settled();
        expect(now()).toEqual([variant("label", "SAP"), WAREHOUSE]);
        second();
    });

    test("is no part of what the record is held to: bindings that differ in a tag share a handle, and neither drifts", async () => {
        const runtime = new RecordRuntime();
        const described = { mutations: [], sources: SOURCES };
        runtime.initialize({ describe: async () => described } as unknown as RecordApi, {} as never, "ws");
        const plain = runtime.buildHandle(HANDLE, "orders", SOURCES);
        expect(runtime.buildHandle(HANDLE, "orders", SOURCES, tags({ erp: ERP }))).toBe(plain);
        await runtime.refreshSignatures();
        expect(runtime.sourceDriftOf("orders")).toBeNull();
    });

    test("comes with the program `Record.bind` builds; a page exported before it could give one still binds, each source by its own name", () => {
        const Order = StructType({ title: StringType });
        const orders = e3.recordComposite("orders", Order, {
            sources: (source) => ({ erp: source.load(StringType, ArrayType(Order), () => undefined), own: source.mutations(StringType) }),
        });
        const platform = [...defaultRecordRuntime.buildPlatform(null), ...defaultRecordRuntime.buildPrimitives()];
        East.compile(East.function([], undefined, () => Record.bind(orders, { sources: { erp: variant("icon", { prefix: "fas", name: "warehouse" }) } })), platform)();
        expect(defaultRecordRuntime.sourceTagOf("orders", "erp")).toEqual(WAREHOUSE);
        // The call as an earlier release's `Record.bind` makes it: declared here as that release declares it, compiled over
        // this one's runtime, which holds a program to the arguments its platform functions take.
        defaultRecordRuntime.clear();
        defaultRecordRuntime.initialize(API, {} as never, "ws");
        const released = East.genericPlatform("record_bind", ["H"], [StringType, ArrayType(RecordBindingSourceType)], "H", { optional: true });
        const Handle = RecordBindHandleType(DictType(KeyType, StringType), {});
        East.compile(East.function([], undefined, () => released([Handle], "orders", East.value(SOURCES, ArrayType(RecordBindingSourceType)))), platform)();
        expect(defaultRecordRuntime.sourceTagOf("orders", "erp")).toBeUndefined();
    });
});

describe("the tag a row draws", () => {
    const view = (reason: string | undefined, size?: "row" | "item" | "bare") => {
        const { container } = render(<StrictMode><ChakraProvider value={system}><SourceTag origin={lockOrigin("orders", reason)} says={reason} size={size} /></ChakraProvider></StrictMode>);
        return container.querySelector<HTMLElement>('[data-slot="sourceTag"]');
    };

    test("is the source's own name until the page binds it another; hovering says the source whole", async () => {
        const plain = bind(defaultRecordRuntime, tags({}));
        const tag = view(externalLockMessage("warehouse_management"))!;
        expect([tag.textContent, tag.title, tag.dataset["source"]]).toEqual(["warehouse_management", 'Managed by external source "warehouse_management"', "warehouse_management"]);
        // The page's output written again, as a redeploy writes it: the record bound anew, and the old binding gone with it.
        await act(async () => { bind(defaultRecordRuntime, tags({ warehouse_management: variant("label", "WMS") })); plain(); });
        await settled();
        expect([tag.textContent, tag.title]).toEqual(["WMS", 'Managed by external source "warehouse_management"']);
    });

    test("is an icon that names the source to a screen reader", () => {
        bind(defaultRecordRuntime, tags({ warehouse_management: WAREHOUSE }));
        const tag = view(externalLockMessage("warehouse_management"), "item")!;
        expect([tag.textContent, tag.getAttribute("role"), tag.getAttribute("aria-label")]).toEqual(["", "img", "warehouse_management"]);
        expect(tag.querySelector("svg")?.getAttribute("data-icon")).toBe("warehouse");
    });

    test.each(["row", "item", "bare"] as const)("keeps its own ink on a coloured item, in the %s size, its words or its icon: it has a fill of its own", (size) => {
        bind(defaultRecordRuntime, tags({ warehouse_management: WAREHOUSE }));
        // The recipe's own rule: what of an item on a number's step is set in the step's ink.
        const recipe = system.getSlotRecipe("itemColor") as unknown as { base: { card: Readonly<{ [selector: string]: object }> } };
        const inked = Object.keys(recipe.base.card["&[data-item-color=step]"]!).find((rule) => rule.startsWith("& *"))!.replaceAll("&", "[data-item-color=step]");
        const { container } = render(<ChakraProvider value={system}><div data-item-color="step"><b>Job 4</b>
            {["erp", "warehouse_management"].map((source) => <SourceTag key={source} origin={lockOrigin("orders", externalLockMessage(source))} says={undefined} size={size} />)}</div></ChakraProvider>);
        const drawn = [...container.querySelectorAll<HTMLElement>('[data-slot="sourceTag"]')];
        expect([container.querySelector("b")!.matches(inked), ...drawn.flatMap((tag) => [tag, ...tag.querySelectorAll("*")]).map((el) => el.matches(inked))]).toEqual([true, false, false, false, false]);
        const look = system.getSlotRecipe("sourceTag") as unknown as { base: { root: { background?: string } }; variants: { size: Readonly<{ [size: string]: { root: object } }> } };
        expect([look.base.root.background, "background" in look.variants.size[size]!.root]).toEqual(["bg.subtle", false]);
    });

    test.each([undefined, LOCK_TEXT.rule, LOCK_TEXT.check, LOCK_TEXT.unread, "Booked centrally"])("is none for a row no load writes: %s", (reason) => {
        expect(view(reason)).toBeNull();
    });
});

/** Tells the runtime apart from React: a tag drawn under StrictMode lets its record go as it leaves. */
test("a tag that leaves the page lets its record go", async () => {
    let show = (_on: boolean): void => {};
    const Page = () => {
        const [on, setOn] = useState(true);
        const toggle = useCallback((next: boolean) => { setOn(next); }, []);
        useEffect(() => { show = toggle; }, [toggle]);
        return on ? <SourceTag origin={lockOrigin("orders", externalLockMessage("erp"))} says={undefined} /> : null;
    };
    const held = () => (defaultRecordRuntime as unknown as { keySubscribers: Map<string, unknown> }).keySubscribers.has(recordDriftChannelKey("ws", "orders"));
    render(<ChakraProvider value={system}><Page /></ChakraProvider>);
    expect(held()).toBe(true);
    await act(async () => { show(false); });
    expect(held()).toBe(false);
});
