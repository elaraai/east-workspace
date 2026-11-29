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
import type { PlanChrome } from "../root/chrome.js";
import { panWithin } from "../root/window.js";

const stringEqual = equalFor(StringType);
const sameDate = equalFor(DateTimeType);

/** What {@link PlanTimeNavigator} is drawn from: the window's facts of the canvas's chrome, which hold while a window lands. */
export type PlanTimeNavigatorWindow = Pick<PlanChrome, "scale" | "windowParts" | "lead" | "moveWindow" | "knownTime">;

/**
 * Calendar/Roster navigation over the Plan's one window (#1344): a date
 * picked writes the window, keeping its visible bucket count, into every
 * source of the slice that holds it, as the brush does — else the canvas's
 * own, which a slice with no source holding the window leaves it; its Range
 * panel edits the leading source's range, which the others follow, and with
 * no source holding the window it has none.
 *
 * An arrow steps the window its own length, a screenful (#1740): a week of
 * days by a week, where a step of one column would leave six of its seven
 * days on screen — and no further than the time the canvas knows anything of
 * (ruled 29 Nov 2026): its last step is as many columns as are left, and an
 * arrow with nowhere to go is disabled. The step is the canvas's pan, so the
 * arrows, the keys and a two-finger pan stop at one place. A date picked is
 * held to nothing. Its popover opens first on Weeks where the window is whole
 * weeks, whatever its columns are.
 */
export function PlanTimeNavigator({ scale, windowParts, lead, moveWindow, knownTime, compact = false, shortLabel = false, controls }: PlanTimeNavigatorWindow & { compact?: boolean; shortLabel?: boolean; controls?: ReactNode }) {
    useSlicesReactivity(windowParts.map(({ part }) => part.key));
    const words = useFormatters();
    const dispatch = usePlanDispatch();
    // The time the canvas knows is its sources' state: read under a tracked evaluation, the arrows follow it as it lands.
    const { result: known } = useTrackedEvaluation(knownTime);
    const knownFrom = known.ok ? known.value?.[0] : undefined;
    const knownTo = known.ok ? known.value?.[1] : undefined;
    const step = useMemo((): TimeNavigatorStep => {
        const within = knownFrom === undefined || knownTo === undefined ? undefined : [knownFrom, knownTo] as const;
        return {
            back: panWithin(scale, within, -scale.n) !== 0,
            forward: panWithin(scale, within, scale.n) !== 0,
            go: (direction) => dispatch({ t: "pan", buckets: direction * scale.n }),
        };
    }, [scale, knownFrom, knownTo, dispatch]);
    if (scale.window.min.type !== "time" || scale.window.max.type !== "time") return null;
    const from = scale.window.min.value;
    const to = new Date(scale.window.max.value.getTime() - 1);
    const range = lead?.part.config.range;
    const field = lead !== undefined && range?.type === "some"
        ? lead.part.config.fields.find((f) => stringEqual(f.fieldId, range.value)) : undefined;
    const navigate = (date: number) => {
        // Preserve the number of visible buckets. Month/year windows use the
        // scale's calendar arithmetic, never a fixed number of milliseconds.
        const min = scale.floor(scale.fromNumber(date));
        const max = scale.offset(min, scale.n);
        moveWindow(scale.toNumber(min), scale.toNumber(max));
    };
    const rangeEditor = lead !== undefined && field !== undefined
        ? <RecordSliceFieldEditor slice={lead.part} field={field} source={lead.source} />
        : undefined;
    // A window from a Monday over a count of weeks is chosen by the week, at days as at weeks.
    const wholeWeeks = sameDate(weekStart(from, false), from) && (scale.window.max.value.getTime() - from.getTime()) % (7 * DAY) === 0;
    // Its window spans several periods: the short label names them, first to last, as the range label names the range.
    return <TimeNavigator scope="plan" label={controls === undefined ? "Choose plan dates" : "View"} date={from.getTime()} end={to.getTime()} period={scale.resolution ?? "day"}
        sunday={false} compact={compact} shortLabel={shortLabel} stride={scale.n} step={step} {...(wholeWeeks ? { initialPanel: "week" as const } : {})} onChange={navigate}
        rangeLabel={scale.resolution === "hour" ? `${words.dateTime(from)} – ${words.dateTime(to)}` : words.range(from, to)}
        rangeEditor={rangeEditor} controls={controls} />;
}
