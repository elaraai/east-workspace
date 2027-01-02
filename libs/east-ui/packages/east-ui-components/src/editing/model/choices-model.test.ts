/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Choosing between mine and theirs, on each kind of card: a number, two numbers that are one value, and a row whole. Two
 * people changed it; one of them hears of it, and every ordering of what they do then is run — a choice at one or at all,
 * the part changed by hand, typed back, taken out or put back, Undo, and every choice the other way — each brought to
 * rest. The world follows what each choice left, and holds to it what can be switched and what a switch puts there
 * (`ModelClient.settle`).
 */
import { describe, expect, it } from "vitest";
import { everyOrdering } from "./explore.test-utils.js";
import { independent, worldAfter, type ModelOp, type WorldOptions } from "./world.test-utils.js";

const DEEPER = Number(process.env["EDITING_MODEL_DEPTH"] ?? 0);
/** A backstop against a walk that never ends, never a budget. */
const WITHIN = DEEPER > 0 ? 10_800_000 : 600_000;

const HEARD: readonly ModelOp[] = ["c0.see", "c0.read"];
/** A row's two numbers: both changed by both, or one of them by one of the two alone. */
const NUMBERS: readonly (readonly ModelOp[])[] = [
    ["c0.edit(k1,a)", "c0.edit(k1,b)", "remote.edit(k1,a)", "remote.edit(k1,b)", ...HEARD],
    ["c0.edit(k1,a)", "remote.edit(k1,a)", "remote.edit(k1,b)", ...HEARD],
    ["c0.edit(k1,a)", "c0.edit(k1,b)", "remote.edit(k1,a)", ...HEARD],
];
/** And, where the two are one value, each of them by one of the two alone. */
const ONE_EACH: readonly (readonly ModelOp[])[] = [["c0.edit(k1,a)", "remote.edit(k1,b)", ...HEARD], ["c0.edit(k1,b)", "remote.edit(k1,a)", ...HEARD]];
/** A row taken out by one and changed by the other, in one number or in both, and one that both put in. */
const ROWS: readonly (readonly ModelOp[])[] = [
    ["c0.edit(k1,a)", "remote.remove(k1)", ...HEARD], ["c0.remove(k1)", "remote.edit(k1,a)", ...HEARD], ["c0.add(k3)", "remote.add(k3)", ...HEARD],
    ["c0.edit(k1,a)", "c0.edit(k1,b)", "remote.edit(k1,a)", "remote.edit(k1,b)", ...HEARD, "c0.revert(k1,a)", "c0.remove(k1)"],
];

const BY_NUMBER = /^c0\.(edit\(k1,[ab]\)|revert|undo|settle|settle1)/, BY_ROW = /^c0\.((edit|remove|add|restore|revert)\(k[13]|undo|settle)/;
/** What their person has done as each walk begins, what it walks, how deep, and the world it is walked in. */
const WALKS: readonly (readonly [string, readonly (readonly ModelOp[])[], RegExp, number, Partial<WorldOptions>])[] = [
    ["two numbers, each its own value", NUMBERS, BY_NUMBER, 5, {}],
    ["two numbers that are one value", [...NUMBERS, ...ONE_EACH], BY_NUMBER, 5, { together: true }],
    ["a row that one took out or both put in", ROWS, BY_ROW, 4, {}],
    ["such a row, its numbers one value", ROWS, BY_ROW, 4, { together: true }],
];

describe("choosing between mine and theirs", () => {
    for (const shape of ["fields", "whole"] as const) for (const [name, beginnings, allowed, depth, world] of WALKS) {
        it(`is one side's whole, and switched while nothing changed it by hand, after every ordering of ${name} (${shape})`, async () => {
            let turned = 0, worlds = 0;
            for (const begun of beginnings) worlds += await everyOrdering(async (ops) => {
                const now = await worldAfter({ shape, remotes: 2, flips: true, ...world }, begun);
                const { session } = now.clients[0]!;
                for (const [n, op] of ops.entries()) {
                    // With none left to choose, each choice offered is one the other way.
                    if (n === ops.length - 1 && session.unsettled === 0 && op.startsWith("c0.settle(")) turned++;
                    await now.run(op);
                }
                return now;
            }, depth + DEEPER, (op) => allowed.test(op), independent, () => undefined);
            console.info(`[editing model] ${shape} choices, ${name}: ${worlds} orderings; a choice switched last in ${turned}`);
            expect(turned).toBeGreaterThan(DEEPER < 0 ? 0 : 50);
        }, WITHIN);
    }
});
