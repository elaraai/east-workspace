/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How a batch read too large for one request is asked (#1838): in near-equal
 * parts no larger than a bound, in the order asked, at most
 * {@link BATCH_IN_FLIGHT} of them in flight. A part the host's time limit cut
 * off is halved at once, its halves asked next, down to one item; and no part
 * is sent larger than the bound its source holds as it is sent, so the parts
 * still to ask never time out each for itself, whichever launch of the source
 * the timeout that taught the bound was. One item that is cut off alone is
 * asked again after a gap, then a longer one, and the third time fails the
 * batch. A launch takes
 * {@link BATCH_TIMEOUTS} timeouts and no more. What each part answers its
 * sender keeps as it lands, so a launch after a failure asks only what is
 * still missing.
 *
 * Nothing here knows what a batch reads: a batch of key searches is asked
 * through it, and another kind of batch could be.
 *
 * @packageDocumentation
 */

/**
 * The most items one request of a batch asks, before a source has learned a
 * smaller bound ({@link LearnedBounds}).
 *
 * @remarks
 * A hosted store read about 40 segments a second into a cold process in a
 * measurement of ours; at worst a query needs a segment of its own; and a
 * hosted process that is cut off keeps nothing. So a first request has to
 * finish cold, well inside a 30 s limit: 512 is about 13 s. A batch of no
 * more is one request, as it always was.
 */
export const BATCH_BOUND = 512;

/**
 * The least a source's learned bound drops to ({@link LearnedBounds}). An
 * outage answering every request with a timeout would otherwise leave the
 * source asking one item a request for the rest of the session. Within one
 * launch a part is still halved below it, down to one item.
 */
export const BATCH_BOUND_FLOOR = 64;

/** The most requests of one batch in flight at once. */
export const BATCH_IN_FLIGHT = 2;

/**
 * The timeouts a launch takes: at the last of them it sends nothing more and
 * fails, keeping what it holds, once its other request in flight has settled.
 * Splitting the parts still to ask spends none of them; a part halved, and an
 * item asked again alone, each spend the timeout that sent them.
 *
 * @remarks
 * Each timeout costs a whole time limit of the host's, and how they fall
 * decides how long a launch waits before it fails. Where every request times
 * out, the {@link BATCH_IN_FLIGHT} in flight time out together: about four
 * limits, some two minutes under a 30 s limit. Where one stretch of the items
 * is slow and the rest answer, the part holding it is halved on one slot while
 * the other answers the rest: a chain of eight limits in a row, four minutes
 * under 30 s, which from a part of {@link BATCH_BOUND} ends on the budget at a
 * part of 4 — 512, 256, 128, 64, 32, 16, 8 and 4 each timing out once. Either
 * waits at most one limit more, for the other request still in flight as the
 * last came back. None of this grows with the items asked.
 *
 * So an item cut off alone fails its batch itself ({@link LONE_GAPS_MS}) only
 * in a chain from a small part. From 128 items or more the budget always ends
 * the launch, the item having waited its first gap at most — which it does
 * from some places in a part of an odd size up to 253, whose larger half the
 * bound it taught splits again at no timeout; from 64 or fewer the item waits
 * its first gap at least, and from 32 or fewer both, its third timeout failing
 * the batch — between those, where in the part it sits decides, a part's
 * first half holding one item more than its second. The next launch asks only
 * what is still missing, in parts no larger than the bound the source then
 * holds — 64 after a chain from a part of 128 or more, and a smaller launch's
 * rest is smaller still — so the part holding the item starts at 64 or fewer,
 * and the item waits its first gap at least.
 */
export const BATCH_TIMEOUTS = 8;

/**
 * The gaps before one item that timed out, asked alone, is asked again, in
 * milliseconds: 2 s, then 4 s. Timed out once more, it fails the batch. Each
 * timeout counts towards the launch's {@link BATCH_TIMEOUTS}, which may end
 * it first.
 */
export const LONE_GAPS_MS: readonly number[] = [2_000, 4_000];

/** A part of a batch: the items from `from` up to, not including, `to`. */
interface Part {
    readonly from: number;
    readonly to: number;
}

/**
 * Split `count` items into the fewest near-equal parts of at most `bound`:
 * `ceil(count / bound)` of them, in order, the first `count mod parts` one item
 * larger than the rest.
 *
 * @param count - How many items
 * @param bound - The most a part holds
 * @returns The parts, in order
 */
export function nearEqualParts(count: number, bound: number): Part[] {
    const parts = Math.ceil(count / Math.max(1, bound));
    const made: Part[] = [];
    let from = 0;
    for (let p = 0; p < parts; p++) {
        const size = Math.floor(count / parts) + (p < count % parts ? 1 : 0);
        made.push({ from, to: from + size });
        from += size;
    }
    return made;
}

/** Why a bounded ask failed of itself: its item that kept timing out alone, or its spent budget. */
export class BoundedAskError extends Error {
    /**
     * @param reason - `lone`: one item, asked alone, timed out once more than
     *   {@link LONE_GAPS_MS} asks it again; `budget`: the launch took every
     *   timeout it takes ({@link BATCH_TIMEOUTS})
     * @param timeouts - The timeouts the launch took
     * @param item - For `lone`, the item's position among those asked
     * @param cause - The last timeout
     */
    constructor(
        readonly reason: "lone" | "budget",
        readonly timeouts: number,
        readonly item: number | undefined,
        cause: unknown,
    ) {
        super(reason === "lone"
            ? `item ${item ?? 0} timed out ${LONE_GAPS_MS.length + 1} times, asked alone`
            : `timed out ${timeouts} times, the most a launch takes`, { cause });
        this.name = "BoundedAskError";
    }
}

/** What {@link askBounded} asks, and how. */
export interface BoundedAsk<T> {
    /** The items the batch asks, in the caller's order. */
    readonly items: readonly T[];
    /**
     * The most items a part holds: the bound the source holds now, which
     * another launch of it may have lowered since this one began. Read as the
     * launch begins and before each part is sent.
     */
    bound(): number;
    /** The batch's one signal: aborted, it starts no request more. */
    readonly signal: AbortSignal;
    /**
     * Ask one part, and keep what it answers as it lands.
     *
     * @param part - Its items, in order
     * @param signal - The batch's signal
     */
    send(part: readonly T[], signal: AbortSignal): Promise<void>;
    /**
     * Whether what a part threw says the host's time limit cut it off: the
     * part was too large, and is halved, never asked the same again.
     */
    timedOut(err: unknown): boolean;
    /**
     * Hears each part that timed out, by its size: what the source learns its
     * bound from ({@link LearnedBounds.timedOut}), which {@link BoundedAsk.bound} reads.
     */
    onTimeout(size: number): void;
    /**
     * Waits `ms` before one item is asked again alone, or rejects once the
     * signal aborts.
     */
    wait(ms: number, signal: AbortSignal): Promise<void>;
}

/**
 * Ask a batch's items in parts (#1838): near-equal parts of at most the bound,
 * in order, at most {@link BATCH_IN_FLIGHT} in flight. Before each part is
 * sent, every part still to ask that is larger than the bound the source holds
 * then is split to it, in its place: a bound this launch's timeout taught, or
 * another launch's. The parts in flight finish, or are halved as they time
 * out. A part that times out is halved, its halves going ahead of every part
 * still to ask after it, so parts are asked in the caller's order still; one
 * item that times out alone keeps its slot through a gap
 * ({@link LONE_GAPS_MS}) and is asked again. At its {@link BATCH_TIMEOUTS}th
 * timeout the launch starts nothing more. A failure that is no timeout starts
 * nothing more. Once the signal aborts, nothing more is started either.
 *
 * @param ask - The items, the bound, and how each part is asked
 * @returns Settles once every part has answered and been kept
 * @throws The first failure that is no timeout, once the parts in flight have
 *   settled — what they answered kept; a {@link BoundedAskError} for an item
 *   that timed out alone once too often, or for a launch that took every
 *   timeout it takes; the abort's reason once the signal aborts
 */
export function askBounded<T>(ask: BoundedAsk<T>): Promise<void> {
    const { items, signal } = ask;
    const queue = nearEqualParts(items.length, ask.bound());
    /** How often each item asked alone has timed out, by its position. */
    const lone = new Map<number, number>();
    let timeouts = 0;
    let active = 0;
    let stopped = false;
    let failure: unknown;
    return new Promise<void>((resolve, reject) => {
        const stop = (err: unknown): void => {
            if (stopped) return;
            stopped = true;
            failure = err;
        };
        /**
         * Put parts back to be asked, each in its place in the caller's order: ahead of every part still to ask
         * after it, so a part's halves go to the front, and the batch is never asked out of order.
         */
        const requeue = (...parts: Part[]): void => {
            for (const part of parts) {
                const at = queue.findIndex((queued) => queued.from > part.from);
                queue.splice(at < 0 ? queue.length : at, 0, part);
            }
        };
        /**
         * Split every part still to ask that is larger than `bound` to it, each in its place, so the order holds: a
         * bound one timeout taught — of this launch, or of another of the source — is never learned again by each
         * part still queued, at a time limit apiece.
         */
        const splitTo = (bound: number): void => {
            for (let at = queue.length - 1; at >= 0; at--) {
                const { from, to } = queue[at]!;
                if (to - from <= bound) continue;
                queue.splice(at, 1, ...nearEqualParts(to - from, bound).map((part) => ({ from: from + part.from, to: from + part.to })));
            }
        };
        /**
         * A part timed out: the source hears of it, and the part is halved, or one item asked again after its gap —
         * its place held meanwhile; unless it was the launch's last timeout. What the source learned splits the parts
         * still to ask as the next is sent.
         */
        const timedOut = async (part: Part, err: unknown): Promise<void> => {
            const size = part.to - part.from;
            ask.onTimeout(size);
            // Once the launch has stopped, a part in flight that times out still teaches the source; the launch asks
            // nothing more, and takes it as no timeout of its own.
            if (stopped) return;
            timeouts += 1;
            const times = lone.get(part.from) ?? 0;
            const gap = size === 1 ? LONE_GAPS_MS[times] : undefined;
            if (size === 1 && gap === undefined) {
                stop(new BoundedAskError("lone", timeouts, part.from, err));
                return;
            }
            if (timeouts >= BATCH_TIMEOUTS) {
                stop(new BoundedAskError("budget", timeouts, undefined, err));
                return;
            }
            if (gap === undefined) {
                const middle = part.from + Math.ceil(size / 2);
                requeue({ from: part.from, to: middle }, { from: middle, to: part.to });
                return;
            }
            lone.set(part.from, times + 1);
            try {
                await ask.wait(gap, signal);
            } catch {
                stop(signal.reason);
                return;
            }
            requeue(part);
        };
        const run = async (part: Part): Promise<void> => {
            try {
                await ask.send(items.slice(part.from, part.to), signal);
            } catch (err) {
                if (signal.aborted) stop(signal.reason);
                else if (ask.timedOut(err)) await timedOut(part, err);
                else stop(err);
            } finally {
                active -= 1;
                pump();
            }
        };
        const pump = (): void => {
            while (!stopped && active < BATCH_IN_FLIGHT && queue.length > 0) {
                if (signal.aborted) {
                    stop(signal.reason);
                    break;
                }
                // No part is sent larger than the bound its source holds now, whichever launch taught it.
                splitTo(ask.bound());
                const part = queue.shift()!;
                active += 1;
                void run(part);
            }
            if (active > 0) return;
            if (stopped) reject(failure);
            else resolve();
        };
        pump();
    });
}

/**
 * Waits `ms`, or rejects with the signal's reason once it aborts.
 *
 * @param ms - How long
 * @param signal - What cuts the wait short
 * @returns Settles once the wait is over
 */
export function waitFor(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
            reject(signal.reason);
            return;
        }
        const onAbort = (): void => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

/**
 * The bound each source has learned (#1838): {@link BATCH_BOUND} until a part
 * of a batch of it times out, then half that part, never below
 * {@link BATCH_BOUND_FLOOR}, for the life of whatever holds it. It is never
 * raised: a bound raised again would pay a whole time limit every second
 * launch. A part too small to say how many items a request holds teaches
 * nothing ({@link LearnedBounds.timedOut}).
 */
export class LearnedBounds {
    /** Each source's bound, by its key, once it has learned one. */
    private readonly bounds = new Map<string, number>();

    /**
     * The bound a launch on a source starts from.
     *
     * @param source - The source's key
     * @returns Its bound
     */
    of(source: string): number {
        return this.bounds.get(source) ?? BATCH_BOUND;
    }

    /** Forget every source's bound: each starts from {@link BATCH_BOUND} again, as at another host. */
    clear(): void {
        this.bounds.clear();
    }

    /**
     * A part of a batch of the source timed out: its bound drops to half the
     * part, never below {@link BATCH_BOUND_FLOOR}, and never rises — unless
     * the part holds fewer items than twice the floor and than half the bound
     * the source holds, whichever is fewer, when it teaches nothing.
     *
     * @remarks
     * One item cut off alone, or a batch of a few dozen, says nothing of how
     * many items a request can hold: a slow stretch of the source, which
     * halving inside its launch deals with. Taught, it would drop a source
     * that asked 512 a request to 64 for as long as the runtime serves its
     * host. Half the bound
     * teaches, whatever its size, so a source learns on down to the floor
     * through the parts its launches send: parts split near-equal to a bound
     * each hold at least half of it, and the halves of one that timed out at
     * least half the bound it taught. Twice the floor alone would stop a
     * source between the floor and twice it: 1,500 items go in parts of 500,
     * which teach 250, whose parts teach 125, and parts of 125 would teach
     * nothing more — each part of 125 that times out then timing out for
     * itself, every launch.
     *
     * @param source - The source's key
     * @param size - The part's size
     * @returns The source's bound now
     */
    timedOut(source: string, size: number): number {
        const bound = this.of(source);
        if (size < Math.min(2 * BATCH_BOUND_FLOOR, Math.floor(bound / 2))) return bound;
        const halved = Math.max(BATCH_BOUND_FLOOR, Math.floor(size / 2));
        if (halved < bound) this.bounds.set(source, halved);
        return this.of(source);
    }
}
