/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A chart visual's tile (#1671): its spec — {@link chartModel}'s, read from
 * its answers — drawn by east-ui-components' chart renderer, filling its tile,
 * its numbers printed short as every tile's are; over it, where its model has
 * one, the line that says what its axes are; and, when it holds fewer groups
 * than its source has, a line that says how many of how many (CHT-9). A click
 * on a mark, a slice or a legend row tells the tile (CHT-8). While the tile
 * marks a group — its selection, or what the filter its click made holds —
 * the chart draws its other marks in the muted mark (#1673). A legend row whose
 * series drew no point says so and takes no click; {@link useChartUndrawn} tells
 * the Configure tab which series drew none (#1959).
 *
 * @packageDocumentation
 */

import { useCallback, useMemo } from "react";
import { Box } from "@chakra-ui/react";
import { variant } from "@elaraai/east";
import { EastVisxChart, type ChartMarkHandler, type ChartMarkedTest, type ChartNumberText } from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";
import { useVisualAnswers } from "../../query/visual/answers.js";
import { visualReadRows } from "../../query/visual/ask.js";
import { printVisual, type VisualAsk } from "../../query/visual/print.js";
import { printSourceOf } from "../../query/visual/source.js";
import { useQueryWords } from "../../query/words.js";
import { useStudioMessages } from "../messages.js";
import { useTileState } from "../page-clicks.js";
import { chartModel, type ChartView } from "./chart-spec.js";
import { useGroupClicks, useVisualClicks } from "./clicks.js";
import { VisualMeta } from "./meta.js";
import { ShownNote } from "./notes.js";
import { shortNumber, type Visual, type VisualAsked, type VisualSource } from "./values.js";

/** Props of {@link ChartVisual}: the chart, its answers and its source. */
export interface ChartVisualProps extends VisualAsked {
    /** The chart. */
    readonly chart: ChartView;
}

/**
 * A chart visual's tile: its chart, and what it holds of how many.
 *
 * @param props - The chart, its answers and its source
 * @returns The tile's body; nothing when its groups' program did not answer
 */
export function ChartVisual({ chart, asks, answers, source }: ChartVisualProps) {
    const m = useStudioMessages();
    const words = useQueryWords();
    const styles = useSlotStyles("studioVisual");
    const model = useMemo(() => chartModel(chart, asks, answers, source, words, m), [chart, asks, answers, source, words, m]);
    // A tile's numbers are short: an axis's ticks with no zeros ending their decimals, a pie's values each to three figures.
    const trimmed = model?.numbers === "ticks";
    const numberText = useCallback<ChartNumberText>((n, format, of) => shortNumber(n, format, words.formatters, of, trimmed), [words, trimmed]);
    // A click on a mark, a slice or a legend row tells the groups it stands for (CHT-8); the chart takes no click
    // where its visual's click does nothing.
    const { raise, onClickCapture } = useGroupClicks();
    const onMark = useMemo((): ChartMarkHandler | undefined => (raise === undefined || model === undefined ? undefined : (mark) => { raise(model.clicked(mark)); }),
        [raise, model]);
    // What the tile marks (#1673): a mark whose groups it marks; one of no group of its own — Other — unmarked with the
    // rest; a legend row that names a value, no group.
    const { selected } = useVisualClicks();
    const marked = useMemo((): ChartMarkedTest | undefined => (model === undefined ? undefined : (mark) => {
        const groups = model.clicked(mark);
        if (groups !== undefined) return selected(groups);
        return mark.x === undefined && !mark.other ? undefined : false;
    }), [model, selected]);
    if (model === undefined) return null;
    return (
        <Box css={styles.root} data-studio-chart={chart.type} onClickCapture={onClickCapture}>
            <VisualMeta view={variant("chart", chart)} source={source} shown={model.shown} />
            {model.caption !== undefined && <Box css={styles.caption} title={model.caption} data-studio-chart-caption="">{model.caption}</Box>}
            <EastVisxChart value={model.spec} numberText={numberText} noValues={m.chartNoValues()} {...(onMark !== undefined ? { onMark } : {})} {...(marked !== undefined ? { marked } : {})} />
            {model.shown !== undefined && <ShownNote shown={model.shown} />}
        </Box>
    );
}

/** Asks nothing: a visual that is no chart. */
const NO_ASKS: readonly VisualAsk[] = [];
/** No series undrawn. */
const NONE_UNDRAWN: ReadonlyMap<number, readonly string[]> = new Map();

/**
 * A chart's undrawn series, as its tile's answer says; empty while it waits or fails, or for a visual that is no chart.
 *
 * It asks what the visual's tile asks — under the same state — so the answer the tile drew is the one it reads (#1959).
 *
 * @param placement - The visual's placement's key; `undefined` outside a layout
 * @param visual - The visual
 * @param source - Its source, as the surface lists it; `undefined` for one it does not list
 * @returns Each combo series that drew no point, by its index in the chart's series, as its model's `undrawn` says
 */
export function useChartUndrawn(placement: string | undefined, visual: Visual, source: VisualSource | undefined): ReadonlyMap<number, readonly string[]> {
    const m = useStudioMessages();
    const words = useQueryWords();
    const read = useMemo(() => (source === undefined ? undefined : printSourceOf(source)), [source]);
    const state = useTileState(visual, read, placement);
    const printed = useMemo(() => (read === undefined || visual.view.type !== "chart" ? undefined : printVisual(visual, read, state)), [visual, read, state]);
    const asks = printed?.kind === "asks" ? printed.asks : NO_ASKS;
    const asked = useVisualAnswers(asks, visual.source);
    return useMemo(() => {
        if (source === undefined || visual.view.type !== "chart" || asks.length === 0 || asked.status !== "answered") return NONE_UNDRAWN;
        if (asked.answers.some((answer) => answer.kind === "problem") || !visualReadRows(asked.answers)) return NONE_UNDRAWN;
        return chartModel(visual.view.value, asks, asked.answers, source, words, m)?.undrawn ?? NONE_UNDRAWN;
    }, [source, visual, asks, asked, words, m]);
}
