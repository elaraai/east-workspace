/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * Whether the host the Plan renders in bounds it (#1193). A Plan fills its
 * parent, as every builder's frame does: given a height by its host, the
 * frame takes it, and the canvas fills main and scrolls its own rows. In a
 * host that gives it none — a page that grows with what it holds — the frame
 * grows with its canvas, which keeps growing with its rows and mounts what
 * the page shows of them (#812).
 *
 * Until the host has said which it is, the canvas holds off laying out every
 * row it holds (#1805): the rows' box keeps all of their height so the host
 * measures the whole canvas, while at most `mountHeight` of rows mount — none
 * before the first layout read, and main's height while the canvas is still
 * shorter than main (a cold load, or a `min-height` host). Once the rows push
 * the canvas taller than main, it becomes bounded before paint; once main grows
 * to meet the canvas, it is unbounded and mounts them all while continuing to
 * watch for a later shrink.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useState, type RefObject } from "react";

/** What the canvas knows of its host's bound (#1805). */
type HostBoundState =
    /** Not yet taller than main, and main has not grown to meet it: cap rows to `limit` px. */
    | { readonly kind: "undecided"; readonly limit: number }
    /** Taller than main: fill main and scroll its own rows. Sticky. */
    | { readonly kind: "bounded" }
    /** Main grew to meet the canvas (or laid out at 0): mount every row, still watching for a later shrink. */
    | { readonly kind: "unbounded" };

/** What {@link useHostBound} reports to the canvas (#1805). */
export interface HostBound {
    /** `true` once the host is seen to bound the canvas. */
    readonly bounded: boolean;
    /**
     * While undecided, how tall an unbounded frame below scale mounts its rows
     * (`VirtualRows`'s `mountHeight`): `0` before the first layout read, then
     * `main.clientHeight` while the canvas is still shorter than main.
     * `undefined` once bounded, declared, or seen to be unbounded.
     */
    readonly mountHeight: number | undefined;
    /** Re-measure the body against main now (called before paint when the rows' total height changes). */
    readonly check: () => void;
}

/**
 * Whether the host bounds the canvas: read from the canvas as laid out,
 * before it paints, and again whenever it or the main it sits in changes
 * size — or the caller invokes {@link HostBound.check} after rows land. A
 * canvas growing with its rows that is taller than its main is cut off by a
 * host that bounds the frame. Once bounded, it stays bounded: a canvas that
 * fills main is never taller than it, so nothing could say otherwise. A
 * declared bound (`style.height` / `maxHeight`) is the Plan's own, and asks
 * nothing of the host.
 *
 * @param bodyRef - The canvas's body, the child of the frame's main
 * @param declared - Whether the Plan declares a bound
 * @param ready - Whether the body is mounted
 * @returns Whether the host bounds the canvas, the mount-height cap while undecided, and a re-check callback
 */
export function useHostBound(bodyRef: RefObject<HTMLElement | null>, declared: boolean, ready: boolean): HostBound {
    const [state, setState] = useState<HostBoundState>({ kind: "undecided", limit: 0 });
    const bounded = state.kind === "bounded";
    const settled = declared || bounded;

    const check = useCallback(() => {
        const body = bodyRef.current;
        const main = body?.parentElement ?? null;
        if (body === null || main === null) return;
        const bodyH = body.offsetHeight;
        const mainH = main.clientHeight;
        // Whole pixels both: a 1px difference is a rounding, not a host's bound or slack.
        if (bodyH > mainH + 1) {
            setState((was) => (was.kind === "bounded" ? was : { kind: "bounded" }));
        } else if (bodyH < mainH - 1) {
            setState((was) => (was.kind === "bounded" || (was.kind === "undecided" && was.limit === mainH)
                ? was : { kind: "undecided", limit: mainH }));
        } else {
            setState((was) => (was.kind === "bounded" || was.kind === "unbounded" ? was : { kind: "unbounded" }));
        }
    }, [bodyRef]);

    useLayoutEffect(() => {
        if (settled || !ready) return undefined;
        const body = bodyRef.current;
        const main = body?.parentElement ?? null;
        if (body === null || main === null) return undefined;
        check();
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(check);
        ro.observe(body);
        ro.observe(main);
        return () => ro.disconnect();
    }, [bodyRef, settled, ready, check]);

    const mountHeight = !declared && state.kind === "undecided" ? state.limit : undefined;
    return useMemo(() => ({ bounded, mountHeight, check }), [bounded, mountHeight, check]);
}
