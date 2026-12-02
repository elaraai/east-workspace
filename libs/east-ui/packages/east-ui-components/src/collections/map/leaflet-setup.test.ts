/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the Map's engine tells Leaflet of a viewer who asks for less motion
 * ({@link ./leaflet-setup}). That the engine makes its map so is held in a
 * browser, where Leaflet animates at all: the showcase's
 * `reduced-motion.spec.ts`.
 */

import { describe, it, expect } from "vitest";
import { motionOptions } from "./leaflet-setup";

describe("motionOptions", () => {
    it("leaves Leaflet's own animations on, as it has them unless told", () => {
        expect(motionOptions(false)).toEqual({ zoomAnimation: true, fadeAnimation: true });
    });

    it("turns them off for a viewer who asks for less motion: no zoom then waits on a transition's end", () => {
        expect(motionOptions(true)).toEqual({ zoomAnimation: false, fadeAnimation: false });
    });
});
