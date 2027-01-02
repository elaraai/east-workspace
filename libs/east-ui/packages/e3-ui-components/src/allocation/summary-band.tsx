/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel's summary as it is drawn (#2113): one band under the panel's head,
 * which its rows scroll under — its title at the head of the row labels, or of
 * the times, on the lines a row's own words are on; and a stacked bar on each
 * column, as tall as the column's capacity. A press on its title folds it, and
 * every other panel's with it, to one thin row: the same bars, and the app's
 * few words.
 *
 * The bars are the Plan's (`shared/bars`), and their legend is at the
 * builder's foot, one for every panel. While Colour by is on they step down
 * one hue, whatever colours the app gave them, so a hue on the board means one
 * thing. One a run of the app's optimiser
 * changed is lit as the cards and the links it changed are, for as long, and
 * the words flash where they are others. The Table has no such columns: it says
 * the title and the words in one line.
 *
 * @packageDocumentation
 */

import { useMemo, type ReactNode } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, faCaretLeft, faCaretRight } from "@fortawesome/free-solid-svg-icons";
import { StackedBar, useBarRun } from "../shared/bars/stacked-bar.js";
import type { ResolvedBarStage } from "../shared/bars/stages.js";
import { runMark, type PanelsBoard } from "./panels-board.js";
import type { SummaryState } from "./use-summaries.js";

/** The mark of a bar a run changed. */
const CHANGED = { op: "chg" } as const;
const NO_STAGES: readonly ResolvedBarStage[] = [], NO_VALUES: ReadonlyMap<string, number> = new Map();

/** Props of {@link SummaryBand}. */
export interface SummaryBandProps {
    readonly board: PanelsBoard;
    readonly slot: string;
    /** Each column's name, in order: a lane's, or a bin's time. */
    readonly columns: readonly string[];
    /** Where its title is: at the head of the row labels, or of the times, at either side. */
    readonly beside: "labels" | "times" | "timesAfter";
    /** What stands behind its bars: the plan day's column. */
    readonly children?: ReactNode;
}

/** The band (see the module docs); nothing for a panel with no summary. */
export function SummaryBand({ board, slot, columns, beside, children }: SummaryBandProps) {
    const summary = board.summaries.of(slot);
    return summary === undefined ? null : <Band board={board} slot={slot} columns={columns} beside={beside} summary={summary}>{children}</Band>;
}

function Band({ board: { styles, color: { bars: hued }, bars: legend }, slot, columns, beside, summary: { title, made, run: ran, open, toggle }, children }: SummaryBandProps & { readonly summary: SummaryState }) {
    // By its place among every stage drawn, a stage is one colour in each panel and in the legend.
    const stages = useMemo(() => hued(made?.stages ?? NO_STAGES, legend?.stages), [hued, made, legend]);
    const run = useBarRun(stages), note = made?.note;
    const says = note === undefined ? title : `${title} · ${note.text}`;
    return <Box css={styles.summary} data-allocation-summary={slot} data-open={open ? "" : undefined} data-beside={beside}>
        <Box css={styles.summaryHead}>
            <chakra.button type="button" css={styles.summaryTitle} aria-expanded={open} aria-label={says} title={`${says} · ${open ? "fold" : "open"}`} onClick={toggle}>
                <Box as="span" css={styles.summaryCaret} aria-hidden="true"><FontAwesomeIcon icon={open ? faCaretDown : beside === "timesAfter" ? faCaretLeft : faCaretRight} /></Box>
                <Box as="span" css={styles.summaryText}>
                    <Box as="span" css={[styles.resourceName, styles.summaryName]} data-allocation-summary-title="">{title}</Box>
                    {note !== undefined && beside === "labels" && <Box as="span" css={[styles.resourceLine, styles.summaryNote]} data-tone={note.tone} data-allocation-summary-note="" data-opn={ran?.note === true ? "" : undefined}>{note.text}</Box>}
                </Box>
            </chakra.button>
        </Box>
        <Box css={styles.summaryPlot}>
            {children}
            {columns.map((name, i) => {
                const bar = made?.bars[i];
                // A column the app has not answered for yet is its capacity's outline alone.
                return <StackedBar key={`${i}:${name}`} {...runMark(ran?.bars[i] === true ? CHANGED : undefined)} run={run} values={bar?.values ?? NO_VALUES} ceiling={bar?.ceiling ?? 1} ring={bar?.ring} outline label={open ? bar?.label : undefined}
                    role="img" aria-label={bar === undefined ? name : `${name}: ${bar.says}`} title={bar === undefined ? undefined : `${name} · ${bar.says}`} data-allocation-summary-bar={i}
                    style={{ left: `calc(${i / columns.length * 100}% + 1.5px)`, width: `calc(${100 / columns.length}% - 3px)` }} />;
            })}
        </Box>
    </Box>;
}

/** The Table's one line of a panel's summary: its title and its words; nothing where it has none to say. */
export function SummaryLine({ board: { styles, summaries }, slot }: Pick<SummaryBandProps, "board" | "slot">) {
    const summary = summaries.of(slot), note = summary?.made?.note;
    if (summary === undefined || note === undefined) return null;
    return <Box css={styles.summaryLine} data-allocation-summary-line={slot} title={`${summary.title} · ${note.text}`}>
        <Box as="span" css={styles.resourceName}>{summary.title}</Box>
        <Box as="span" css={styles.resourceLine} data-tone={note.tone} data-opn={summary.run?.note === true ? "" : undefined}>{note.text}</Box>
    </Box>;
}
