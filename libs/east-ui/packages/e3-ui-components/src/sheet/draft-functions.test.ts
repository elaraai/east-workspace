/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 */

import { expect, test } from "vitest";
import { ArrayType, StringType, StructType, none, toEastTypeValue, variant } from "@elaraai/east";
import { Sheet } from "@elaraai/e3-ui/internal";
import { Ruled, ruled } from "../shared/functions.test-utils.js";
import { actionColumnOf } from "./actions/model.js";
import { draftChanges } from "./draft-state.js";
import { liftDraft } from "./draft-values.js";
import type { SheetColumnMeta } from "./model.js";

test("a draft's function is a field it changes, and the same function made again is not", () => {
    const Draft = Sheet.Types.Draft(Ruled);
    const changes = draftChanges(Draft);
    const began = liftDraft(Draft, ruled(1n));
    expect(changes(began, liftDraft(Draft, ruled(2n)))).toBe(1);
    expect(changes(began, liftDraft(Draft, ruled(1n)))).toBe(0);
});

test("an action's value with another function is another value, and with the same one made again the same", () => {
    const price = { case: "price", label: "Price", state: "Priced", tone: none, icon: none, next: [], take: variant("button", null), valueType: toEastTypeValue(Ruled), initial: none, updates: none };
    const column = { kind: "action", raw: { kind: variant("action", { cases: [price], start: ["price"], gate: () => [], scope: variant("draft", null), summary: "", name: none, title: none }) } };
    const { equal } = actionColumnOf(column as unknown as SheetColumnMeta)!.cases.get("price")!;
    expect([equal(ruled(1n), ruled(1n)), equal(ruled(1n), ruled(2n))]).toEqual([true, false]);
});

test("with loose rows between the groups (#846), a loose row's draft changes as a whole by its function alone", () => {
    const EntryDraft = Sheet.Types.DraftEntry(Sheet.Types.Entry(StructType({ name: StringType, rows: ArrayType(Ruled) }), "rows"));
    const loose = (n: bigint) => liftDraft(EntryDraft, variant("row", ruled(n)));
    expect(draftChanges(EntryDraft)(loose(1n), loose(2n))).toBe(1);
    expect(draftChanges(EntryDraft)(loose(1n), loose(1n))).toBe(0);
});
