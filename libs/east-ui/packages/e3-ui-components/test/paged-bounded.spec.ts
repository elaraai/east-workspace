/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How a batch too large for one request is asked (#1838), held apart from e3:
 * the parts' scheduler and the bound a source learns read nothing, and a part
 * here is asked of a `send` that answers on the next turn, or says the host's
 * limit cut it off. What a batch of key searches asks of e3 is held on e3
 * itself, in `paged-runtime.spec.ts`.
 *
 * - A bound learned from one timeout is what the launch's parts still to ask
 *   are split to at once: only the parts in flight as it came back time out,
 *   never each part still queued for itself.
 * - A launch takes so many timeouts and no more, however many parts it splits
 *   into, and says how many in the words it fails with.
 * - The bound a source learns drops to half a part that timed out, never below
 *   the floor, and never rises: a part sent before it dropped can time out
 *   after, and half that part is more than the bound learned since.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
    BATCH_BOUND,
    BATCH_BOUND_FLOOR,
    BATCH_IN_FLIGHT,
    BATCH_TIMEOUTS,
    BoundedAskError,
    LearnedBounds,
    askBounded,
} from "../src/platform/paged/bounded.js";

/** What a `send` throws for a part the host's time limit cut off. */
class CutOff extends Error {}

/**
 * Asks `count` items, each its own position, of a source that answers a part
 * of at most `answers` items and cuts off any larger, every part answering on
 * the next turn: what was sent, in order, what timed out and what landed.
 */
async function askOf(count: number, answers: number) {
    const items = Array.from({ length: count }, (_, i) => i);
    const bounds = new LearnedBounds();
    /** What happened, in order: each request sent and each timeout heard, by its part's size. */
    const events: string[] = [];
    const sent: number[] = [];
    const timedOut: number[] = [];
    const landed: number[] = [];
    let inFlight = 0;
    let most = 0;
    let failure: unknown;
    await askBounded({
        items,
        bound: bounds.of("source"),
        signal: new AbortController().signal,
        send: async (part) => {
            events.push(`send ${part.length}`);
            sent.push(part.length);
            inFlight += 1;
            most = Math.max(most, inFlight);
            await new Promise((resolve) => setTimeout(resolve, 0));
            inFlight -= 1;
            if (part.length > answers) {
                events.push(`timed out ${part.length}`);
                timedOut.push(part.length);
                throw new CutOff();
            }
            landed.push(...part);
        },
        timedOut: (err) => err instanceof CutOff,
        onTimeout: (size) => bounds.timedOut("source", size),
        wait: () => Promise.resolve(),
    }).catch((err: unknown) => { failure = err; });
    return { items, events, sent, timedOut, landed, most, failure, bound: bounds.of("source") };
}

describe("a batch asked in parts (#1838)", () => {
    test("a bound learned from one timeout splits the parts still to ask at once: 6,000 items at 512 a part, of a source that answers 256, time out only in the two parts in flight as the first came back", async () => {
        const asked = await askOf(6_000, 256);
        assert.equal(asked.failure, undefined);
        // Twelve parts of 500; the first two in flight, and both cut off. The first to come back teaches the source a
        // bound of 250, and the ten parts still queued are split to it before another is sent: none of them times out.
        assert.deepEqual(asked.sent.slice(0, BATCH_IN_FLIGHT), [500, 500]);
        assert.deepEqual(asked.timedOut, [500, 500], "the parts in flight as the first timeout came back, and no more");
        assert.ok(asked.sent.slice(BATCH_IN_FLIGHT).every((size) => size <= 256), "every later request asks at most 256");
        assert.equal(asked.sent.length, BATCH_IN_FLIGHT + 6_000 / 250);
        assert.ok(asked.most <= BATCH_IN_FLIGHT);
        // Every item answered once, in the order asked.
        assert.deepEqual(asked.landed, asked.items);
        assert.equal(asked.bound, 250);
    });

    test("a launch takes so many timeouts and no more — the parts it splits into spending none — then sends nothing, failing in words that say how many", async () => {
        // A source cut off at every request: an outage.
        const asked = await askOf(1_000, 0);
        assert.ok(asked.failure instanceof BoundedAskError);
        assert.equal(asked.failure.reason, "budget");
        assert.equal(asked.failure.timeouts, BATCH_TIMEOUTS);
        assert.match(asked.failure.message, new RegExp(`^timed out ${BATCH_TIMEOUTS} times`));
        // Nothing sent once the last timeout the launch takes came back: at most the one other request in flight then
        // is heard after it.
        const heard = asked.events.flatMap((event, at) => (event.startsWith("timed out") ? [at] : []));
        const last = heard[BATCH_TIMEOUTS - 1];
        assert.notEqual(last, undefined);
        assert.deepEqual(asked.events.slice(last! + 1).filter((event) => event.startsWith("send")), []);
        assert.ok(asked.timedOut.length <= BATCH_TIMEOUTS + BATCH_IN_FLIGHT - 1);
        assert.deepEqual(asked.landed, []);
    });
});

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
