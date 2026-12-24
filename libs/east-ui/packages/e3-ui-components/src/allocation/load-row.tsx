/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a panel that holds draws of resources that keep no stock (A18–A20,
 * A27, A28): the plan day's load for as long as it is held, the work before
 * and after it, where the hold runs into the next, and, while something is
 * dragged or picked, what each of its best fits would hold and for how long,
 * and what a refusal is about. The panel reaches some days either side of the
 * plan day (`aroundDay`), its weekends shaded and its weeks ruled.
 *
 * @packageDocumentation
 */

import { memo, useMemo, type CSSProperties } from "react";
import { Box } from "@chakra-ui/react";
import { StringType, equalFor, variant } from "@elaraai/east";
import type { Range } from "../shared/schedule/window.js";
import { shadeBands } from "../shared/time/shading.js";
import { compareDate, compareFloat, type AllocationStyles, type Fit } from "./model.js";
import { lower } from "./nouns.js";
import { loadLine, quantityText, runMark, severalDays, type HolderBoard, type PanelsBoard } from "./panels-board.js";
import { askedOf, panelGripKey } from "./panels-drag.js";

const sameKey = equalFor(StringType);

/** A stretch of time over a panel's bins, as an element's place; `undefined` where none of it is drawn. */
export function spanOver(bins: readonly Range[], from: Date, to: Date): { readonly left: string; readonly width: string } | undefined {
    const start = bins[0]?.from.getTime() ?? 0, end = bins[bins.length - 1]?.to.getTime() ?? 1;
    const a = Math.max(0, (from.getTime() - start) / (end - start)), b = Math.min(1, (to.getTime() - start) / (end - start));
    return b <= a ? undefined : { left: `${a * 100}%`, width: `${(b - a) * 100}%` };
}

/** A panel's weekends shaded, and its weeks ruled: the ground its rows' bars are on. */
export const WeekGround = memo(function WeekGround({ styles, bins, weeks }: { readonly styles: AllocationStyles; readonly bins: readonly Range[]; /** Whether each week's start is ruled. */ readonly weeks: boolean }) {
    const shades = useMemo(() => bins.length === 0 ? [] : shadeBands({ min: bins[0]!.from, max: bins[bins.length - 1]!.to }, {}), [bins]);
    const mondays = weeks ? bins.flatMap(({ from }, i) => i > 0 && from.getUTCDay() === 1 && from.getUTCHours() === 0 && from.getUTCMinutes() === 0 ? [i / bins.length] : []) : [];
    return <>
        {shades.map(({ start, width }) => <Box key={start} css={styles.shade} style={{ left: `${start * 100}%`, width: `${width * 100}%` }} data-allocation-shade="" />)}
        {mondays.map(at => <Box key={at} css={styles.weekRule} style={{ left: `${at * 100}%` }} aria-hidden="true" />)}
    </>;
});

/** What a fit would leave a resource holding: how much is put there, what it then has, and when it is free again. */
export interface LoadPreview { readonly quantity: number; readonly after: number; readonly to: Date }
const NO_PREVIEWS: ReadonlyMap<string, LoadPreview> = new Map();

/**
 * What each resource would hold with what is dragged, or picked, on it (A28): e3-ui's own candidates, never the renderer's
 * arithmetic.
 *
 * @param board - The board
 * @param holder - The panel
 * @returns Each resource's, by its key; empty with nothing dragged that is put on one of them, and over stock
 */
export function useLoadPreviews(board: PanelsBoard, holder: HolderBoard): ReadonlyMap<string, LoadPreview> {
    const { drag: { subject, ranks }, day } = board, kind = subject === undefined || subject.type === "resource" ? undefined : board.kindOf(subject.kind);
    const wanted = holder.loads !== undefined && ranks.length > 0 && kind !== undefined && sameKey(kind.holder, holder.slot), asked = wanted ? panelGripKey(subject!) : undefined;
    return useMemo(() => {
        const placed = asked === undefined || kind === undefined ? undefined : askedOf(board, subject!)[0]?.placements[0];
        if (placed === undefined || kind === undefined) return NO_PREVIEWS;
        const of = placed.booking !== undefined ? variant("booking", placed.booking) : variant("request", placed.request ?? "");
        return new Map(kind.domain.candidates({ day, plan: kind.today.plan, ask: variant("place", { subject: of, quantity: placed.quantity }), context: kind.context })
            .map(({ resource, after, hold }) => [resource.key, { quantity: placed.quantity, after, to: hold.to }] as const));
        // What is asked stands for the grip and the kind as drafted.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [asked, kind, day]);
}

/** Props of {@link LoadBars}. */
export interface LoadBarsProps {
    readonly board: PanelsBoard;
    readonly holder: HolderBoard;
    readonly resource: string;
    readonly draft: boolean;
    /** Whether a booking on it is selected. */
    readonly ringed: boolean;
    readonly run: Parameters<typeof runMark>[0];
    /** What the fit says of it while something is dragged or picked, and, for one of its best, what it would hold. */
    readonly fit: Fit | undefined;
    readonly preview: LoadPreview | undefined;
}

/** What a resource that keeps no stock holds, and the work either side of it (see the module docs). */
export function LoadBars({ board, holder, resource: key, draft, ringed, run, fit, preview }: LoadBarsProps) {
    const { styles, day } = board, { bins, unit } = holder, resource = holder.byKey.get(key)!, load = holder.loads!.get(key)!, line = loadLine(holder, day, key)!;
    const hold = load.hold.type === "some" ? load.hold.value : undefined, held = hold === undefined ? undefined : spanOver(bins, day, hold.to);
    const overlap = line.overlap && line.next.type === "some" && hold !== undefined ? spanOver(bins, line.next.value.start, hold.to) : undefined, would = preview === undefined ? undefined : spanOver(bins, day, preview.to);
    // What a refusal is about is outlined: the load for an amount, the job a day names.
    const measure = fit?.type === "refused" ? fit.value.measure : undefined;
    const about = (job: { readonly start: Date; readonly end: Date }) => measure?.type === "day" && (compareDate(job.start, measure.value.at) === 0 || compareDate(job.end, measure.value.at) === 0);
    const bar = (at: CSSProperties, says: string, marks: Record<string, string | undefined>, id?: number) =>
        <Box key={id} css={styles.bar} style={at} {...marks}><Box as="span" css={styles.barLabel}>{says}</Box></Box>;
    return <>
        {resource.jobs.map((job, i) => {
            const at = spanOver(bins, job.start, job.end);
            return at === undefined ? null : bar(at, job.label, { "data-kind": compareDate(job.start, day) <= 0 ? "prior" : "next", "data-refusal": about(job) ? "" : undefined }, i);
        })}
        {held !== undefined && bar(held, compareFloat(load.fill, 0) > 0 ? quantityText(load.fill, unit) : lower(holder.kinds[0]!.value.labels.reserved), {
            "data-kind": "load", "data-allocation-load": "", "data-over": line.over ? "" : undefined, "data-draft": draft ? "" : undefined, "data-linked": ringed ? "direct" : undefined,
            "data-refusal": measure?.type === "amount" ? "" : undefined, ...runMark(run) })}
        {overlap !== undefined && <Box css={styles.overlap} style={overlap} data-allocation-overlap="" />}
        {would !== undefined && bar(would, `+${quantityText(preview!.quantity, unit)} · ${quantityText(preview!.after, unit)}`, { "data-kind": "preview", "data-allocation-preview": "" })}
    </>;
}

/** Whether a panel draws a day's loads over several days: its weekends are shaded, and its weeks ruled. */
export const drawsWeeks = (holder: Pick<HolderBoard, "stocked" | "bins">): boolean => !holder.stocked && severalDays(holder.bins);
