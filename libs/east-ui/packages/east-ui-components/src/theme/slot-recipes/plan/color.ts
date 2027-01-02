/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An event's box while Colour by is on (east-workspace#2172): a run's bar, a
 * tile and a chip, each of which IS the data, so the box itself takes the
 * colour. How sure its job is stays in its form, a state's own, and in how
 * strong the colour is:
 *
 * | State | A value | A number's step |
 * |---|---|---|
 * | In progress, actual | 48% of its colour in the paper | The step's fill, no line |
 * | Confirmed | 32%, its solid line in the colour | The fill, a strip of paper, its line in `brandPressed` |
 * | Proposed | 12%, its dashed line in the colour | As confirmed, the line dashed |
 * | Estimated | No fill, its dashed line in the colour | As proposed |
 *
 * A step of an app's own colours has a value's lines, in the full colour. The
 * marks it reads are the theme's (`../../item-color.ts`), and so are its fills
 * and the ink of its words.
 *
 * An event a state fills — unsaved, removed, rejected — keeps that fill
 * (`held`), and a swatch before its label shows the colour
 * ({@link planHeldSwatch}).
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";
import { CONFLICT_RING } from "../../conflict-ring.js";
import { ITEM_DIM, ITEM_SHARE, ITEM_STEP_FILL, itemStrongFill } from "../../item-color.js";
import { PLAN_OVERLAP_RING } from "./focus.js";
import { PLAN_STATUS_RING } from "./status.js";

// `satisfies`, not an annotation, as the rings of `focus.ts` are.

/** The room a swatch takes before a label: its 9px, and the 4px between them. */
export const PLAN_SWATCH_ROOM = "13px";

/** The lines a confirmed box draws inside its edge, as its colour gives them: the recipe's own property, so not a `--plan-…` name. */
const LINE_RING = "--item-ring";

/** A box drawn in a colour, as a rule's condition that adds no weight: one its state fills keeps its state's line. */
const COLORED = ":where([data-item-color=value], [data-item-color=step])";

/** A box whose job is not settled, its line a dashed border, as a condition that adds no weight. */
const DASHED = ":where([data-state='prop'], [data-state='estimated'])";

/** A box with the room for a strip of paper inside its line, as a condition that adds no weight: a context strip's 7px and
 *  a narrow bar's few give theirs to the fill. */
const ROOMY = ":where(:not([data-ctx], [data-narrow]))";

/** A confirmed box with a line in its colour: as strong as the strongest of the rings it is written after. */
const CONFIRMED = `&[data-item-line][data-state='appr']${COLORED}`;

/** A share of a value's colour, and the ink of the words on it. */
const valued = (share: number) => itemStrongFill(share)["&[data-item-color=value]"];

/** A strip of the paper the box stands on, inside its edge. */
const paper = (width: string) => `inset 0 0 0 ${width} var(--item-paper, {colors.bg.surface})`;

/**
 * What a box draws of its colour, by its state (see the module docs).
 *
 * Spread AFTER the lifecycle states, and a tile's look in progress, whose
 * fills and lines it takes the place of; BEFORE the drafted look, the rings,
 * the strip's rule, the selection and the focus. A confirmed box's line is
 * {@link planElementColorRings}'s, in the property this sets.
 *
 * @param line - How wide the box's confirmed line is
 * @returns The `data-item-color` and `data-item-line` rules, and how it dims
 */
export function planElementColor(line: "1px" | "1.5px") {
    const solid = `inset 0 0 0 ${line} var(--item-line)`;
    return {
        "&[data-item-color=value]:where([data-state='obs'])": valued(ITEM_SHARE.strong),
        "&[data-item-color=value]:where([data-state='appr'])": valued(ITEM_SHARE.cell),
        "&[data-item-color=value]:where([data-state='prop'])": valued(ITEM_SHARE.light),
        ...ITEM_STEP_FILL,
        [`&[data-item-line]${COLORED}${DASHED}`]: { borderColor: "var(--item-line)" },
        // The heat ramp's line, and orange and blue's around a middle, is the brand's whatever the step: a strip of paper
        // keeps it off the fill. An estimate's is a proposal's there.
        [`&[data-item-line=brand]${COLORED}${DASHED}`]: { borderWidth: "1.5px", "--state-edge": "1.5px", backgroundClip: "padding-box" },
        [`&[data-item-line=brand]${COLORED}${DASHED}${ROOMY}`]: { boxShadow: paper("1.5px") },
        "&[data-item-line]": { [LINE_RING]: solid },
        [`&[data-item-line=brand]${ROOMY}`]: { [LINE_RING]: `${solid}, ${paper(`calc(2 * ${line})`)}` },
        ...ITEM_DIM,
    } satisfies SystemStyleObject;
}

/** A confirmed box's line in its colour. */
const RING = `var(${LINE_RING})`;

/**
 * A confirmed box's line in its colour, alone and inside each ring that rides
 * over it, as the box draws them with no colour (`status.ts`): its status's,
 * an overlap's — a danger status keeping its own — and a conflict's.
 *
 * Spread AFTER `planElementConflicts`, every rule as strong as the others, so
 * their order decides; BEFORE the refused edit's.
 */
export const planElementColorRings = {
    [CONFIRMED]: { boxShadow: RING },
    [`${CONFIRMED}:where([data-tone])`]: { boxShadow: `${RING}, ${PLAN_STATUS_RING}` },
    [`${CONFIRMED}:where([data-overlap])`]: { boxShadow: `${RING}, ${PLAN_OVERLAP_RING}` },
    [`${CONFIRMED}:where([data-overlap][data-tone='danger'])`]: { boxShadow: `${RING}, ${PLAN_STATUS_RING}` },
    [`${CONFIRMED}:where(:is([data-conflict], [data-bounds]))`]: { boxShadow: `${RING}, ${CONFLICT_RING}` },
} satisfies SystemStyleObject;

/**
 * The swatch before the label of a box its state fills: on the box's line, and
 * drawn whole or not at all — never in a strip, whose marks carry no parts.
 *
 * @param place - What its box's layout does not give it: its place on the line, and when there is no room for it
 * @returns The swatch's rules, for the box that holds it
 */
export function planHeldSwatch<T extends SystemStyleObject>(place: T) {
    return {
        "& > [data-item-swatch]": place,
        "&[data-ctx] > [data-item-swatch]": { display: "none" },
    } satisfies SystemStyleObject;
}

/** No room for a swatch whole, in a box that is a size container. */
export const PLAN_NO_SWATCH = { "@container (width < 9px)": { display: "none" } } satisfies SystemStyleObject;
