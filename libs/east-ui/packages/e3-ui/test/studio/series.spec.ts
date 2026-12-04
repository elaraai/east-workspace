/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A combo chart's series, as its menu edits it (#1873): which style fields
 * each mark takes, the colour/dash/curve choices for a series and for a split
 * value inheriting from it, form edits and bounds refusal, band high creation,
 * and split/style map updates.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { encodeBeast2For, isValueOf, none, some, variant } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import {
    EMPTY_SERIES_STYLE,
    StudioSeriesStyleFormType,
    StudioSeriesStyleType,
    StudioSeriesType,
    bandHighValue,
    choiceColor,
    choiceCurve,
    choiceDash,
    colorChoice,
    curveChoice,
    dashChoice,
    editedSeriesStyle,
    isEmptySeriesStyle,
    seriesStyleFields,
    seriesStyleForm,
    withSeriesSplit,
    withSplitValueStyle,
} from "@elaraai/e3-ui/internal";

describe("A combo series, as its menu edits it (#1873)", () => {
    test("each mark offers only the style fields it draws", () => {
        assert.deepEqual(seriesStyleFields("column"), ["color"]);
        assert.deepEqual(seriesStyleFields("line"), ["color", "dash", "width", "curve", "opacity"]);
        assert.deepEqual(seriesStyleFields("line_points"), ["color", "dash", "width", "curve", "opacity"]);
        assert.deepEqual(seriesStyleFields("points"), ["color", "size", "opacity"]);
        assert.deepEqual(seriesStyleFields("area"), ["color", "fill", "width", "curve", "opacity"]);
        assert.deepEqual(seriesStyleFields("band"), ["color", "fill", "curve"]);
    });

    test("colour choices round-trip auto, the five theme series tokens, and a custom seed colour", () => {
        assert.deepEqual(colorChoice(none), variant("auto", null));
        assert.deepEqual(choiceColor(variant("auto", null)), none);
        assert.deepEqual(colorChoice(some("series.3")), variant("s3", null));
        assert.deepEqual(choiceColor(variant("s3", null)), some("series.3"));
        assert.deepEqual(colorChoice(some("#2266aa")), variant("custom", "#2266aa"));
        assert.deepEqual(choiceColor(variant("custom", "#2266aa")), some("#2266aa"));
    });

    test("dash and curve choices map unset to solid/smooth on a series, and to inherit ('As the series') on a split value", () => {
        // On a series: unset reads as solid / smooth; picking solid / smooth writes none.
        assert.deepEqual(dashChoice(none), variant("solid", null));
        assert.deepEqual(choiceDash(variant("solid", null)), none);
        assert.deepEqual(choiceDash(variant("dashed", null)), some(variant("dashed", null)));
        assert.deepEqual(curveChoice(none), variant("smooth", null));
        assert.deepEqual(choiceCurve(variant("smooth", null)), none);
        assert.deepEqual(choiceCurve(variant("straight", null)), some(variant("linear", null)));
        assert.deepEqual(choiceCurve(variant("step_before", null)), some(variant("stepBefore", null)));
        assert.deepEqual(choiceCurve(variant("step_after", null)), some(variant("stepAfter", null)));
        assert.deepEqual(curveChoice(some(variant("step", null))), variant("step_after", null));
        assert.deepEqual(curveChoice(some(variant("natural", null))), variant("smooth", null));

        // On a split value: unset reads as inherit; solid / smooth write explicit overrides so they override a dashed/linear series.
        assert.deepEqual(dashChoice(none, true), variant("inherit", null));
        assert.deepEqual(choiceDash(variant("inherit", null), true), none);
        assert.deepEqual(choiceDash(variant("solid", null), true), some(variant("solid", null)));
        assert.deepEqual(curveChoice(none, true), variant("inherit", null));
        assert.deepEqual(choiceCurve(variant("inherit", null), true), none);
        assert.deepEqual(choiceCurve(variant("smooth", null), true), some(variant("monotoneX", null)));
    });

    test("seriesStyleForm produces a valid form value and editedSeriesStyle applies valid edits and refuses bad ones", () => {
        const form = seriesStyleForm(EMPTY_SERIES_STYLE);
        assert.ok(isValueOf(form, StudioSeriesStyleFormType));
        assert.equal(isEmptySeriesStyle(EMPTY_SERIES_STYLE), true);

        const dashed = editedSeriesStyle(EMPTY_SERIES_STYLE, "dash", variant("dashed", null));
        assert.ok("style" in dashed);
        assert.ok(isValueOf(dashed.style, StudioSeriesStyleType));
        assert.deepEqual(dashed.style.dash, some(variant("dashed", null)));
        assert.equal(isEmptySeriesStyle(dashed.style), false);

        const colored = editedSeriesStyle(dashed.style, "color", variant("s2", null));
        assert.ok("style" in colored);
        assert.deepEqual(colored.style.color, some("series.2"));

        const filled = editedSeriesStyle(EMPTY_SERIES_STYLE, "fill", some(0.25));
        assert.ok("style" in filled);
        assert.deepEqual(filled.style.fill, some(0.25));

        const cleared = editedSeriesStyle(filled.style, "fill", none);
        assert.ok("style" in cleared);
        assert.equal(isEmptySeriesStyle(cleared.style), true);

        // Refusals: out-of-range numbers and wrong types.
        assert.deepEqual(editedSeriesStyle(EMPTY_SERIES_STYLE, "opacity", some(1.5)), { refused: "range" });
        assert.deepEqual(editedSeriesStyle(EMPTY_SERIES_STYLE, "fill", some(-0.1)), { refused: "range" });
        assert.deepEqual(editedSeriesStyle(EMPTY_SERIES_STYLE, "width", some(0)), { refused: "range" });
        assert.deepEqual(editedSeriesStyle(EMPTY_SERIES_STYLE, "size", some(50)), { refused: "range" });
        assert.deepEqual(editedSeriesStyle(EMPTY_SERIES_STYLE, "dash", "dashed"), { refused: "value" });
        assert.deepEqual(editedSeriesStyle(EMPTY_SERIES_STYLE, "color", 42), { refused: "value" });
    });

    test("bandHighValue keeps sum/mean/min/max on the chosen field, falls back to sum for count/distinct/ratio, and carries period/better/format", () => {
        const lowMean = Studio.visual.mean("p25", { period: "previous", better: "lower", format: "percent", label: "50% band", goal: 10 });
        const highMean = bandHighValue(lowMean, "p75");
        assert.deepEqual(highMean.measure, variant("mean", "p75"));
        assert.deepEqual(highMean.period, variant("previous", null));
        assert.deepEqual(highMean.better, variant("lower", null));
        assert.deepEqual(highMean.format, lowMean.format);
        assert.deepEqual(highMean.label, none);
        assert.deepEqual(highMean.goal, none);

        assert.deepEqual(bandHighValue(Studio.visual.min("lo"), "hi").measure, variant("min", "hi"));
        assert.deepEqual(bandHighValue(Studio.visual.count(), "hi").measure, variant("sum", "hi"));
        assert.deepEqual(bandHighValue(Studio.visual.distinct("id"), "hi").measure, variant("sum", "hi"));
        assert.deepEqual(bandHighValue(Studio.visual.ratio("revenue", "units"), "hi").measure, variant("sum", "hi"));
    });

    test("withSeriesSplit and withSplitValueStyle update cleanly without mutating and drop empty per-value styles", () => {
        const base = Studio.visual.series(Studio.visual.sum("units"), { mark: "points" });
        const split = withSeriesSplit(base, "kind");
        assert.ok(isValueOf(split, StudioSeriesType));
        assert.equal(split.split.type, "some");
        if (split.split.type !== "some") return;

        const styledSplit = withSplitValueStyle(split.split.value, "predicted", { ...EMPTY_SERIES_STYLE, dash: some(variant("dashed", null)) });
        assert.equal(styledSplit.styles.size, 1);
        // Original map untouched.
        assert.equal(split.split.value.styles.size, 0);

        // Same split field keeps styles; a different field resets them; undefined clears split.
        const withStyles = { ...split, split: some(styledSplit) };
        assert.equal(withSeriesSplit(withStyles, "kind"), withStyles);
        const switched = withSeriesSplit(withStyles, "region");
        assert.equal(switched.split.type === "some" ? switched.split.value.styles.size : -1, 0);
        assert.deepEqual(withSeriesSplit(withStyles, undefined).split, none);

        // Clearing the value's style removes its entry from the map.
        const cleared = withSplitValueStyle(styledSplit, "predicted", EMPTY_SERIES_STYLE);
        assert.equal(cleared.styles.size, 0);

        // Keys stay in East sorted order even when added out of order, so encoding and diffing never trip over Map order.
        const outOfOrder = Studio.visual.series(Studio.visual.sum("units"), {
            mark: "points",
            split: { field: "kind", styles: { z: { opacity: 0.5 }, a: { opacity: 0.9 } } },
        });
        assert.ok(isValueOf(outOfOrder, StudioSeriesType));
        assert.deepEqual(outOfOrder.split.type === "some" ? [...outOfOrder.split.value.styles.keys()] : [], ["a", "z"]);
        const addedFirst = withSplitValueStyle(styledSplit, "actual", { ...EMPTY_SERIES_STYLE, color: some("series.1") });
        assert.deepEqual([...addedFirst.styles.keys()], ["actual", "predicted"]);
        assert.doesNotThrow(() => encodeBeast2For(StudioSeriesType)(outOfOrder));
        assert.doesNotThrow(() => encodeBeast2For(StudioSeriesType)({ ...split, split: some(addedFirst) }));
    });
});
