/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Plan slot recipe — the temporally-aligned composite canvas's whole visual
 * vocabulary (`Plan Spec.html` §1–§11 / the §8 compliance sheet), as recipe
 * slots over semantic tokens (light + dark for free; no raw hex).
 *
 * The recipe is assembled from its parts (#817) — `plan/shell.ts` (chrome),
 * `plan/rows.ts` (the alignment contract, gutter, focus, groups),
 * `plan/elements.ts` (marks at an instant), `plan/cells.ts` (what is quantised
 * to a bucket), `plan/columns.ts` (the columns a host sets beside the names)
 * and `plan/narrow.ts` (the §10 layout) — with the lifecycle
 * axis shared from `plan/states.ts`, the keyboard focus rings from
 * `plan/focus.ts` (#819), and the now line from the time part every canvas
 * that marks now shares (`time/now.ts`, #1148).
 *
 * Every height the model also computes — rows, group bands and the bands a
 * links focus gathers under, strips and their marks, bars, tiles, chips, the
 * chrome bands — is read from the canvas's geometry variables
 * (`--plan-row-h`, `--plan-strip-h`, …), which the
 * canvas writes once from the ONE geometry table (e3-ui-components'
 * `plan/geometry.ts`, where the Plan renders since #1177) that `rowHeight`
 * computes from. Density is geometry, so the recipe has no density variant.
 *
 * Run-state styling is the §4.3 truth table, driven by the `data-state`
 * attribute (obs / appr / prop / propRemoved / estimated / rejected) +
 * `data-runoff`, and an item's status by its `data-tone` / `data-ring`
 * (`plan/status.ts`, #1541) — one attribute axis instead of a recipe
 * variant, so a row renders marks of MIXED states from one resolved recipe
 * call.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { shellBase, shellSlots } from "./plan/shell.js";
import { rowsBase, rowsSlots } from "./plan/rows.js";
import { elementsBase, elementsSlots } from "./plan/elements.js";
import { cellsBase, cellsSlots } from "./plan/cells.js";
import { columnsBase, columnsSlots } from "./plan/columns.js";
import { narrowBase, narrowSlots } from "./plan/narrow.js";
import { nowBase, nowSlots } from "./time/now.js";

export const planSlotRecipe = defineSlotRecipe({
    className: "elara-plan",
    slots: [...shellSlots, ...nowSlots, ...rowsSlots, ...columnsSlots, ...elementsSlots, ...cellsSlots, ...narrowSlots],
    base: { ...shellBase, ...nowBase, ...rowsBase, ...columnsBase, ...elementsBase, ...cellsBase, ...narrowBase },
});
