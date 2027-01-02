/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board's footer (#2093): the builders' shared rail
 * (`footer.tsx`), with the legend of the layout shown and the loading line.
 * Its legend's words are the board's kinds' and its stock's, and it lists
 * nothing the board cannot show. Over the rail is one strip: Colour by's legend
 * while it is on, on any frame but a phone's, whose menu lists the same; and the
 * legend of the panels' summaries (#2113), one for them all, where the board
 * draws any.
 *
 * @packageDocumentation
 */

import type { LoadingLineValue } from "@elaraai/east-ui-components/internal";
import { BarLegend } from "../shared/bars/bar-legend.js";
import { joinedWords } from "../shared/schedule/words.js";
import { LegendFooter, type LegendFooterProps, type LegendItem } from "./footer.js";
import { lower, one, other } from "./nouns.js";
import type { PanelsBoard } from "./panels-board.js";
import type { PanelLayout } from "./panels.js";

const each = (words: readonly string[]): string[] => [...new Set(words)];

/**
 * A layout's legend (§5.12): on the Timeline each kind's booking, an unsaved one, what lands that day, the stock before it and
 * what is drawn, and the links; in the Table a cell that holds something, an unsaved one, and a free one.
 *
 * An entry the board cannot show is left out: what lands where no kind lands anything, what is drawn where none draws,
 * what is unsaved on a board that takes no edit. Where the resources keep no stock their bars are the day's load and their
 * other jobs, in the board's words. A board of one panel, run across, has its bookings alone.
 *
 * @param board - The board's payload, kinds and slots that hold
 * @param layout - The layout
 * @returns Its items, in order
 */
export function panelsLegend({ payload, kinds, holders }: Pick<PanelsBoard, "payload" | "kinds" | "holders">, layout: PanelLayout): LegendItem[] {
    const { stock, settings } = payload, labels = kinds.map(kind => kind.value.labels);
    const edited = (...items: LegendItem[]) => settings.readOnly ? [] : items;
    const unsaved: LegendItem = { kind: "draft", label: "Unsaved" };
    if (layout === "table") {
        // Across, a row has no resource's cell: how much is in each of its bins is written in it.
        const across = kinds.every(kind => kind.across), { booking, resource } = payload.labels;
        return [{ kind: "booking", label: across ? booking.one : `${booking.one} or ${one(resource)}` }, ...edited(unsaved), { kind: "empty", label: across ? "Free" : "Free · unallocated" }];
    }
    const [first, ...rest] = each(labels.map(({ booking }) => booking.one));
    // Across, a booking says all of itself: no other panel has a load of its, nor a link to it.
    if (kinds.every(({ across }) => across)) return [{ kind: "booking", label: [first!, ...rest.map(lower)].join(" · ") }, ...edited(unsaved)];
    const landing = kinds.filter(({ flow }) => flow === "in"), draws = kinds.some(({ flow }) => flow === "out");
    const stocked = holders.some(holder => holder.stocked), loaded = holders.some(holder => !holder.stocked);
    const nouns = kinds[0]!.value.labels, busy = holders.some(({ resources }) => resources.some(r => r.jobs.length > 0));
    const jobs: LegendItem[] = !loaded ? [] : [{ kind: "load", label: "Today's load" },
        ...(busy ? [{ kind: "prior", label: nouns.priorJob }, { kind: "next", label: nouns.nextJob }, { kind: "overlap", label: "Overlap" }] : [])];
    return [
        { kind: "booking", label: [first!, ...rest.map(lower)].join(" · ") }, ...edited(unsaved),
        ...(stocked && landing.length > 0 ? [{ kind: "load", label: `Today’s ${joinedWords(each(landing.map(({ value }) => other(value.labels.request))), "and")}` }] : []),
        ...(stocked ? [{ kind: "prior", label: `${stock.name} ${lower(stock.before)}${draws ? ` · ${lower(stock.out)}` : ""}` }] : []),
        ...jobs,
        { kind: "link", label: "Link" }, ...edited({ kind: "draftLink", label: "Unsaved link" }),
    ];
}

/** The footer's rail: what a run of the app's optimiser says there, and its highlight's legend, as every builder's do (#1409). */
export function PanelsFooter({ board, line, optimise, phone }: {
    readonly board: PanelsBoard; readonly line: LoadingLineValue | undefined; readonly optimise?: LegendFooterProps["optimise"];
    /** Whether the builder is a phone's. */
    readonly phone?: boolean | undefined;
}) {
    const { color, window: { view: { layout } } } = board, bars = color.barLegend(board.bars);
    return <>
        {color.legend({ phone, bars }) ?? (bars !== undefined && <BarLegend legend={bars} label="Summary" />)}
        <LegendFooter styles={board.styles} layout={layout} items={panelsLegend(board, layout)} line={line} optimise={optimise} />
    </>;
}
