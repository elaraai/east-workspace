/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a drag on the board leaves behind it as it moves, and what a drop says:
 * where it rests, held outside React's state (A29, A35), a request's card's
 * key in the Library, and a refused drop's words (A40, A88). The grips, the
 * targets and the verdicts are `panels-drag.ts`'s.
 *
 * @packageDocumentation
 */

/** What a card of a Library's requests carries (#1330): a request to book, or a committed booking the drafts removed. */
export type LibraryGrip = { kind: "request"; request: string } | { kind: "removed"; booking: string };

/** Where a drag rests, as the board's drop targets report it: the target, and whether it takes the drop there. */
export interface DragRest<T> { target: T; allowed: boolean }

/**
 * Where a drag rests, held outside React's state (A35): the drop targets set
 * it as the drag rests on them and clear it as it leaves them, and the parts
 * that mark or draw it — a row's bookings and its run's label (A29), the links
 * (A65) — subscribe; nothing else renders as the pointer moves.
 */
export class DragRestStore<T> {
    private value: DragRest<T> | undefined = undefined;
    private readonly listeners = new Set<() => void>();

    /** @param keyOf - A target's identity: two targets of one key are the same place */
    constructor(private readonly keyOf: (target: T) => string) {}

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    readonly get = (): DragRest<T> | undefined => this.value;

    /** The drag rests on a target, which takes the drop there or refuses it. */
    rest(target: T, allowed: boolean): void {
        const was = this.value;
        if (was !== undefined && was.allowed === allowed && this.keyOf(was.target) === this.keyOf(target)) return;
        this.set({ target, allowed });
    }

    /** The drag left a target: it rests on nothing, unless another has taken it already. */
    leave(target: T): void {
        if (this.value !== undefined && this.keyOf(this.value.target) === this.keyOf(target)) this.set(undefined);
    }

    /** The drag ended. */
    clear(): void {
        if (this.value !== undefined) this.set(undefined);
    }

    private set(next: DragRest<T> | undefined): void {
        this.value = next;
        for (const listener of this.listeners) listener();
    }
}

/** A Requests card's key: a request's, or a removed booking's. */
export function requestCardKey(grip: LibraryGrip): string {
    return grip.kind === "request" ? `request:${grip.request}` : `removed:${grip.booking}`;
}

/** A refusal, as the inspector's note says it (A40, A88): `Not allocated · LD-2232 can't go into K-103: gap too short · next job Tue 18.` */
export interface Refusal { word: string; text: string }

/** A drop's verdict, where the drag rests. */
export interface Verdict {
    /** Whether the drop is taken: a pending answer is (the drop waits for it). */
    allowed: boolean;
    /** The ghost's caption (A33), and whether it warns. */
    caption: string;
    warn: boolean;
    /** Why it is refused. */
    refusal: Refusal | undefined;
    /** The fit's words for it, when the fit gave a verdict: its reason for a fit (`0 d spare to Wed 19 · …`), or for a refusal. */
    reason?: string | undefined;
    /** The fit's answer is still on its way. */
    pending: boolean;
    /**
     * Why no answer is coming, in the fit's words: the board's fit failed (F3), or the record refused the day the drop's
     * question is asked of (rule 10). The drop is refused, `fits unavailable`.
     */
    unavailable?: string | undefined;
    /** Set for a drop the fit's answer names no verdict for (rule 6): refused, and left out of a list that offers it. */
    unnamed?: true | undefined;
    /** The drop's command. */
    run: (() => boolean) | undefined;
}
