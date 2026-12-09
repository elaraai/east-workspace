/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The inspector's shared parts (`slot-recipes/inspector.ts`) are spread under each builder's inspector's own slots, and
 * the Roster and the Calendar draw their inspectors with the Plan's inspector's styles spread over their own builder's
 * (`{ ...builder, ...planInspector }`): a part the Plan's inspector names as one of their builder's own slots takes that
 * slot's place in their inspectors. A line's label (`title`) took the Record's title under its band so — 18px, ruled —
 * until the shared part was named apart (8 Dec 2026). The slots they share by name are the ones their inspectors draw
 * with on purpose, and no other: a view's root, its head and its eyebrow (`ScheduleInspectorHead`), its gestures, its
 * empty state, a schedule status's badge, and the Roster's Summary's figures — its `summary` set back to its own after
 * the spread.
 */
import { expect, test } from "vitest";
import { system } from "./index.js";

/** A slot recipe's slots, as the theme holds it. */
const slotsOf = (key: string) => (system.getSlotRecipe(key) as { slots: readonly string[] }).slots;

test("the Plan inspector's parts name no slot of the Roster's or the Calendar's own but those their inspectors draw with on purpose", () => {
    const parts = new Set(slotsOf("planInspector"));
    const named = (key: string) => slotsOf(key).filter((slot) => parts.has(slot)).sort();
    expect({ roster: named("rosterBuilder"), calendar: named("calendar") }).toEqual({
        roster: ["actions", "empty", "eyebrow", "head", "root", "stat", "statLabel", "statValue", "status", "summary"],
        calendar: ["actions", "empty", "head", "root", "status"],
    });
});
