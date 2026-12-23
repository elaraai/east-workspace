/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Cell field slot recipe — a number typed where it is drawn (#1436, #1438): over
 * a Plan's table cell, and over a bin of an Allocation's bar. The common number
 * field over the cell's column at its height, the brand ring its chrome — the
 * neg ring while its text is refused — its text in the table's numerals, and
 * why its text was refused under it, or over it where what is under is out of
 * sight (`data-above`), and back from its end where what is after it is
 * (`data-end`). The renderer sets its left and its width.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { fieldInRingedControl } from "../field-chrome.js";

export const cellFieldSlotRecipe = defineSlotRecipe({
    className: "elara-cell-field",
    slots: ["root", "field", "input", "refusal"],
    base: {
        root: {
            position: "absolute",
            top: 0,
            bottom: 0,
            zIndex: 10,
            display: "flex",
            alignItems: "center",
            boxSizing: "border-box",
            paddingX: "2px",
            borderRadius: "2px",
            background: "bg.surface",
            boxShadow: "inset 0 0 0 2px {colors.brand.solid}",
            "&[data-invalid]": { boxShadow: "inset 0 0 0 2px {colors.status.neg}" },
            // Below 480px of main it opens in a popover anchored to its cell (#1438): a field of its own at a row's height.
            "&[data-popover]": { position: "relative", height: "32px", width: "100%" },
            "&[data-popover] input": { fontSize: "13px", _coarse: { fontSize: "16px" } },
        },
        // The common number field inside the ring: no border, no focus ring of its own.
        field: {
            flex: "1",
            minWidth: "0",
            height: "100%",
            borderWidth: "0",
            borderRadius: "0",
            boxShadow: "none",
            background: "transparent",
            _focusWithin: { boxShadow: "none", borderColor: "transparent" },
            _hover: { borderColor: "transparent" },
        },
        input: {
            ...fieldInRingedControl,
            width: "100%",
            height: "100%",
            minWidth: "0",
            padding: "0",
            border: "none",
            outline: "none",
            background: "transparent",
            textAlign: "center",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "medium",
            color: "fg",
            // A phone zooms into type under 16 px.
            _coarse: { fontSize: "16px" },
        },
        // Why its text was refused: on the surface, in the neg tone.
        refusal: {
            position: "absolute",
            top: "100%",
            left: 0,
            marginTop: "2px",
            paddingX: "6px",
            paddingY: "2px",
            borderRadius: "2px",
            background: "bg.surface",
            boxShadow: "sm",
            whiteSpace: "nowrap",
            fontSize: "11px",
            color: "{colors.status.neg}",
            "[data-above] > &": { top: "auto", bottom: "100%", marginTop: 0, marginBottom: "2px" },
            "[data-end] > &": { left: "auto", right: 0 },
        },
    },
});
