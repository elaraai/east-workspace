/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Grid selection slot recipe (east-workspace#1915, B2) — what a grid of rows
 * draws over its cells for its selection and the fill handle's drag, one part
 * under the Sheet and the Record alike (e3-ui-components'
 * `sheet/selection-layer.ts` and `sheet/SelectionLayer.tsx`): the range's outline, the handle on its
 * bottom-right corner, the dashed extent a drag of the handle draws over the
 * cells it will fill, and each of those cells' coming value, muted.
 *
 * Each row draws its own share, in a layer laid over the row as a grid of the
 * row's own columns — its `layer`, which paints nothing of itself and takes
 * no pointer, so the row's paper shows through and its cells hear every
 * press. The layer inherits the row's paper unseen, and a coming value
 * (`preview`) is painted on it, over the cell's own value. The other pieces
 * are grid items over their cells: `edge` and `ring`, the row's share of the
 * selection's outline; `extent`, its share of the drag's dashed extent; and
 * `anchor`, a cell's place with nothing drawn, which carries the handle where
 * no outline does — or the part of the handle the row above spills down onto
 * this one. A piece says which of its box's sides it holds (`data-top`,
 * `data-bottom`, `data-start`, `data-end`): each row draws only those, so the
 * outline reads as one box over every row it spans. A piece over columns held
 * at the grid's start or end sticks with them above their cells
 * (`data-plane`); one over columns that scroll passes under them, as they do.
 *
 * Each item owns the rule under it, and draws what lies there: a lid
 * (`data-lid`) is a piece on that rule — the top side of a box whose first row
 * is the item under, where the look draws on the gridlines, or the top of a
 * square on a top corner, which reaches over that row's top — so it passes
 * under the item's own sticky parts as the rest of the item does. The header's
 * layer (`data-head`) draws its lid only while nothing has scrolled under the
 * header: the frame says what has (`data-scrolled-under`). A piece over the
 * first column that scrolls (`data-first`) holds its start side on the rule
 * of what sticks before it — the lead's track, or the last column held at
 * the start — which the sheet's look draws it over while nothing has scrolled
 * under the frame's start, and under once something has.
 *
 * Two looks (`look`), each its builder's design:
 * - `sheet` — the design system's sheet cell (`parts-sheet-cell.html`): the
 *   edge one 1px ink line over the gridlines around the range — the line left
 *   of its first column, the rule above its first row, its last column's and
 *   last row's own — the extent the same line dashed, the handle an 8px ink
 *   square edged in paper on the edge's corner, 5px in and 3px out, and a
 *   coming value in ink-3. Its anchor's 2px ring stays the cell's own.
 * - `table` — the Record's (east-workspace#1915, the approved mock): its
 *   cells draw no gridlines, so a range is ringed as one cell is, the 3px
 *   focus ring inside its cells; the extent a dashed ink line around the
 *   cells it will fill; the handle on the corner of what it ends, 5px in and
 *   3px out.
 *
 * The extent is dashed by the browser, as a 1px dashed rule is: 3px dashes,
 * the gaps between them fitted to the line's length, so a dash stands on each
 * of its ends. Its top and its bottom are each a piece's own such line. Its
 * sides are each one line the extent's whole length (`sides`), which each
 * row's piece shows its own part of through its overflow, which the browser
 * cuts at whole pixels — never a clip-path, which a row at a fractional place
 * draws soft. The line is placed where the extent begins: the row's top below
 * the extent's first row's (`--grid-selection-from`) and how far the extent's
 * rows reach from there (`--grid-selection-reach`), set where a piece stands,
 * each look saying where its rules put the extent's ends. So the dashes run on
 * down the rows and meet the corners, as one box's would.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

/** How far past a side a ring that carries on beyond it reaches, cut back to the piece: its own side is never drawn. */
const PAST = "-8px";

/**
 * What every piece is: a grid item over its cells, in the layer's one row, seen though the layer is not. Over columns
 * held at an end it sticks with them (where, its style says), above their cells — which stand at 5, above what scrolls.
 * A lid stands on its item's rule, under the layer's foot.
 */
const piece = {
    gridRow: "1",
    position: "relative",
    boxSizing: "border-box",
    minWidth: "0",
    visibility: "visible",
    pointerEvents: "none",
    "&[data-plane=start], &[data-plane=end]": { position: "sticky", zIndex: 6 },
    "&[data-lid]": { alignSelf: "end", height: "1px", marginBottom: "-1px" },
} as const;

/**
 * The sheet's piece over the first column that scrolls, holding its start side on the rule of what sticks before it —
 * the lead's track, or the last column held at the start, which stand at 5: drawn over that rule while nothing has
 * scrolled under the frame's start, and under it once something has, as everything that scrolls passes under what
 * sticks. Only a grid holding no column at its end marks one (`selection-layer.ts`' `first`), so nothing else that
 * sticks stands over what the piece spans.
 */
const FIRST_ON_RULE = {
    "&[data-first]": { zIndex: 6 },
    "[data-scrolled-under~=start] &[data-first]": { zIndex: 4 },
} as const;

export const gridSelectionSlotRecipe = defineSlotRecipe({
    className: "elara-grid-selection",
    slots: ["layer", "edge", "ring", "extent", "sides", "anchor", "handle", "preview"],
    base: {
        /*
         * The row's columns, over the row's padding box: no stacking context of its own, so each piece stacks among the
         * row's cells, and nothing of it painted — its paper the row's, inherited for a preview to paint.
         */
        layer: {
            position: "absolute",
            inset: "0",
            display: "grid",
            gridTemplateRows: "minmax(0, 1fr)",
            pointerEvents: "none",
            visibility: "hidden",
            backgroundColor: "inherit",
            /* The header's lid stands over the body's first row only while nothing has scrolled under the header. */
            "&[data-head]": { "[data-scrolled-under~=top] &": { display: "none" } },
        },
        /*
         * The sheet's edge: the sides a piece holds, in ink — drawn over the piece, never as its border, so the handle it
         * carries stands on its corner as it does on an anchor's or an extent's: a border would take its pixel off the
         * box the handle is placed in, and the square would stand a pixel in from the part of it the row under draws.
         */
        edge: {
            ...piece,
            "&::before": {
                content: '""',
                position: "absolute",
                inset: "0",
                borderStyle: "solid",
                borderColor: "fg",
                borderWidth: "0",
                pointerEvents: "none",
            },
            "&[data-start]::before": { borderLeftWidth: "1px" },
            "&[data-end]::before": { borderRightWidth: "1px" },
            "&[data-top]::before": { borderTopWidth: "1px" },
            "&[data-bottom]::before": { borderBottomWidth: "1px" },
        },
        /*
         * The table's ring: the focus ring, inside the range as inside one cell. Past a side the piece does not hold it
         * reaches on and is cut back to the piece, so only the sides it holds are drawn.
         */
        ring: {
            ...piece,
            "--grid-selection-t": PAST,
            "--grid-selection-r": PAST,
            "--grid-selection-b": PAST,
            "--grid-selection-l": PAST,
            "&[data-top]": { "--grid-selection-t": "0px" },
            "&[data-end]": { "--grid-selection-r": "0px" },
            "&[data-bottom]": { "--grid-selection-b": "0px" },
            "&[data-start]": { "--grid-selection-l": "0px" },
            "&::before": {
                content: '""',
                position: "absolute",
                top: "var(--grid-selection-t)",
                right: "var(--grid-selection-r)",
                bottom: "var(--grid-selection-b)",
                left: "var(--grid-selection-l)",
                boxShadow: "{shadows.focusInset}",
                clipPath: "inset(calc(var(--grid-selection-t) * -1) calc(var(--grid-selection-r) * -1) calc(var(--grid-selection-b) * -1) calc(var(--grid-selection-l) * -1))",
                pointerEvents: "none",
            },
        },
        /*
         * The extent: its top and its bottom where a piece holds them, each a dashed line the piece's width — drawn
         * before what the piece holds, so the handle stands over them. Its sides are its child's (`sides`).
         */
        extent: {
            ...piece,
            "&::before": {
                content: '""',
                position: "absolute",
                inset: "0",
                borderStyle: "dashed",
                borderColor: "fg",
                borderWidth: "0",
                pointerEvents: "none",
            },
            "&[data-top]::before": { borderTopWidth: "1px" },
            "&[data-bottom]::before": { borderBottomWidth: "1px" },
        },
        /*
         * The extent's sides, over its piece and cut to it: down each side the piece holds (`data-start`, `data-end`),
         * one dashed line the extent's whole length, placed where the extent begins — each look says where that is, and
         * how long (`--grid-selection-sides-top`, `--grid-selection-sides-length`) — so each row shows its own part of
         * one line.
         */
        sides: {
            position: "absolute",
            inset: "0",
            overflow: "hidden",
            pointerEvents: "none",
            "&::before": {
                content: '""',
                position: "absolute",
                left: "0",
                right: "0",
                top: "var(--grid-selection-sides-top)",
                height: "var(--grid-selection-sides-length)",
                boxSizing: "border-box",
                borderStyle: "dashed",
                borderColor: "fg",
                borderWidth: "0",
            },
            "&[data-start]::before": { borderLeftWidth: "1px" },
            "&[data-end]::before": { borderRightWidth: "1px" },
        },
        /* A cell's place with nothing drawn: what carries the handle where no outline does. */
        anchor: { ...piece },
        /*
         * The fill handle: an 8px ink square edged in paper on the corner of what it ends — its outline's bottom right,
         * or its top right while a drag goes up — 5px in and 3px out; the part the row above spills onto this one is
         * that row's square's foot, from this row's top, and on a top corner the part over the row's top is drawn by
         * the item over it, from its rule up (`data-over`) — each look says how tall each part is — never the square
         * cut to the row: a clip at a row's fractional place is drawn soft, a grey line across the square where the
         * rows meet and another under it. Only a fine pointer has one.
         */
        handle: {
            position: "absolute",
            right: "-3px",
            bottom: "-3px",
            width: "8px",
            height: "8px",
            boxSizing: "border-box",
            background: "fg",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "bg.surface",
            cursor: "crosshair",
            pointerEvents: "auto",
            touchAction: "none",
            visibility: "visible",
            /* A part of the square: the spill, and on a top corner the part in its own row, each from the row's top
             * down, open at its top; the part over a row's top from the rule it stands on up, open at its foot. */
            "&[data-spill], &[data-up]": { top: "0", bottom: "auto", borderTopWidth: "0" },
            "&[data-over]": { top: "auto", bottom: "0", borderBottomWidth: "0" },
            _coarse: { display: "none" },
        },
        /*
         * A target cell's coming value, over the cell's own: painted on the row's paper, in the cell's own typeface as
         * its host draws the value, its every mark in the muted ink, with no fill and no shadow of its own — a chip
         * keeps its outline and words, a box its edge and tick. Every look of the value's own is overruled here,
         * whatever its recipe: the preview is a still picture, and nothing in it is pressed. Its own child is the
         * host's cell box, at the cell's padding and alignment, whose edges — a sheet's gridlines — the cell beneath
         * draws: it draws none of them, so its value stands where the cell's own does.
         */
        preview: {
            ...piece,
            display: "grid",
            overflow: "hidden",
            backgroundColor: "inherit",
            color: "fg.muted",
            "& *, & *::before, & *::after": {
                color: "inherit !important",
                backgroundColor: "transparent !important",
                backgroundImage: "none !important",
                borderColor: "currentColor !important",
                boxShadow: "none !important",
            },
            "& > *": { borderWidth: "0 !important" },
        },
    },
    variants: {
        look: {
            sheet: {
                /* On the gridlines: the line left of the first column, every row's own rule — and the rule above the
                 * first row, the item over it's own, where it draws the top side as a lid. */
                edge: {
                    zIndex: 4,
                    marginBottom: "-1px",
                    "&[data-start]": { marginLeft: "-1px" },
                    ...FIRST_ON_RULE,
                },
                ring: { zIndex: 4 },
                extent: {
                    zIndex: 4,
                    marginBottom: "-1px",
                    "&[data-start]": { marginLeft: "-1px" },
                    ...FIRST_ON_RULE,
                },
                /* The extent stands on the gridlines: from the rule above its first row — its lid, drawn by the item over
                 * it, which takes the corners — to its last row's own rule. */
                sides: {
                    "--grid-selection-sides-top": "calc(-1px - var(--grid-selection-from))",
                    "--grid-selection-sides-length": "calc(var(--grid-selection-reach) + 1px)",
                },
                anchor: {
                    zIndex: 4,
                    marginBottom: "-1px",
                    "&[data-start]": { marginLeft: "-1px" },
                },
                /* The row above spills 3px onto this one: its pieces stand on the gridline under it, so the 3px its square
                 * reaches past them are all this row's. A square on a top corner is the mirror: 4px of it in its row, the
                 * gridline over the row and the 3px above that the item over it's, from its lid. */
                handle: {
                    "&[data-spill]": { height: "3px" },
                    "&[data-up]": { height: "4px" },
                    "&[data-over]": { height: "4px" },
                },
                /* Under the cell's own gridline. */
                preview: { zIndex: 3, marginRight: "1px" },
            },
            table: {
                /* Inside the cells: over the rule between two rows of the range, never over its last row's. */
                edge: { zIndex: 3, "&:not([data-bottom])": { marginBottom: "-1px" } },
                ring: { zIndex: 3, "&:not([data-bottom])": { marginBottom: "-1px" } },
                extent: { zIndex: 3, "&:not([data-bottom])": { marginBottom: "-1px" } },
                /* The extent stands inside its rows' rules: from its first row's top to where its last row's rule begins. */
                sides: {
                    "--grid-selection-sides-top": "calc(var(--grid-selection-from) * -1)",
                    "--grid-selection-sides-length": "calc(var(--grid-selection-reach) - 1px)",
                },
                anchor: { zIndex: 4, "&:not([data-bottom])": { marginBottom: "-1px" } },
                /* The row above spills 2px onto this one: its square ends 3px under its last cell, the rule between. A square
                 * on a top corner is the mirror: 5px of it in its row, and the rule over the row and the 2px above that the
                 * item over it's, from its lid. */
                handle: {
                    "&[data-spill]": { height: "2px" },
                    "&[data-up]": { height: "5px" },
                    "&[data-over]": { height: "3px" },
                },
                preview: { zIndex: 2 },
            },
        },
    },
    defaultVariants: { look: "sheet" },
});
