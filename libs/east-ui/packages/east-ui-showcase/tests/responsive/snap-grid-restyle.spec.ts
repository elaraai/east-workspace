/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Nothing restyled by the step to rows and columns (#1962 section 6, #1968 item 8): each slot section 6 lists as
 * unchanged — the handles, the tile's badge, bar and actions, the drag's ghost, every drop line and its rule and "+"
 * badge, the selection bar, the page head, the grid chip and the selected tile's outline — computes the colour, border,
 * radius, shadow and type it computed before, in both themes.
 *
 * The values below were measured on the build before the layout change (commit `4ce22bec1`), in Studio's
 * `studioContent` builder as the showcase's column lays it out, each part in the state that shows it. A drop between
 * two rows drew its own line there (`gapLine`); the new canvas draws the line across (`stackLine`) at that drop, and is
 * held to the values `gapLine` had. Words that changed (the chip's) are not compared.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { openEntry, type Box } from "./snap-grid-measure";

/** A part's recorded values: a property's value in both themes, or `[light, dark]`. */
interface Recorded {
    readonly state: string;
    readonly part: string;
    readonly values: Readonly<Record<string, string | readonly [string, string]>>;
}

// Measured on the build before the layout change (commit 4ce22bec1).
const RECORDED: readonly Recorded[] = [
    {
        state: "selected", part: "tile",
        values: {
            "outline-width": "1px", "outline-style": "solid", "outline-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "outline-offset": "4px",
            "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "handle top-left",
        values: {
            "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-image": "none", "border-top-width": "1px",
            "border-top-style": "solid", "border-top-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-right-width": "1px",
            "border-right-style": "solid", "border-right-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-left-width": "1px",
            "border-left-style": "solid", "border-left-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-top-left-radius": "2px",
            "border-top-right-radius": "2px", "border-bottom-right-radius": "2px", "border-bottom-left-radius": "2px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "handle top-right",
        values: {
            "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-image": "none", "border-top-width": "1px",
            "border-top-style": "solid", "border-top-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-right-width": "1px",
            "border-right-style": "solid", "border-right-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-left-width": "1px",
            "border-left-style": "solid", "border-left-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-top-left-radius": "2px",
            "border-top-right-radius": "2px", "border-bottom-right-radius": "2px", "border-bottom-left-radius": "2px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "handle bottom-left",
        values: {
            "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-image": "none", "border-top-width": "1px",
            "border-top-style": "solid", "border-top-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-right-width": "1px",
            "border-right-style": "solid", "border-right-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-left-width": "1px",
            "border-left-style": "solid", "border-left-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-top-left-radius": "2px",
            "border-top-right-radius": "2px", "border-bottom-right-radius": "2px", "border-bottom-left-radius": "2px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "handle both",
        values: {
            "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-image": "none", "border-top-width": "1px",
            "border-top-style": "solid", "border-top-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-right-width": "1px",
            "border-right-style": "solid", "border-right-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-left-width": "1px",
            "border-left-style": "solid", "border-left-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-top-left-radius": "2px",
            "border-top-right-radius": "2px", "border-bottom-right-radius": "2px", "border-bottom-left-radius": "2px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "handle span",
        values: {
            "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-image": "none", "border-top-width": "1px",
            "border-top-style": "solid", "border-top-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-right-width": "1px",
            "border-right-style": "solid", "border-right-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-left-width": "1px",
            "border-left-style": "solid", "border-left-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-top-left-radius": "4px",
            "border-top-right-radius": "4px", "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "handle height",
        values: {
            "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-image": "none", "border-top-width": "1px",
            "border-top-style": "solid", "border-top-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-right-width": "1px",
            "border-right-style": "solid", "border-right-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-left-width": "1px",
            "border-left-style": "solid", "border-left-color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "border-top-left-radius": "4px",
            "border-top-right-radius": "4px", "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "tileBadge",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(17, 27, 34)"], "background-color": ["rgb(17, 27, 34)", "rgb(255, 255, 255)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Chivo Mono Variable\", \"Chivo Mono\", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace",
            "font-size": "10px", "font-weight": "600", "letter-spacing": "normal", "line-height": "18px", "text-transform": "none",
        },
    },
    {
        state: "selected", part: "tileBar",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "tileAction (Duplicate)",
        values: {
            "color": ["rgb(74, 95, 95)", "rgb(174, 195, 195)"], "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"],
            "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-right-width": "1px", "border-right-style": "solid",
            "border-right-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-bottom-width": "1px", "border-bottom-style": "solid",
            "border-bottom-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-left-width": "1px", "border-left-style": "solid",
            "border-left-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-top-left-radius": "4px", "border-top-right-radius": "4px",
            "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px", "box-shadow": "none", "font-size": "10px",
        },
    },
    {
        state: "selected", part: "tileAction[data-danger] (Remove)",
        values: {
            "color": ["rgb(74, 95, 95)", "rgb(174, 195, 195)"], "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"],
            "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-right-width": "1px", "border-right-style": "solid",
            "border-right-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-bottom-width": "1px", "border-bottom-style": "solid",
            "border-bottom-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-left-width": "1px", "border-left-style": "solid",
            "border-left-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-top-left-radius": "4px", "border-top-right-radius": "4px",
            "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px", "box-shadow": "none", "font-size": "10px",
        },
    },
    {
        state: "selected", part: "tileAction hovered (Duplicate)",
        values: {
            "color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "background-color": ["rgb(241, 245, 245)", "rgb(46, 63, 63)"],
            "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-right-width": "1px", "border-right-style": "solid",
            "border-right-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-bottom-width": "1px", "border-bottom-style": "solid",
            "border-bottom-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-left-width": "1px", "border-left-style": "solid",
            "border-left-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-top-left-radius": "4px", "border-top-right-radius": "4px",
            "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px", "box-shadow": "none", "font-size": "10px",
        },
    },
    {
        state: "selected", part: "tileAction[data-danger] hovered (Remove)",
        values: {
            "color": ["rgb(169, 76, 62)", "rgb(235, 155, 140)"], "background-color": ["rgb(241, 245, 245)", "rgb(46, 63, 63)"],
            "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-right-width": "1px", "border-right-style": "solid",
            "border-right-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-bottom-width": "1px", "border-bottom-style": "solid",
            "border-bottom-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-left-width": "1px", "border-left-style": "solid",
            "border-left-color": ["rgb(203, 213, 213)", "rgb(74, 95, 95)"], "border-top-left-radius": "4px", "border-top-right-radius": "4px",
            "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px", "box-shadow": "none", "font-size": "10px",
        },
    },
    {
        state: "selected", part: "selectionBar with a selection",
        values: {
            "background-color": ["rgb(248, 250, 250)", "rgb(37, 51, 51)"], "background-image": "none", "border-top-width": "0px",
            "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"], "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px",
            "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "selected", part: "selectionIcon",
        values: {
            "color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "background-color": ["rgb(232, 246, 247)", "rgb(31, 54, 61)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "10.5px", "font-weight": "400", "letter-spacing": "normal", "line-height": "15.75px", "text-transform": "none",
        },
    },
    {
        state: "selected", part: "selectionName",
        values: {
            "color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "background-color": "rgba(0, 0, 0, 0)", "background-image": "none",
            "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "13px", "font-weight": "600", "letter-spacing": "normal", "line-height": "19.5px", "text-transform": "none",
        },
    },
    {
        state: "selected", part: "selectionMeta",
        values: {
            "color": ["rgb(93, 113, 113)", "rgb(150, 172, 172)"], "background-color": "rgba(0, 0, 0, 0)", "background-image": "none",
            "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "font-family": "\"Chivo Mono Variable\", \"Chivo Mono\", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace",
            "font-size": "10.5px", "font-weight": "400", "letter-spacing": "normal", "line-height": "15.75px", "text-transform": "none",
        },
    },
    {
        state: "rest", part: "selectionBar at rest",
        values: {
            "background-color": ["rgb(248, 250, 250)", "rgb(37, 51, 51)"], "background-image": "none", "border-top-width": "0px",
            "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"], "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px",
            "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "rest", part: "selectionEmpty",
        values: {
            "color": ["rgb(93, 113, 113)", "rgb(150, 172, 172)"], "background-color": "rgba(0, 0, 0, 0)", "background-image": "none",
            "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "font-family": "\"Chivo Mono Variable\", \"Chivo Mono\", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace",
            "font-size": "9.5px", "font-weight": "600", "letter-spacing": "1.33px", "line-height": "14.25px", "text-transform": "uppercase",
        },
    },
    {
        state: "rest", part: "selectionHint",
        values: {
            "color": ["rgb(93, 113, 113)", "rgb(150, 172, 172)"], "background-color": "rgba(0, 0, 0, 0)", "background-image": "none",
            "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "12.5px", "font-weight": "400", "letter-spacing": "normal", "line-height": "18.75px", "text-transform": "none",
        },
    },
    {
        state: "rest", part: "pageHead",
        values: {
            "background-color": ["rgb(248, 250, 250)", "rgb(37, 51, 51)"], "background-image": "none", "border-top-width": "0px",
            "border-top-style": "solid", "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "1px",
            "border-bottom-style": "solid", "border-bottom-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"], "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px",
            "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "toolbar", part: "chip",
        values: {
            "color": ["rgb(74, 95, 95)", "rgb(174, 195, 195)"], "background-color": "rgba(0, 0, 0, 0)", "background-image": "none",
            "border-top-width": "1px", "border-top-style": "solid", "border-top-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"],
            "border-right-width": "1px", "border-right-style": "solid", "border-right-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"],
            "border-bottom-width": "1px", "border-bottom-style": "solid", "border-bottom-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"],
            "border-left-width": "1px", "border-left-style": "solid", "border-left-color": ["rgb(226, 232, 232)", "rgb(55, 72, 72)"],
            "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px", "border-bottom-left-radius": "4px",
            "box-shadow": "none",
            "font-family": "\"Chivo Mono Variable\", \"Chivo Mono\", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace",
            "font-size": "9.5px", "font-weight": "600", "letter-spacing": "1.14px", "line-height": "18px", "text-transform": "uppercase",
        },
    },
    {
        state: "drag-insertBefore", part: "ghost",
        values: {
            "color": ["rgb(17, 27, 34)", "rgb(241, 245, 245)"], "background-color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"],
            "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-right-width": "1px", "border-right-style": "solid",
            "border-right-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-bottom-width": "1px", "border-bottom-style": "solid",
            "border-bottom-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-left-width": "1px", "border-left-style": "solid",
            "border-left-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-top-left-radius": "6px", "border-top-right-radius": "6px",
            "border-bottom-right-radius": "6px", "border-bottom-left-radius": "6px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "13px", "font-weight": "600", "letter-spacing": "normal", "line-height": "30px", "text-transform": "none",
        },
    },
    {
        state: "drag-insertBefore", part: "insertBefore",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "drag-insertBefore", part: "rule (in insertBefore)",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "1px", "border-left-style": "solid", "border-left-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "box-shadow": "none",
        },
    },
    {
        state: "drag-insertBefore", part: "badge (in insertBefore)",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "9px", "font-weight": "400", "letter-spacing": "normal", "line-height": "13.5px", "text-transform": "none",
        },
    },
    {
        state: "drag-insertAfter", part: "insertAfter",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "drag-insertAfter", part: "rule (in insertAfter)",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "1px", "border-left-style": "solid", "border-left-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "box-shadow": "none",
        },
    },
    {
        state: "drag-insertAfter", part: "badge (in insertAfter)",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "9px", "font-weight": "400", "letter-spacing": "normal", "line-height": "13.5px", "text-transform": "none",
        },
    },
    {
        state: "drag-edgeBefore", part: "edgeBefore",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "drag-edgeBefore", part: "rule (in edgeBefore)",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "box-shadow": "none",
        },
    },
    {
        state: "drag-edgeBefore", part: "badge (in edgeBefore)",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "9px", "font-weight": "400", "letter-spacing": "normal", "line-height": "13.5px", "text-transform": "none",
        },
    },
    {
        state: "drag-edgeAfter", part: "edgeAfter",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "drag-edgeAfter", part: "rule (in edgeAfter)",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "box-shadow": "none",
        },
    },
    {
        state: "drag-edgeAfter", part: "badge (in edgeAfter)",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "9px", "font-weight": "400", "letter-spacing": "normal", "line-height": "13.5px", "text-transform": "none",
        },
    },
    {
        state: "drag-stackLine", part: "stackLine",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "drag-stackLine", part: "rule (in stackLine)",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "box-shadow": "none",
        },
    },
    {
        state: "drag-stackLine", part: "badge (in stackLine)",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "9px", "font-weight": "400", "letter-spacing": "normal", "line-height": "13.5px", "text-transform": "none",
        },
    },
    {
        state: "drag-gapLine", part: "gapLine",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "0px", "border-top-style": "solid",
            "border-right-width": "0px", "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid",
            "border-left-width": "0px", "border-left-style": "solid", "border-top-left-radius": "0px", "border-top-right-radius": "0px",
            "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px", "box-shadow": "none",
        },
    },
    {
        state: "drag-gapLine", part: "rule (in gapLine)",
        values: {
            "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "border-top-width": "1px", "border-top-style": "solid",
            "border-top-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"], "border-right-width": "0px", "border-right-style": "solid",
            "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px", "border-left-style": "solid",
            "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
            "box-shadow": "none",
        },
    },
    {
        state: "drag-gapLine", part: "badge (in gapLine)",
        values: {
            "color": ["rgb(255, 255, 255)", "rgb(26, 38, 38)"], "background-color": ["rgb(58, 119, 128)", "rgb(101, 178, 189)"],
            "background-image": "none", "border-top-width": "0px", "border-top-style": "solid", "border-right-width": "0px",
            "border-right-style": "solid", "border-bottom-width": "0px", "border-bottom-style": "solid", "border-left-width": "0px",
            "border-left-style": "solid", "border-top-left-radius": "4px", "border-top-right-radius": "4px", "border-bottom-right-radius": "4px",
            "border-bottom-left-radius": "4px", "box-shadow": "none",
            "font-family": "\"Inter Tight Variable\", \"Inter Tight\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
            "font-size": "9px", "font-weight": "400", "letter-spacing": "normal", "line-height": "13.5px", "text-transform": "none",
        },
    },
];

/** Where each recorded part is on the new canvas, by its state: a selector in the example's entry, or in the document where `global`; a trailing `@n` is the n-th match. */
const WHERE: Readonly<Record<string, { readonly sel: string; readonly global?: boolean; readonly hover?: string }>> = {
    "tile": { sel: "[data-snap-grid-tile][data-selected]" },
    "handle top-left": { sel: '[data-snap-grid-tile][data-selected] > [data-handle="top-left"]' },
    "handle top-right": { sel: '[data-snap-grid-tile][data-selected] > [data-handle="top-right"]' },
    "handle bottom-left": { sel: '[data-snap-grid-tile][data-selected] > [data-handle="bottom-left"]' },
    "handle both": { sel: '[data-snap-grid-tile][data-selected] > [data-handle="both"]' },
    "handle span": { sel: '[data-snap-grid-tile][data-selected] > [data-handle="span"]' },
    "handle height": { sel: '[data-snap-grid-tile][data-selected] > [data-handle="height"]' },
    "tileBadge": { sel: "[data-snap-grid-tile][data-selected] > [data-snap-grid-badge]" },
    "tileBar": { sel: "[data-snap-grid-tile-bar]" },
    "tileAction (Duplicate)": { sel: "[data-snap-grid-duplicate]" },
    "tileAction[data-danger] (Remove)": { sel: "[data-snap-grid-remove]" },
    "tileAction hovered (Duplicate)": { sel: "[data-snap-grid-duplicate]", hover: "[data-snap-grid-duplicate]" },
    "tileAction[data-danger] hovered (Remove)": { sel: "[data-snap-grid-remove]", hover: "[data-snap-grid-remove]" },
    "selectionBar with a selection": { sel: "[data-snap-grid-selection]" },
    "selectionIcon": { sel: "[data-snap-grid-selection] > span@0" },
    "selectionName": { sel: "[data-snap-grid-selection] > span@1" },
    "selectionMeta": { sel: "[data-snap-grid-selection] > span@2" },
    "selectionBar at rest": { sel: "[data-snap-grid-selection]" },
    "selectionEmpty": { sel: "[data-snap-grid-selection] > span:nth-of-type(1)" },
    "selectionHint": { sel: "[data-snap-grid-selection] > span:nth-of-type(2)" },
    "pageHead": { sel: "[data-snap-grid-head]" },
    "chip": { sel: "[data-snap-grid-chip]" },
    "ghost": { sel: "[data-drag-ghost] > *", global: true },
};

/** A drop line's three parts: the line, its first rule and its badge. */
function lineWhere(line: string): Record<string, string> {
    const at = /@(\d+)$/.exec(line);
    const bare = at === null ? line : line.slice(0, at.index);
    const n = at === null ? 0 : Number(at[1]);
    return { line, rule: `${bare} > span@${3 * n}`, badge: `${bare} > span@${3 * n + 1}` };
}

/** Reads a part's computed style, its first match (or the `@n`-th), in the entry or the document. */
function readStyle(entry: Locator, sel: string, global: boolean, props: readonly string[]): Promise<Record<string, string> | null> {
    return entry.evaluate((root, { sel, global, props }) => {
        const at = /@(\d+)$/.exec(sel);
        const bare = at === null ? sel : sel.slice(0, at.index);
        const found = [...(global ? document : root).querySelectorAll(bare)][at === null ? 0 : Number(at[1])];
        if (found === undefined) return null;
        const cs = getComputedStyle(found);
        return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
    }, { sel, global, props: [...props] });
}

/** Waits out every finite animation and transition: a part read mid-transition reads a colour between two. */
async function still(page: Page): Promise<void> {
    await page.evaluate(() => Promise.all(document.getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.then(() => undefined, () => undefined))));
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Holds each recorded part of a state to its values: every difference, part by part. */
async function differences(page: Page, entry: Locator, theme: "light" | "dark", state: string, where: (part: string) => { sel: string; global?: boolean; hover?: string }): Promise<string[]> {
    const out: string[] = [];
    for (const rec of RECORDED.filter((r) => r.state === state)) {
        const w = where(rec.part);
        if (w.hover !== undefined) await entry.locator(w.hover).hover();
        await still(page);
        const got = await readStyle(entry, w.sel, w.global === true, Object.keys(rec.values));
        if (got === null) { out.push(`${rec.part}: not drawn (${w.sel})`); continue; }
        for (const [prop, value] of Object.entries(rec.values)) {
            const want = typeof value === "string" ? value : value[theme === "light" ? 0 : 1];
            if (got[prop] !== want) out.push(`${rec.part} ${prop}: ${got[prop]} (was ${want})`);
        }
    }
    return out;
}

/** Opens the content builder at rest, as the showcase's column lays it out. */
async function openContent(page: Page, theme: "light" | "dark"): Promise<{ entry: Locator; editor: Locator }> {
    const entry = await openEntry(page, "e3/studio/studio/studioContent", theme);
    const editor = entry.locator("[data-snap-grid-editor]").first();
    await editor.scrollIntoViewIfNeeded();
    await settled(page);
    return { entry, editor };
}

/** Every tile's box on the canvas, and the page's box (`rows`), in client px. */
function boxes(editor: Locator): Promise<Record<string, Box>> {
    return editor.evaluate((root) => Object.fromEntries([...root.querySelectorAll("[data-snap-grid-tile], [data-snap-grid-rows]")].map((el) => {
        const b = el.getBoundingClientRect();
        return [el.getAttribute("data-snap-grid-tile") ?? "rows", { x: b.left, y: b.top, w: b.width, h: b.height }];
    })));
}

/** Each drop line's drag: the tile picked up, where it is held, what the canvas marks, and where its line is. */
const DRAGS: readonly { name: string; tile: string; to: (b: Record<string, Box>) => { x: number; y: number }; mark: string; line: string; end?: boolean }[] = [
    {
        name: "insertBefore", tile: "s-top",
        to: (b) => ({ x: b["s-revenue"]!.x + b["s-revenue"]!.w * 0.25, y: b["s-revenue"]!.y + b["s-revenue"]!.h / 2 }),
        mark: '[data-snap-grid-tile="s-revenue"][data-snap-grid-insert="before"]', line: '[data-snap-grid-tile="s-revenue"] > [data-snap-grid-insert-line]@0',
    },
    {
        name: "insertAfter", tile: "s-revenue",
        to: (b) => ({ x: b["s-top"]!.x + b["s-top"]!.w * 0.75, y: b["s-top"]!.y + b["s-top"]!.h / 2 }),
        mark: '[data-snap-grid-tile="s-top"][data-snap-grid-insert="after"]', line: '[data-snap-grid-tile="s-top"] > [data-snap-grid-insert-line]@1',
    },
    {
        name: "edgeBefore", tile: "s-kpi",
        to: (b) => ({ x: b["rows"]!.x + b["rows"]!.w / 2, y: b["rows"]!.y + 6 }),
        mark: '[data-snap-grid-rows][data-snap-grid-drop="before"]', line: "[data-snap-grid-rows] > [data-snap-grid-gap-line]@0",
    },
    {
        // The page is taller than the canvas's scroller shows: once the drag is under way, the scroller is scrolled to its
        // end and stood in the window's middle, and the page's foot read there.
        name: "edgeAfter", tile: "s-kpi", end: true,
        // 6 px over the page's foot, within its edge band (L11.1): the page's box fills the canvas's room, its foot under
        // the last row's tiles.
        to: (b) => ({ x: b["rows"]!.x + b["rows"]!.w / 2, y: b["rows"]!.y + b["rows"]!.h - 6 }),
        mark: '[data-snap-grid-rows][data-snap-grid-drop="after"]', line: "[data-snap-grid-rows] > [data-snap-grid-gap-line]@1",
    },
    {
        name: "stackLine", tile: "s-note",
        to: (b) => ({ x: b["s-top"]!.x + b["s-top"]!.w / 2, y: b["s-top"]!.y + b["s-top"]!.h - 8 }),
        mark: '[data-snap-grid-rows][data-snap-grid-drop="stack"]', line: "[data-snap-grid-rows] > [data-snap-grid-gap-line]@2",
    },
    {
        // Between two rows: the gap under the note, over the revenue row — the line across, where a gap line was.
        name: "gapLine", tile: "s-kpi",
        to: (b) => ({ x: b["rows"]!.x + b["rows"]!.w / 2, y: (b["s-note"]!.y + b["s-note"]!.h + b["s-revenue"]!.y) / 2 }),
        mark: '[data-snap-grid-rows][data-snap-grid-drop="stack"]', line: "[data-snap-grid-rows] > [data-snap-grid-gap-line]@2",
    },
];

for (const theme of ["light", "dark"] as const) {
    test.describe(`section 6: nothing restyled, ${theme}`, () => {
        test.skip(({ isMobile }) => isMobile, "the desktop canvas's parts");
        test.setTimeout(120_000);

        test(`section 6: a selected tile's handles, badge, bar, actions and outline, and the selection bar, are not restyled (${theme})`, async ({ page }) => {
            const { entry } = await openContent(page, theme);
            const tile = entry.locator('[data-snap-grid-tile="s-revenue"]');
            const b = (await tile.boundingBox())!;
            await page.mouse.click(b.x + 8, b.y + 8);
            await expect(tile).toHaveAttribute("data-selected", "");
            await page.mouse.move(-1, -1);
            expect(await differences(page, entry, theme, "selected", (part) => WHERE[part]!)).toEqual([]);
        });

        test(`section 6: the selection bar at rest and the page head are not restyled (${theme})`, async ({ page }) => {
            const { entry } = await openContent(page, theme);
            expect(await differences(page, entry, theme, "rest", (part) => WHERE[part]!)).toEqual([]);
        });

        test(`section 6: the grid chip is not restyled (${theme})`, async ({ page }) => {
            const { entry } = await openContent(page, theme);
            // Wide enough that the toolbar folds nothing, as studio-builder.spec's openBuilder widens it.
            await entry.locator("[data-studio-builder]").first().evaluate((root) => { (root as HTMLElement).style.width = "1440px"; });
            await settled(page);
            expect(await differences(page, entry, theme, "toolbar", (part) => WHERE[part]!)).toEqual([]);
        });

        for (const drag of DRAGS) {
            test(`section 6: the ${drag.name} line, its rule and badge${drag.name === "insertBefore" ? ", and the ghost," : ""} are not restyled (${theme})`, async ({ page }) => {
                const { entry, editor } = await openContent(page, theme);
                const from = (await entry.locator(`[data-snap-grid-tile="${drag.tile}"]`).boundingBox())!;
                const at = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
                // Down at the tile's middle, 20 px on in 4 steps (the drag layer engages after 4 px), then to the point in 8.
                const early = drag.end === true ? undefined : drag.to(await boxes(editor));
                await page.mouse.move(at.x, at.y);
                await page.mouse.down();
                await page.mouse.move(at.x + 20, at.y + 20, { steps: 4 });
                if (drag.end === true) {
                    // A page that holds a tile draws no end zone (L11): its box reaches the canvas's foot, at the scroller's
                    // foot, so a pointer at the page's foot rests in the scroller's edge band, where a drag scrolls it. The
                    // scroller at its end scrolls no further, and stood in the window's middle no scroller out of it is
                    // near its own edge: the page holds still under the pointer.
                    await entry.locator("[data-snap-grid-canvas]").evaluate((el) => {
                        const scroller = el.parentElement!;
                        scroller.scrollTop = scroller.scrollHeight;
                        scroller.scrollIntoView({ block: "center" });
                    });
                    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
                }
                const target = early ?? drag.to(await boxes(editor));
                // The point held is over the page — what the drag layer hits there is in the page's box — or the mark read
                // says nothing of the page.
                const over = await entry.evaluate((root, p) => {
                    const hit = document.elementFromPoint(p.x, p.y);
                    return hit !== null && root.querySelector("[data-snap-grid-rows]")?.contains(hit) === true;
                }, target);
                expect(over, `the point held (${Math.round(target.x)}, ${Math.round(target.y)}) is over the page's box`).toBe(true);
                await page.mouse.move(target.x, target.y, { steps: 8 });
                try {
                    // A mark on the page's box is read as its value, so a different mark says which it is.
                    const onRows = /^\[data-snap-grid-rows\]\[data-snap-grid-drop="(\w+)"\]$/.exec(drag.mark);
                    if (onRows !== null) await expect(entry.locator("[data-snap-grid-rows]")).toHaveAttribute("data-snap-grid-drop", onRows[1]!, { timeout: 10_000 });
                    else await expect(entry.locator(drag.mark)).toHaveCount(1, { timeout: 10_000 });
                    const line = lineWhere(drag.line);
                    // The ghost was read under the first drag; it is held to it there.
                    const found = await differences(page, entry, theme, `drag-${drag.name}`, (part) => (
                        part === "ghost" ? WHERE.ghost! : part === drag.name ? { sel: line.line } : part.startsWith("rule") ? { sel: line.rule } : { sel: line.badge }));
                    expect(found).toEqual([]);
                } finally {
                    await page.keyboard.press("Escape");
                    await page.mouse.up();
                }
            });
        }
    });
}
