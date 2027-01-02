/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** An author's accent colour, as a part wears it. */
export interface Accent {
    /** The colour of its edge, all round. */
    readonly edge: string;
    /** A 6% wash of it, for its ground. */
    readonly wash: string;
}

/** The opacity a token may carry, `brand.solid/40`, in braces or not. */
const OPACITY = /\/[\d.]+%?(?=\}?$)/;

/**
 * What a part draws for the accent its author gave it: an edge all round and a
 * 6% wash, as the Banner says its tone, never a stripe down one side.
 *
 * @param color - A colour token, with an opacity of its own or not, or any CSS colour
 * @returns The edge and the wash; `undefined` for no accent, which a transparent one is too
 *
 * @example
 * ```ts
 * accentOf("status.warn"); // { edge: "status.warn", wash: "status.warn/6" }
 * ```
 */
export function accentOf(color: string | undefined): Accent | undefined {
    const edge = color?.trim() ?? "";
    if (edge === "" || edge === "transparent") return undefined;
    // A CSS function may hold a slash of its own, so it is mixed as it stands.
    return { edge, wash: edge.includes("(") ? `color-mix(in srgb, ${edge} 6%, transparent)` : `${edge.replace(OPACITY, "")}/6` };
}
