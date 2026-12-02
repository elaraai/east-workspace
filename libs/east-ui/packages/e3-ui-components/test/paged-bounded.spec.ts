/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The bound a source learns from the parts of its batches that time out
 * (#1838), held apart from e3: it reads nothing. A part sent before the bound
 * dropped can time out after it has, and half that part is more than the bound
 * learned since; the bound never rises to it, or the next launch would ask a
 * part that times out again. What a batch asks of e3 under it is held on e3
 * itself, in `paged-runtime.spec.ts`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BATCH_BOUND, BATCH_BOUND_FLOOR, LearnedBounds } from "../src/platform/paged/bounded.js";

describe("a source's learned bound (#1838)", () => {
    test("drops to half a part that timed out, no lower than the floor, never rises — a larger part, sent before, timing out after — and is each source's own", () => {
        const bounds = new LearnedBounds();
        assert.equal(bounds.of("a"), BATCH_BOUND);
        // Two parts of 342 in flight; the first's half, 171, times out first: the bound drops to 85.
        bounds.timedOut("a", 171);
        assert.equal(bounds.of("a"), 85);
        // The other part of 342 times out after: half of it is 171, more than the bound learned — which stands.
        bounds.timedOut("a", 342);
        assert.equal(bounds.of("a"), 85);
        // Down to the floor, and no lower.
        bounds.timedOut("a", 100);
        assert.equal(bounds.of("a"), BATCH_BOUND_FLOOR);
        bounds.timedOut("a", 2);
        assert.equal(bounds.of("a"), BATCH_BOUND_FLOOR);
        // Another source has learned nothing.
        assert.equal(bounds.of("b"), BATCH_BOUND);
    });
});
