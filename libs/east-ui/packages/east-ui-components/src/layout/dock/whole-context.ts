/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The step back of a pane taken to its host's whole body (a hand test, 8 Dec
 * 2026): `DockPane` hands what it holds, while it lies over its host's main,
 * the way back to its width — the one its collapse takes there — so a part
 * that sends the viewer to what the pane covers steps it back first: Details'
 * Edit in sheet, whose cell lies in the grid under it.
 *
 * @packageDocumentation
 */

import { createContext } from "react";

/** A pane as what it holds steps it back from its host's whole body: one object for the pane's life. */
export interface DockWholeStep {
    /**
     * Steps the pane back to its width where it lies over its host's main, as its collapse does there — the viewer's
     * doing — and leaves the focus where it is; at its width, or in a pane that offers no whole body, does nothing.
     */
    readonly restore: () => void;
}

/** The step back of the pane a part is drawn in; `undefined` outside a `DockPane`. */
export const DockWhole = createContext<DockWholeStep | undefined>(undefined);
