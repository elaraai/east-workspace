/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A Studio deck (#1879), read from its answer over the quarter's orders, a
 * customer a card and its region standing in for a status: its title, its
 * caption, its metrics in short with their units; its status as its latest
 * order has it, or the first of the deck's statuses its orders hold; a status
 * it colours in its colour and any other neutral; its fill against its goal or
 * the largest card's; its groups; and its first N.
 */

import { describe, expect, it } from "vitest";
import { StringType, compareFor, printJq, variant } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import { formatters } from "@elaraai/east-ui-components";
import { queryWords } from "../../query/model/words.js";
import { groupCondition } from "../../query/visual/clicks.js";
import { printVisual } from "../../query/visual/print.js";
import { printSourceOf } from "../../query/visual/source.js";
import { LISTED_ORDERS, QUARTER, answered, asked, visualOf } from "../../query/visual/visual.test-utils.js";
import { studioMessages } from "../messages-en.js";
import { deckModel, itemStatus, type DeckModel, type DeckView } from "./deck-cards.js";

const v = Studio.visual;
const words = queryWords(formatters("en-AU"));
const m = studioMessages;

/** The South Australian orders' status, red; the West Australian's, green and pulsing. */
const STATUSES = [{ value: "SA", color: "danger" as const }, { value: "WA", color: "success" as const, pulse: true }];

/** A deck's view. */
function deckOf(content: ReturnType<typeof v.of>): DeckView {
    const visual = visualOf(content);
    if (visual.view.type !== "deck") throw new Error("not a deck");
    return visual.view.value;
}

/** A deck over the quarter's orders, read from its answer. */
async function modelOf(content: ReturnType<typeof v.of>): Promise<DeckModel> {
    const { asks, answers } = await answered(content);
    const model = deckModel(deckOf(content), asks, answers, LISTED_ORDERS, words, m);
    if (model === undefined) throw new Error("no model");
    return model;
}

/** A deck's cards as they read: each one's title, caption, status, metrics and fill. */
function cardsOf(model: DeckModel) {
    return model.groups.flatMap((group) => group.cards.map(({ item }) => ({
        title: item.title,
        caption: item.sublabel.type === "some" ? item.sublabel.value : undefined,
        status: item.status.type === "some" ? item.status.value : undefined,
        metrics: item.metrics.map((metric) => [metric.label, metric.text.type === "some" ? metric.text.value : undefined]),
        fill: item.fill.type === "some" ? [item.fill.value.value, item.fill.value.max, item.fill.value.text.type === "some" ? item.fill.value.text.value : undefined] : undefined,
    })));
}

describe("deckModel", () => {
    it("draws a card a customer, in its order: its name, its region under it, its values in short with their units, its status as its latest order has it, its units its fill against its goal", async () => {
        const model = await modelOf(v.of("orders", v.deck({
            item: v.group("customer"), caption: "region", values: [v.sum("revenue"), v.count()], status: "region", statuses: STATUSES,
            fill: v.sum("units", { goal: 10 }),
        })));
        // Northwind's orders: SA in July, VIC in August — its latest VIC's; Summit's SA, then WA in September.
        expect(cardsOf(model)).toEqual([
            { title: "Harbour", caption: "NSW", status: "NSW", metrics: [["Revenue", "50.00 AUD"], ["Orders", "1 orders"]], fill: [1, 10, "1"] },
            { title: "Northwind", caption: "SA", status: "VIC", metrics: [["Revenue", "130.00 AUD"], ["Orders", "2 orders"]], fill: [8, 10, "8"] },
            { title: "Summit", caption: "SA", status: "WA", metrics: [["Revenue", "90.00 AUD"], ["Orders", "2 orders"]], fill: [3, 10, "3"] },
        ]);
        expect([model.groups.map((group) => group.key), model.layout, model.shown]).toEqual([[""], "grid", undefined]);
        // Each card stands for its customer: what a click on it is made on, as a list's row is.
        expect(model.groups[0]!.cards.map((card) => card.clicked.map((clicked) => printJq(groupCondition(clicked.group, clicked.key, clicked.type)!).text)))
            .toEqual([[`.customer == "Harbour"`], [`.customer == "Northwind"`], [`.customer == "Summit"`]]);
    });

    it("colours a status the deck lists in its theme colour, still or pulsing, and draws any other a neutral tag of its own words (§8)", async () => {
        const model = await modelOf(v.of("orders", v.deck({ item: v.group("customer"), values: [], status: "region", statuses: STATUSES })));
        // The registry is an East dict: its keys in their order, the rank kept by the deck's statuses.
        expect([...model.statuses].map(([key, status]) => [key, status.label, status.color, status.pulse])).toEqual([
            ["NSW", "NSW", variant("token", variant("neutral", null)), false],
            ["SA", "SA", variant("token", variant("danger", null)), false],
            ["VIC", "VIC", variant("token", variant("neutral", null)), false],
            ["WA", "WA", variant("token", variant("success", null)), true],
        ]);
    });

    it("ranked, shows the first of its statuses an item's orders hold, in the deck's order, else the first they hold; so does latest over a source with no date range (§2)", async () => {
        const ranked = await modelOf(v.of("orders", v.deck({ item: v.group("customer"), values: [], status: "region", read: "ranked", statuses: STATUSES })));
        // Northwind holds SA and VIC: SA, listed; Summit SA and WA: SA, listed first; Harbour NSW alone, listed nowhere.
        expect(cardsOf(ranked).map((card) => [card.title, card.status])).toEqual([["Harbour", "NSW"], ["Northwind", "SA"], ["Summit", "SA"]]);
        // A source with no date range has no latest order to read: every value its rows hold, ranked.
        const content = v.of("orders", v.deck({ item: v.group("customer"), values: [], status: "region", statuses: STATUSES }));
        const printed = printVisual(visualOf(content), { ...printSourceOf(LISTED_ORDERS)!, range: undefined }, QUARTER);
        if (printed.kind !== "asks") throw new Error(`printed ${printed.kind}`);
        const undated = deckModel(deckOf(content), printed.asks, await Promise.all(printed.asks.map((ask) => asked(ask.program))), LISTED_ORDERS, words, m);
        expect(cardsOf(undated!).map((card) => [card.title, card.status])).toEqual([["Harbour", "NSW"], ["Northwind", "SA"], ["Summit", "SA"]]);
        // An item whose rows hold no value has no status; the rank decides among those they hold.
        expect([itemStatus([], []), itemStatus(["b", "a"], [{ value: "a", color: variant("info", null), pulse: false }]), itemStatus(["b", "c"], [])]).toEqual([undefined, "a", "b"]);
    });

    it("draws its fill against the largest card's where its value has no goal; a card with none draws its bar empty and says so", async () => {
        const model = await modelOf(v.of("orders", v.deck({ item: v.group("customer"), values: [], fill: v.max("margin") })));
        // Margins: Harbour's none recorded, Northwind's 0.2 and 0.3, Summit's 0.1 and 0.4 — the largest 0.4.
        expect(cardsOf(model).map((card) => [card.title, card.fill])).toEqual([["Harbour", [0, 0.4, "no data"]], ["Northwind", [0.3, 0.4, "30%"]], ["Summit", [0.4, 0.4, "40%"]]]);
    });

    it("groups its cards by a field — each under its first order's value, the groups in their value's order — or by the status each shows, in their rank", async () => {
        const byRegion = await modelOf(v.of("orders", v.deck({ item: v.group("customer"), values: [], group: "region", layout: "list" })));
        expect([byRegion.layout, byRegion.groups.map((group) => [group.label, group.status, group.cards.map((card) => card.item.title)])]).toEqual([
            "list", [["NSW", undefined, ["Harbour"]], ["SA", undefined, ["Northwind", "Summit"]]],
        ]);
        // Grouped by its status field: Summit's WA, listed, first; then NSW and VIC, listed nowhere, in their own order.
        const byStatus = await modelOf(v.of("orders", v.deck({ item: v.group("customer"), values: [], status: "region", statuses: STATUSES, group: "region" })));
        expect(byStatus.groups.map((group) => [group.label, group.status, group.cards.map((card) => card.item.title)])).toEqual([
            ["WA", "WA", ["Summit"]], ["NSW", "NSW", ["Harbour"]], ["VIC", "VIC", ["Northwind"]],
        ]);
    });

    it("keeps its item's first N, and says what it holds of how many", async () => {
        const model = await modelOf(v.of("orders", v.deck({ item: v.group("customer", { sort: "high", top: 2n }), values: [v.sum("revenue")] })));
        expect([cardsOf(model).map((card) => card.title), model.shown]).toEqual([["Northwind", "Summit"], { shown: 2, of: 3 }]);
        // A card with no status, no caption and no fill draws none of them.
        expect(cardsOf(model)[0]).toEqual({ title: "Northwind", caption: undefined, status: undefined, metrics: [["Revenue", "130.00 AUD"]], fill: undefined });
    });

    it("caps shown at the cards actually held when top exceeds a cut answer, and ignores non-finite fill values", async () => {
        const content = v.of("orders", v.deck({ item: v.group("customer", { top: 5n }), values: [], fill: v.sum("revenue") }));
        const { asks, answers } = await answered(content);
        const first = answers[0]!;
        if (first.kind !== "answered") throw new Error("expected answered");
        // Simulate a cut answer (of = 10, held = 3 < top = 5) with a NaN fill on the first row.
        const mutated = {
            ...first,
            groups: 10,
            rows: first.rows.map((row, idx) => (idx === 0 ? { ...row, v0: Number.NaN } : row)),
        };
        const model = deckModel(deckOf(content), asks, [mutated], LISTED_ORDERS, words, m)!;
        expect(model.shown).toEqual({ shown: 3, of: 10 });
        expect(cardsOf(model).map((card) => [card.title, card.fill])).toEqual([
            ["Harbour", [0, 130, "no data"]],
            ["Northwind", [130, 130, "130.00"]],
            ["Summit", [90, 130, "90.00"]],
        ]);
    });

    it("orders deck cards A to Z by formatted label when sort is label, before slicing top N", async () => {
        const natural = await modelOf(v.of("orders", v.deck({ item: v.group("ordered_at", { bucket: "month", sort: "natural" }), values: [v.sum("revenue")] })));
        const byLabel = await modelOf(v.of("orders", v.deck({ item: v.group("ordered_at", { bucket: "month", sort: "label" }), values: [v.sum("revenue")] })));
        const sortedTitles = [...cardsOf(natural).map((c) => c.title)].sort(compareFor(StringType));
        expect(cardsOf(byLabel).map((c) => c.title)).toEqual(sortedTitles);
        expect(cardsOf(byLabel).map((c) => c.title)).not.toEqual(cardsOf(natural).map((c) => c.title));

        const topTwo = await modelOf(v.of("orders", v.deck({ item: v.group("ordered_at", { bucket: "month", sort: "label", top: 2n }), values: [v.sum("revenue")] })));
        expect(cardsOf(topTwo).map((c) => c.title)).toEqual(sortedTitles.slice(0, 2));
    });
});
