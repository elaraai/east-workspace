/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a count of the window's events is within, while a choice narrows the
 * canvas's rows (#1710).
 *
 * The rail counts each source holding the window over the window, and the
 * footer the events in it. Neither follows a choice among the rows, which
 * narrows the `rows` source alone: beside `1 of 40 halls`, `154,856 of
 * 10,000,000 events` reads as those halls' own. So while a choice narrows the
 * rows, each count says what it is within — `154,856 events in these dates` —
 * and claims nothing of the rows.
 */

import { recordSliceChosen } from "@elaraai/east-ui/internal";
import { useSliceReactivity } from "@elaraai/east-ui-components";
import { usePlanWords } from "../words.js";
import type { PlanChrome } from "../root/chrome.js";

/**
 * The phrase a count of the window's events says it is within — `in these
 * dates`, `in this range` — while a choice narrows the canvas's rows. Read
 * again as the rows' choices move.
 *
 * @param chrome - What the canvas's chrome is drawn from; `undefined` with no window
 * @returns The phrase; `undefined` while no choice narrows the rows, where each count reads as it is
 */
export function usePlanCountWithin(chrome: PlanChrome | undefined): string | undefined {
    const words = usePlanWords();
    const rowsPart = chrome?.rowsPart;
    useSliceReactivity(rowsPart?.key);
    if (chrome === undefined || rowsPart === undefined || !recordSliceChosen(rowsPart)) return undefined;
    return words.m.countWithin({ axis: chrome.scale.kind });
}
