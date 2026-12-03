/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, expect, it } from "vitest";
import { NOT_PERSISTED, persistedOf, sameAnchor, type PlanAnchor } from "./persisted.js";

describe("persistedOf and sameAnchor (#1901)", () => {
    const baseAnchor = (extra?: Partial<PlanAnchor>): PlanAnchor => ({
        key: "r:p1",
        offset: 12,
        index: 5,
        window: 2,
        block: 0,
        entries: 50,
        ...extra,
    });

    it("reads legacy states with per-row collapse toggles alongside standing and no anchor ancestors", () => {
        const legacy = {
            collapse: [["h1", true], ["h2", true], ["l1", false]],
            charts: ["c1"],
            standing: 2,
            anchor: { key: "r:h2", offset: 4, index: 1, window: 0 },
        };
        expect(persistedOf(legacy)).toStrictEqual({
            collapse: [["h1", true], ["h2", true], ["l1", false]],
            charts: ["c1"],
            standing: 2,
            anchor: { key: "r:h2", offset: 4, index: 1, window: 0, block: null },
        });
    });

    it("reads valid anchor ancestors, omits empty ancestors, and rejects malformed ancestors", () => {
        const withAncestors = persistedOf({
            collapse: [], charts: [], standing: true,
            anchor: baseAnchor({ ancestors: ["h1", "l1"] }),
        });
        expect(withAncestors.anchor).toStrictEqual(baseAnchor({ ancestors: ["h1", "l1"] }));

        const emptyAncestors = persistedOf({
            collapse: [], charts: [],
            anchor: baseAnchor({ ancestors: [] }),
        });
        expect(emptyAncestors.anchor).toStrictEqual(baseAnchor());
        expect("ancestors" in emptyAncestors.anchor!).toBe(false);

        const badAncestorsType = persistedOf({
            collapse: [], charts: [],
            anchor: { ...baseAnchor(), ancestors: "h1" },
        });
        expect(badAncestorsType.anchor).toBeNull();

        const badAncestorItem = persistedOf({
            collapse: [], charts: [],
            anchor: { ...baseAnchor(), ancestors: ["h1", 42] },
        });
        expect(badAncestorItem.anchor).toBeNull();
    });

    it("validates standing values defensively and ignores non-object inputs", () => {
        expect(persistedOf(null)).toBe(NOT_PERSISTED);
        expect(persistedOf("bad")).toBe(NOT_PERSISTED);
        for (const valid of [true, false, 1, 2, 10]) {
            expect(persistedOf({ collapse: [], charts: [], anchor: null, standing: valid }).standing).toBe(valid);
        }
        for (const invalid of [0, -1, 1.5, NaN, Infinity, "2", null]) {
            expect(persistedOf({ collapse: [], charts: [], anchor: null, standing: invalid })).not.toHaveProperty("standing");
        }
    });

    it("sameAnchor compares ancestors by order and elements and treats undefined and empty identically", () => {
        expect(sameAnchor(null, baseAnchor())).toBe(false);
        expect(sameAnchor(baseAnchor(), baseAnchor())).toBe(true);
        expect(sameAnchor(baseAnchor(), baseAnchor({ ancestors: [] }))).toBe(true);
        expect(sameAnchor(baseAnchor({ ancestors: ["h1", "l1"] }), baseAnchor({ ancestors: ["h1", "l1"] }))).toBe(true);
        expect(sameAnchor(baseAnchor({ ancestors: ["h1", "l1"] }), baseAnchor({ ancestors: ["l1", "h1"] }))).toBe(false);
        expect(sameAnchor(baseAnchor({ ancestors: ["h1"] }), baseAnchor({ ancestors: ["h1", "l1"] }))).toBe(false);
        expect(sameAnchor(baseAnchor(), baseAnchor({ ancestors: ["h1"] }))).toBe(false);
    });
});
