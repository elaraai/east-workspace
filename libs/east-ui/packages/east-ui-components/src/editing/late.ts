/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a surface says of something that it waits for, once it has waited long: a Save without an answer, in its banner and
 * in the popover that it was made from, and a read back that does not move, in the history bar.
 *
 * @packageDocumentation
 */
import { useEffect, useState } from "react";

/** How long something is waited for before a surface says so: a session's Save, a popover's, a button's. */
export const LATE_MS = 10_000;

/**
 * Whether something has been waited for for ten seconds.
 *
 * @param waiting - Whether it is waited for now
 * @param moved - What changes as it moves on, and starts the ten seconds again; left out, it does not
 * @returns Whether it is late
 */
export function useLate(waiting: boolean, moved = 0): boolean {
    const [lateAt, setLateAt] = useState<number | undefined>(undefined);
    useEffect(() => {
        if (!waiting) return;
        const timer = setTimeout(() => setLateAt(moved), LATE_MS);
        return () => { clearTimeout(timer); setLateAt(undefined); };
    }, [waiting, moved]);
    return waiting && lateAt === moved;
}
