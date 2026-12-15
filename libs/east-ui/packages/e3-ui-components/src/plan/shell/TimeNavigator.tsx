/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { useMemo, type ReactNode } from "react";

import { DateTimeType, StringType, equalFor } from "@elaraai/east";
import { useFormatters, useSlicesReactivity, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { RecordSliceFieldEditor } from "@elaraai/east-ui-components/internal";
import { DAY, weekStart } from "../../shared/schedule/window.js";
import { TimeNavigator, type TimeNavigatorStep } from "../../shared/time/navigation.js";
import { usePlanDispatch } from "../context.js";
import { periodOverlapsBounds, periodRangeOf, shiftPeriodRange, slideNumberWindow } from "../axis.js";
import type { PlanChrome } from "../root/chrome.js";
import { panWithin } from "../root/window.js";
import { usePlanWords } from "../words.js";

const stringEqual = equalFor(StringType);
const sameDate = equalFor(DateTimeType);

/** What {@link PlanTimeNavigator} is drawn from: the window's facts of the canvas's chrome, which hold while a window lands. */
export type PlanTimeNavigatorWindow = Pick<PlanChrome, "scale" | "windowParts" | "lead" | "moveWindow" | "knownTime" | "periodMode">;

/**
 * Calendar/Roster navigation over the Plan's one window (#1344): a date
 * picked writes the window, keeping its visible bucket count, into every
 * source of the slice that holds it, as the brush does — else the canvas's
 * own, which a slice with no source holding the window leaves it; its Range
 * panel edits the leading source's range, which the others follow, and with
 * no source holding the window it has none.
 *
 * In `Plan.axis.period` mode, matches Calendar's single-period navigation:
 * `<` / `>` step one whole period (stopping at hard `bounds` when declared),
 * labels show the single period (`Thu, Oct 1, 2026`, `W40 · Sep 28 – Oct 4`,
 * `October 2026`, `Q3 2026`, `2026`), and picking a date snaps to its period
 * with no custom Range panel.
 */
export function PlanTimeNavigator({ scale, windowParts, lead, moveWindow, knownTime, periodMode, compact = false, shortLabel = false, controls }: PlanTimeNavigatorWindow & { compact?: boolean; shortLabel?: boolean; controls?: ReactNode }) {
    useSlicesReactivity(windowParts.map(({ part }) => part.key));
    const words = useFormatters();
    const planWords = usePlanWords();
    const dispatch = usePlanDispatch();
    // The time the canvas knows is its sources' state: read under a tracked evaluation, the arrows follow it as it lands.
    const { result: known } = useTrackedEvaluation(knownTime);
    const knownFrom = known.ok ? known.value?.[0] : undefined;
    const knownTo = known.ok ? known.value?.[1] : undefined;
    const step = useMemo((): TimeNavigatorStep => {
        if (periodMode !== undefined) {
            return {
                back: periodOverlapsBounds(shiftPeriodRange(periodMode.anchor, periodMode.active, -1), scale.bounds),
                forward: periodOverlapsBounds(shiftPeriodRange(periodMode.anchor, periodMode.active, 1), scale.bounds),
                go: (direction) => dispatch({ t: "pan", buckets: direction }),
            };
        }
        const within = knownFrom === undefined || knownTo === undefined ? undefined : [knownFrom, knownTo] as const;
        return {
            back: panWithin(scale, within, -scale.n) !== 0,
            forward: panWithin(scale, within, scale.n) !== 0,
            go: (direction) => dispatch({ t: "pan", buckets: direction * scale.n }),
        };
    }, [scale, knownFrom, knownTo, periodMode, dispatch]);
    if (scale.window.min.type !== "time" || scale.window.max.type !== "time") return null;
    const from = scale.window.min.value;
    const to = new Date(scale.window.max.value.getTime() - 1);
    if (periodMode !== undefined) {
        const activePeriod = periodMode.active;
        const full = periodRangeOf(periodMode.anchor, activePeriod);
        // Compare declared hard `bounds` against the calendar period rather than `scale.window`
        // (which `bucketScale` widens outward to whole week columns for quarter periods).
        const clippedStart = scale.bounds?.min !== undefined && scale.bounds.min > full[0];
        const clippedEnd = scale.bounds?.max !== undefined && scale.bounds.max < full[1];
        const clipped = clippedStart || clippedEnd;
        const displayFromMs = clippedStart ? scale.bounds!.min! : full[0];
        const displayEndMs = Math.max(displayFromMs, (clippedEnd ? scale.bounds!.max! : full[1]) - 1);
        const displayFrom = new Date(displayFromMs);
        const displayTo = new Date(displayEndMs);
        const quarterStart = new Date(full[0]);
        const quarterLabel = planWords.m.periodQuarter({
            quarter: planWords.number(Math.floor(quarterStart.getUTCMonth() / 3) + 1),
            year: planWords.year(quarterStart),
        });
        const rangeLabel = clipped ? words.range(displayFrom, displayTo) : activePeriod === "quarter" ? quarterLabel : undefined;
        const shortRangeLabel = !clipped && activePeriod === "quarter" ? quarterLabel : undefined;
        const rangeSizer = !clipped && activePeriod === "quarter"
            ? planWords.m.periodQuarter({ quarter: planWords.number(4), year: planWords.year(quarterStart) })
            : undefined;
        return <TimeNavigator scope="plan" label={controls === undefined ? "Choose plan dates" : "View"}
            date={displayFromMs} end={activePeriod === "week" || clipped ? displayEndMs : undefined}
            period={activePeriod} sunday={false} compact={compact} shortLabel={shortLabel} stride={1}
            step={step} bounds={scale.bounds} onChange={periodMode.pickDate}
            rangeLabel={rangeLabel} shortRangeLabel={shortRangeLabel} rangeSizer={rangeSizer} controls={controls} />;
    }
    const range = lead?.part.config.range;
    const field = lead !== undefined && range?.type === "some"
        ? lead.part.config.fields.find((f) => stringEqual(f.fieldId, range.value)) : undefined;
    const navigate = (date: number) => {
        // Preserve the number of visible buckets. Month/year windows use the
        // scale's calendar arithmetic, never a fixed number of milliseconds.
        const min = scale.floor(scale.fromNumber(date));
        const max = scale.offset(min, scale.n);
        const minMs = scale.toNumber(min);
        const maxMs = scale.toNumber(max);
        const [nextMin, nextMax] = scale.bounds !== undefined
            ? slideNumberWindow(minMs, maxMs, scale.bounds, Math.max(1, scale.toNumber(scale.offset(min, 1)) - minMs))
            : [minMs, maxMs];
        moveWindow(nextMin, nextMax);
    };
    const rangeEditor = lead !== undefined && field !== undefined
        ? <RecordSliceFieldEditor slice={lead.part} field={field} source={lead.source} bounds={scale.bounds} />
        : undefined;
    // A window from a Monday over a count of weeks is chosen by the week, at days as at weeks.
    const wholeWeeks = sameDate(weekStart(from, false), from) && (scale.window.max.value.getTime() - from.getTime()) % (7 * DAY) === 0;
    // Its window spans several periods: the short label names them, first to last, as the range label names the range.
    return <TimeNavigator scope="plan" label={controls === undefined ? "Choose plan dates" : "View"} date={from.getTime()} end={to.getTime()} period={scale.resolution ?? "day"}
        sunday={false} compact={compact} shortLabel={shortLabel} stride={scale.n} step={step} bounds={scale.bounds} {...(wholeWeeks ? { initialPanel: "week" as const } : {})} onChange={navigate}
        rangeLabel={scale.resolution === "hour" ? `${words.dateTime(from)} – ${words.dateTime(to)}` : words.range(from, to)}
        rangeEditor={rangeEditor} controls={controls} />;
}
