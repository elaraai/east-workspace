/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Every panel's summary (#2113), worked out once a change of the board: the
 * app's functions run as its checks do, over the drafted board, and again
 * where something they read moves. One that fails leaves its own panel's bars
 * empty, and the rest as they are. They fold and open together, by any one's
 * title: one choice for the board, the viewer's, kept.
 *
 * What a run of the app's optimiser changed is told by the bars themselves:
 * they are held as it lands, and each is compared with what it was, so
 * Undo leaves none marked and Redo marks them again.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StringType, equalFor } from "@elaraai/east";
import { useDataStable, usePersistedState, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { keptRead } from "@elaraai/east-ui-components/internal";
import type { AllocationWords } from "./messages.js";
import type { AllocationPayload } from "./model.js";
import { quantityText, type HolderBoard, type KindBoard } from "./panels-board.js";
import { SUMMARY_FOLDED, SUMMARY_OPEN, drawnSummary, encodeSummaryAsk, sameAsk, summaryAsk, summaryRun, type MadeSummary, type PanelSummary, type SummaryAsk, type SummaryRun } from "./summary.js";

const sameKey = equalFor(StringType), readOpen = keptRead.boolean;
const NO_ASKS: readonly SummaryAsk[] = [];

/** One panel's summary: what it is called, what it draws, and whether it is folded. */
export interface SummaryState {
    readonly title: string;
    /** The legend's caption it gives. */
    readonly legend: string | undefined;
    /** What the app answered; `undefined` while the board is read, and where the app's function failed. */
    readonly made: PanelSummary | undefined;
    /** What the latest run of the app's optimiser changed of it, until its marks go; `undefined` for nothing. */
    readonly run: SummaryRun | undefined;
    /** Whether its bars stand at their full height: every panel's do, or none. */
    readonly open: boolean;
    /** How tall it is over its panel's rows (px). */
    readonly height: number;
    /** Folds every panel's, or opens them. */
    readonly toggle: () => void;
}

/** Every panel's summary, and the titles of those that could not be worked out. */
export interface PanelSummaries {
    readonly of: (slot: string) => SummaryState | undefined;
    readonly failed: readonly string[];
    /** Holds the bars as they are drawn: called as a run's step is recorded, before the board draws it. */
    readonly hold: () => void;
}

/** What {@link usePanelSummaries} is given. */
export interface SummariesArgs {
    readonly payload: AllocationPayload;
    readonly storageKey: string;
    readonly day: Date;
    readonly kinds: readonly KindBoard[];
    readonly holders: readonly HolderBoard[];
    /** Whether the time in view is read. */
    readonly current: boolean;
    /** Whether what the optimiser's runs left is marked: from a run's landing to Save, or its Undo dropped. */
    readonly marked: boolean;
    readonly words: AllocationWords;
}

/** The panels' summaries (see the module docs). */
export function usePanelSummaries({ payload: { panels }, storageKey, day, kinds, holders, current, marked, words }: SummariesArgs): PanelSummaries {
    const { state: open, setState: setOpen } = usePersistedState<boolean>(`${storageKey}.summaries`, true, readOpen);
    const toggle = useCallback(() => setOpen(was => !was), [setOpen]);
    const asked = useMemo(() => !current ? NO_ASKS : panels.flatMap((panel): SummaryAsk[] => {
        const kind = kinds.find(({ lanes }) => sameKey(lanes, panel.slot)), holder = holders.find(({ slot }) => sameKey(slot, kind?.holder ?? panel.slot));
        const ask = holder === undefined ? undefined : summaryAsk(panel, day, kind, holder);
        return ask === undefined ? [] : [ask];
    }), [panels, kinds, holders, day, current]);
    // A board made again as a drag asks its fits holds the same bookings: nothing is worked out for it.
    const asks = useDataStable(asked, (a, b) => a.length === b.length && a.every((ask, i) => sameAsk(ask, b[i]!)));
    const work = useCallback(() => new Map(asks.map((ask): [string, MadeSummary] => {
        const { slot, columns } = ask;
        try {
            return [slot, { columns, drawn: drawnSummary(ask.summary.of(encodeSummaryAsk(ask)), ask.summary, ask.columns.length, { number: value => quantityText(value, ""), percent: words.percent }) }];
        } catch (error) {
            console.warn(`[Allocation] the summary "${ask.summary.title}" could not be worked out`, error);
            return [slot, { columns, drawn: undefined }];
        }
    })), [asks, words]);
    const { result } = useTrackedEvaluation(work), made = result.ok ? result.value : undefined;
    const latest = useRef(made), [before, setBefore] = useState<typeof made>();
    useEffect(() => { latest.current = made; }, [made]);
    const hold = useCallback(() => setBefore(latest.current), []);
    return useMemo(() => {
        const states = new Map(panels.flatMap(({ slot, summary }): [string, SummaryState][] => {
            if (summary.type !== "some") return [];
            const { title, legend } = summary.value;
            return [[slot, { title, legend: legend.type === "some" ? legend.value : undefined, made: current ? made?.get(slot)?.drawn : undefined,
                run: current && marked ? summaryRun(before?.get(slot), made?.get(slot)) : undefined, open, height: open ? SUMMARY_OPEN : SUMMARY_FOLDED, toggle }]];
        }));
        return { of: slot => states.get(slot), hold, failed: !current ? [] : [...new Set(asks.flatMap(({ slot, summary }) => made?.get(slot)?.drawn === undefined ? [summary.title] : []))] };
    }, [panels, asks, made, before, open, toggle, current, marked, hold]);
}
