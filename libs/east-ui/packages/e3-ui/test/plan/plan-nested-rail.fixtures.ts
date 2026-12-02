/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a planner keeps pinned beside the rail of nested rows
 * (`plan-nested-rail.examples.tsx`, #1830): the fixture the renderer's tests
 * of a series' `match` over a value the page's block read write under a Plan
 * (east-workspace#1865), on no page of the showcase.
 *
 * @packageDocumentation
 */

import { SetType, StringType, StructType, variant } from "@elaraai/east";
import * as e3 from "@elaraai/e3";

/** What a planner keeps pinned: presses, by key, and a note beside them. */
export const RailPinned = StructType({ presses: SetType(StringType), note: StringType });

/**
 * What a planner keeps pinned: a value a page binds whole beside the rail,
 * whose presses a series' `match` may read as the rail's choices are read —
 * written under a Plan to see a `match` that moved drawn, and a note that
 * moves nothing the series read.
 */
export const planRailPinned = e3.input("plan_rail_pinned", RailPinned, variant("value", { presses: new Set(["P-1.1.1"]), note: "" }));
