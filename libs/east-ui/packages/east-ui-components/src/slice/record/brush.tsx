/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { useCallback, useState } from "react";
import { Box, useSlotRecipe } from "@chakra-ui/react";
import type { ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import { useTrackedEvaluation } from "../../reactive/index.js";
import { useFormatters } from "../../format/index.js";
import { brushHorizon } from "../brush-math.js";
import { BrushStrip } from "../brush-strip.js";
import type { SliceRangeBounds } from "../range/editor.js";
import { useSliceReactivity } from "../use-slice-reactivity.js";
import { RecordSliceFailure } from "./index.js";
import { clearRecordSliceWindow, recordSliceDomain, recordSliceWindow, setRecordSliceWindow } from "./range.js";

/** A bounded index extent on the existing brush. Only release changes the query. */
export function RecordSliceBrush({ slice, bounds }: { slice: ValueTypeOf<RecordSliceBindType>; bounds?: SliceRangeBounds | undefined }) {
    useSliceReactivity(slice.key);
    const frame = useSlotRecipe({ key: "sliceFrame" })();
    const edit = useSlotRecipe({ key: "sliceEdit" })();
    const words = useFormatters();
    const [error, setError] = useState<string>();
    const read = useCallback(() => ({ domain: recordSliceDomain(slice), window: recordSliceWindow(slice) }), [slice]);
    const { result } = useTrackedEvaluation(read);
    if (!result.ok) return <RecordSliceFailure slice={slice} message="Could not load range" />;
    const { domain, window } = result.value;
    if (domain === undefined) return null;
    const step = domain.kind === "float" ? Math.max(Number.MIN_VALUE, Math.abs(domain.max) * Number.EPSILON) : 1;
    // The strip spans the source's domain and the window with it (`brushHorizon`), clamped to optional hard bounds (#1985).
    let { min: horizonMin, end: horizonEnd } = brushHorizon({ min: domain.min, end: domain.max + step }, window === undefined ? [] : [[window.min, window.max]]);
    if (bounds !== undefined) {
        if (bounds.min !== undefined && bounds.max !== undefined) {
            horizonMin = bounds.min;
            horizonEnd = bounds.max;
        } else {
            if (bounds.min !== undefined) horizonMin = Math.max(horizonMin, bounds.min);
            if (bounds.max !== undefined) horizonEnd = Math.min(horizonEnd, bounds.max);
        }
    }
    // Geometry uses JS numbers; precise Integer controls keep all 64 bits.
    // Refuse an imprecise brush instead of rounding a record key silently.
    const safe = domain.kind !== "integer" || (Number.isSafeInteger(horizonMin) && Number.isSafeInteger(horizonEnd));
    const span = horizonEnd - horizonMin;
    if (!safe || !Number.isFinite(span) || span <= 0 || (domain.kind === "datetime" && !Number.isFinite(new Date(horizonEnd).getTime()))) {
        return <Box css={edit.hint}>Use the range fields to choose exact bounds.</Box>;
    }
    const clamp = (fraction: number) => Math.max(0, Math.min(1, fraction));
    const fraction = (value: number) => clamp((value - horizonMin) / span);
    const at = (fraction: number) => horizonMin + clamp(fraction) * span;
    const from = window === undefined ? 0 : fraction(window.min);
    const to = window === undefined ? 1 : fraction(window.max);
    const label = (value: number) => domain.kind === "datetime" ? words.monthDay(new Date(value)) : words.number(value);
    const run = (action: () => void) => {
        try { action(); setError(undefined); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not apply this range"); }
    };
    const endLabelValue = domain.kind !== "datetime" && bounds?.max !== undefined && horizonEnd === bounds.max ? horizonEnd : horizonEnd - step;
    return <Box css={frame.brushStack} data-record-slice-brush="">
        <BrushStrip window={window !== undefined && to > from ? { from, to } : undefined}
            height={18} barHeight={14} valueText={(f) => label(at(f))} onCommit={(lo, hi) => run(() => {
                let a = domain.kind === "float" ? at(lo) : Math.floor(at(lo));
                let b = domain.kind === "float" ? at(hi) : Math.max(a + 1, Math.ceil(at(hi)));
                if (bounds !== undefined) {
                    if (bounds.min !== undefined) a = Math.max(bounds.min, a);
                    if (bounds.max !== undefined) b = Math.min(bounds.max, b);
                    if (domain.kind !== "float") {
                        a = Math.ceil(a);
                        b = Math.floor(b);
                        if (b <= a) {
                            if (bounds.max !== undefined && a + 1 > bounds.max) a = Math.max(bounds.min ?? -Infinity, bounds.max - 1);
                            b = Math.min(bounds.max ?? Infinity, a + 1);
                        }
                    } else if (b <= a) {
                        const minSpan = Math.max(Number.MIN_VALUE, Math.abs(a) * Number.EPSILON);
                        if (bounds.max !== undefined && a + minSpan > bounds.max) a = Math.max(bounds.min ?? -Infinity, bounds.max - minSpan);
                        b = Math.min(bounds.max ?? Infinity, a + minSpan);
                    }
                }
                setRecordSliceWindow(slice, a, b);
            })} onClear={() => run(() => clearRecordSliceWindow(slice))} />
        <Box css={frame.brushAxis} aria-hidden="true"><Box as="span">{label(horizonMin)}</Box><Box as="span">{label(endLabelValue)}</Box></Box>
        {error !== undefined && <Box css={edit.hintError} role="alert">{error}</Box>}
    </Box>;
}
