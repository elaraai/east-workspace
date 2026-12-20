/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where the keyboard goes as a form opens in the Sheet (K5): its first field,
 * the value there selected, so what is typed replaces it. A form's popover is
 * mounted open, and a popover gives the focus only as it turns from closed to
 * open, so an action's form, a calculator and a variant's struct form each
 * take the focus here — two frames on, once the control that opened it has
 * let it go. A form drawn in flow takes it the same way where its host asks.
 *
 * @packageDocumentation
 */

import { useEffect, type RefObject } from "react";
import { FIRST_CONTROL } from "./form-check.js";

/**
 * The focus into a form's first control as it opens, its value selected.
 *
 * @param body - The element the form is drawn in
 * @param open - Whether the form is open. Text names what it is open on — a variant's case — and the focus goes to
 * the first control again as that changes
 */
export function useFirstControlFocus(body: RefObject<HTMLElement | null>, open: boolean | string): void {
    useEffect(() => {
        if (open === false) return undefined;
        let second = 0;
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => {
                // A date's first segment is its control (F1 of the hand retest).
                const field = body.current?.querySelector<HTMLElement>(FIRST_CONTROL);
                field?.focus({ preventScroll: true });
                if (field instanceof HTMLInputElement) field.select();
            });
        });
        return () => {
            cancelAnimationFrame(first);
            cancelAnimationFrame(second);
        };
    }, [body, open]);
}
