/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where floating hints originating in `main` — a chart's hover or tap tooltip
 * — draw inside a {@link BuilderFrame}: an overlay layer inside `main`'s own
 * stacking context, above sticky headers in `main` and under `main`'s scrim,
 * overlay panes, phone drawers, the toolbar and body-level popovers. Outside a
 * frame's `main` this is `null`, and tooltips portal to `document.body` as
 * before.
 *
 * @packageDocumentation
 */

import { createContext } from "react";

/** `BuilderFrame`'s `main` floating-hint layer, or `null` outside a frame's `main`. */
export const FrameMainLayer = createContext<HTMLElement | null>(null);
