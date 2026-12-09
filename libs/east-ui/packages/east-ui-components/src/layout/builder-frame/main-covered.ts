/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Whether a {@link BuilderFrame}'s main is covered by a pane taken to the
 * frame's whole body (`BuilderFrameDock.whole`): main is inert under it, seen
 * by no one, and may be squeezed to any width as the other pane opens beside
 * it. `BuilderFrame` says so to what main holds, so a part of main that reads
 * its own width to decide what it shows — a grid's held columns — keeps to
 * what it read while it was seen. `false` outside a frame's main, and on a
 * phone's frame, which has no whole body.
 *
 * @packageDocumentation
 */

import { createContext } from "react";

/** `true` while the frame's main is covered by a pane taken to the whole body; `false` while it is seen, and outside a frame's main. */
export const FrameMainCovered = createContext(false);
