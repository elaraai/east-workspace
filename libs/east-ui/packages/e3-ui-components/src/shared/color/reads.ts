/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the colouring that is on asks the builder's slice: its first values, or
 * its ends, over the whole record whatever the filters hold.
 *
 * - The one that is on asks, and no other. With none on, nothing is asked; and
 *   a part that names its values, or both its ends, asks nothing.
 * - Until its answer lands there is none. What the items are drawn by
 *   meanwhile is the one before it (`answersOf`, `use-color-by.tsx`).
 * - The last answer stands until the next one lands, after a Save and through
 *   a failed read, so a colour never blinks: kept for each colouring, while
 *   the kinds that list it are the same.
 * - An answer that says what the last one did is the last one, so another
 *   person's change that moves no value and no end draws nothing again.
 * - It is read outside React: an index is walked in a dozen small reads and
 *   more, and each that lands no answer draws nothing.
 * - A read that fails is the slice's to ask again (`retry`), as a filter's is.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrayType, equalFor } from "@elaraai/east";
import { RecordSliceEndsType, RecordSliceValueType } from "@elaraai/east-ui/internal";
import { createTrackedRead } from "@elaraai/east-ui-components/internal";
import { FIRST_VALUES } from "./category.js";
import type { CategoryPart, JoinedColoring, ColoringPart, RangePart } from "./join.js";
import type { ColorAnswers, SliceHandle, SliceOf } from "./scale.js";

/** How the read of the colouring that is on stands. */
interface ReadState {
    /** The answers it is drawn by: the last that landed; `undefined` before the first, and with no colouring on. */
    readonly answers: ColorAnswers | undefined;
    /** Whether the read failed. */
    readonly failed: boolean;
}

/** What the colouring that is on was answered. */
export interface ColorRead extends ReadState {
    /** Asks again what failed: the same function throughout. */
    readonly retry: () => void;
    /** What another colouring was last answered, as it was on; `undefined` for one that never was. */
    readonly answersOf: (coloring: JoinedColoring) => ColorAnswers | undefined;
}

/** The source of the slice a part asks. */
function sourceOf(part: ColoringPart, sliceOf: SliceOf): SliceHandle {
    const slice = sliceOf(part.kind);
    if (slice === undefined) throw new Error(`the slice has no source for '${part.kind}', whose colouring by '${part.field}' asks it`);
    return slice;
}

/**
 * What a colouring's parts are answered as they stand: each asked at once, so
 * their reads go together.
 *
 * @param coloring - The colouring
 * @param sliceOf - Each kind's source of the slice
 * @returns The answers; `undefined` while one is on its way
 * @throws What a read failed by
 */
export function askSlice({ by }: JoinedColoring, sliceOf: SliceOf): ColorAnswers | undefined {
    let pending = false;
    if (by.type === "category") {
        const found = by.parts.map((part: CategoryPart) => {
            if (!part.asks) return undefined;
            const values = sourceOf(part, sliceOf).firstValues(part.field!, BigInt(FIRST_VALUES));
            if (values.type === "none") { pending = true; return undefined; }
            return values.value;
        });
        return pending ? undefined : { type: "category", found };
    }
    const found = by.parts.map((part: RangePart) => {
        if (!part.asks) return undefined;
        const ends = sourceOf(part, sliceOf).ends(part.field!);
        if (ends.type === "none") { pending = true; return undefined; }
        return ends.value.type === "some" ? ends.value.value : undefined;
    });
    return pending ? undefined : { type: "range", found };
}

const sameValues = equalFor(ArrayType(RecordSliceValueType)), sameEnds = equalFor(RecordSliceEndsType);

/** Whether two answers' parts say the same, each by its own equality. */
const sameParts = <T>(a: readonly (T | undefined)[], b: readonly (T | undefined)[], same: (a: T, b: T) => boolean): boolean =>
    a.length === b.length && a.every((one, i) => { const other = b[i]; return one === undefined || other === undefined ? Object.is(one, other) : same(one, other); });

/** Whether two answers say the same. */
function sameAnswers(a: ColorAnswers, b: ColorAnswers): boolean {
    if (a.type === "category") return b.type === "category" && sameParts(a.found, b.found, (one, other) => sameValues([...one], [...other]));
    return b.type === "range" && sameParts(a.found, b.found, sameEnds);
}

/** What a colouring's answers are for: its name, its kind, and the builder's kinds that list it, in order. */
const answersFor = ({ key, by }: JoinedColoring): string => [key, by.type, ...by.parts.map(({ kind }) => kind)].join("\u0000");

/** A read of the slice, as React hears it. */
interface Reader {
    readonly get: () => ReadState;
    readonly subscribe: (listener: () => void) => () => void;
}

const NOTHING: ReadState = { answers: undefined, failed: false };
/** With no colouring on, nothing is asked. */
const NO_READER: Reader = { get: () => NOTHING, subscribe: () => () => undefined };

/**
 * The read of one colouring over one slice: asked as it is first drawn, so
 * what is in hand colours the first paint, and again as anything it read
 * moves; heard only as what it is drawn by does.
 *
 * @param coloring - The colouring
 * @param sliceOf - Each kind's source of the slice
 * @param kept - How each colouring's read last stood, by what its answers are for: this one's is kept there too
 * @returns The read
 */
function readerOf(coloring: JoinedColoring, sliceOf: SliceOf, kept: Map<string, ReadState>): Reader {
    const name = answersFor(coloring);
    const ask = () => askSlice(coloring, sliceOf);
    const listeners = new Set<() => void>();
    /** Keeps how the read stands, and tells of it where that moved. */
    const settle = (landed: ColorAnswers | undefined, failed: boolean) => {
        const was = kept.get(name) ?? NOTHING;
        const answers = landed === undefined || (was.answers !== undefined && sameAnswers(was.answers, landed)) ? was.answers : landed;
        if (kept.has(name) && Object.is(answers, was.answers) && failed === was.failed) return;
        kept.set(name, { answers, failed });
        for (const listener of [...listeners]) listener();
    };
    let queued = false;
    const tracked = createTrackedRead(() => {
        // Not at once: what moved may have been written by an evaluation still under way, which a read must not run within.
        if (queued) return;
        queued = true;
        queueMicrotask(() => { queued = false; if (listeners.size > 0) read(); });
    });
    const read = () => {
        const result = tracked.run(ask);
        settle(result.ok ? result.value : undefined, !result.ok);
    };
    return {
        get() {
            if (!kept.has(name)) {
                // The first time it is drawn: asked without being heard, which a render may not subscribe to.
                try { settle(ask(), false); } catch { settle(undefined, true); }
            }
            return kept.get(name)!;
        },
        subscribe(listener) {
            listeners.add(listener);
            read();
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0) tracked.release();
            };
        },
    };
}

/**
 * Asks the slice for the colouring that is on (see the module docs).
 *
 * @param coloring - The colouring that is on; `undefined` for none
 * @param sliceOf - Each kind's source of the slice, the same function while the slice is the same
 * @returns Its answers, and whether the read failed
 */
export function useColorRead(coloring: JoinedColoring | undefined, sliceOf: SliceOf): ColorRead {
    const [kept] = useState(() => new Map<string, ReadState>());
    const reader = useMemo(() => (coloring === undefined ? NO_READER : readerOf(coloring, sliceOf, kept)), [coloring, sliceOf, kept]);
    const { answers, failed } = useSyncExternalStore(reader.subscribe, reader.get, reader.get);
    const asked = useRef({ coloring, sliceOf });
    useEffect(() => { asked.current = { coloring, sliceOf }; }, [coloring, sliceOf]);
    const retry = useCallback(() => {
        const { coloring: on, sliceOf: source } = asked.current;
        for (const part of on?.by.parts ?? []) if (part.asks) source(part.kind)?.retry();
    }, []);
    const answersOf = useCallback((one: JoinedColoring) => kept.get(answersFor(one))?.answers, [kept]);
    return { answers, failed, retry, answersOf };
}
