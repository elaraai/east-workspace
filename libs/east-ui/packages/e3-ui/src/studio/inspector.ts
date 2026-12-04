/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The builder's inspector (#996) — the selected placement's content — its
 * component, what it reads and its description; its visual's view and source;
 * or its text block (#1669) — and its layout, computed in East for the
 * `StudioBuilder` renderer, which draws the inspector in its pane after the
 * canvas: its Configure tab over the placement itself, the sources the
 * surface lists and each view's editors (#1672), and its Layout tab. It
 * writes no page: an edit — of its layout, or of what it holds — is a request
 * the canvas takes as one gesture of the page's editing session, undone,
 * redone, discarded and applied with the rest.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    DictType,
    East,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    SetType,
    StringType,
    StructType,
    VariantType,
    none,
    some,
    variant,
} from "@elaraai/east";
import { SnapGrid } from "@elaraai/east-ui/internal";
import { StudioComponentType, componentNames, readNames } from "./component.js";
import { contentWords, viewWords } from "./content.js";
import { StudioViewEditorType } from "./editors.js";
import { StudioCellType, cellReaches, spanHeld } from "./pages.js";
import { StudioSourceType, sourceName } from "./source.js";

// ============================================================================
// What the inspector shows
// ============================================================================

/**
 * The selected placement's layout, as the canvas draws it.
 *
 * @property span - Its span, in columns of 12
 * @property most - The most span its row — and every row it reaches — leaves it: 12 less the other spans holding each row, and at most 10 between spanning placements (#1868)
 * @property row - Its row, counting from 1 in the order the rows first appear
 * @property rows - How many rows the page has
 * @property height - Its height in px; `none` is its content's
 * @property align - Where it sits in a taller row
 * @property reach - How many rows it reaches down the page, counting its own: `1` its own row alone (#1868)
 * @property reachMost - The most rows it may reach without crowding a row past 10 spanning columns, counting its own (#1868)
 */
export const InspectorLayoutType = StructType({
    span: IntegerType,
    most: IntegerType,
    row: IntegerType,
    rows: IntegerType,
    height: OptionType(IntegerType),
    align: SnapGrid.Types.Align,
    reach: IntegerType,
    reachMost: IntegerType,
});

/** Type representing the selected placement's layout. */
export type InspectorLayoutType = typeof InspectorLayoutType;

/**
 * What the selected placement holds, as the inspector shows it.
 *
 * @property component - A developer's component: its key; the data its code
 *   reads, whole or a window at a time, each named in words ({@link
 *   readNames}: "Sales daily") — never its keypath; and its description, fixed
 *   by its developer
 * @property visual - A visual: its view in words ("Column chart"), and its
 *   source's name — its source's key where the surface lists none of that key
 * @property text - A text block
 */
export const InspectorContentType = VariantType({
    component: StructType({ key: StringType, reads: ArrayType(StringType), description: OptionType(StringType) }),
    visual: StructType({ view: StringType, source: StringType }),
    text: NullType,
});

/** Type representing what the selected placement holds. */
export type InspectorContentType = typeof InspectorContentType;

/**
 * The selected placement, as the inspector shows it.
 *
 * @property key - The placement's key — what a layout request names
 * @property name - Its title, else its content's own name (`contentWords`):
 *   its component's name, else its component's key; its visual's view and
 *   source; "Text"
 * @property content - What it holds ({@link InspectorContentType})
 * @property layout - Its layout ({@link InspectorLayoutType})
 * @property cell - The placement itself, as the canvas draws it — what the Configure tab edits (#1672)
 */
export const InspectorSelectionType = StructType({
    key: StringType,
    name: StringType,
    content: InspectorContentType,
    layout: InspectorLayoutType,
    cell: StudioCellType,
});

/** Type representing the selected placement, as the inspector shows it. */
export type InspectorSelectionType = typeof InspectorSelectionType;

/**
 * The inspector, as the `StudioBuilder` renderer draws it.
 *
 * @property selection - The selected placement; `none` when nothing is selected
 * @property sources - The sources the surface lists, in order: what a visual's source is picked from, and its fields placed from (#1672)
 * @property editors - Each view's editors, which the Configure tab draws a visual's from (`studioEditors`, #1672)
 * @property onRequest - Asks the canvas for a change — of the placement's layout, or a field of it — which it takes as one gesture
 */
export const StudioInspectorPayloadType = StructType({
    selection: OptionType(InspectorSelectionType),
    sources: ArrayType(StudioSourceType),
    editors: ArrayType(StudioViewEditorType),
    onRequest: FunctionType([SnapGrid.Types.Request], NullType),
});

/** Type representing the inspector, as the builder draws it. */
export type StudioInspectorPayloadType = typeof StudioInspectorPayloadType;

/**
 * The selected placement, as the inspector shows it — `none` when nothing is
 * selected, or the page has no placement under the selected key.
 *
 * @remarks
 * `cells` are the page's placements as the canvas draws them, its unsaved
 * drafts in place; `sources` each listed source's name, by its key. A
 * placement whose component the surface does not list is named by its
 * component's key, reads nothing and has no description.
 */
export const inspectorSelection = East.function(
    [ArrayType(StudioComponentType), DictType(StringType, StringType), ArrayType(StudioCellType), OptionType(StringType)],
    OptionType(InspectorSelectionType),
    ($, listed, sources, cells, selected) => {
        const found = $.let(selected.match({
            some: (_$2, key) => cells.firstMap((_$3, cell) => cell.key.equal(key).ifElse(
                () => East.value(some(cell), OptionType(StudioCellType)),
                () => East.value(none, OptionType(StudioCellType)),
            )),
            none: (_$2) => East.value(none, OptionType(StudioCellType)),
        }), OptionType(StudioCellType));
        $.if(found.hasTag("none"), ($2) => {
            $2.return(East.value(none, OptionType(InspectorSelectionType)));
        });
        const cell = $.let(found.unwrap("some"));
        // The component it places, when it places one the surface lists.
        const component = $.let(cell.content.match({
            component: (_$2, key) => listed.firstMap((_$3, c) => c.key.equal(key).ifElse(
                () => East.value(some(c), OptionType(StudioComponentType)),
                () => East.value(none, OptionType(StudioComponentType)),
            )),
            visual: (_$2) => East.value(none, OptionType(StudioComponentType)),
            text: (_$2) => East.value(none, OptionType(StudioComponentType)),
        }), OptionType(StudioComponentType));
        const name = $.let(cell.title.match({
            some: (_$2, title) => title,
            none: (_$2) => contentWords(cell.content, sources, componentNames(listed)),
        }));
        const content = $.let(cell.content.match({
            component: (_$2, key) => East.value(variant("component", {
                key,
                reads: component.match({
                    some: (_$3, c) => readNames(c.reads),
                    none: (_$3) => East.value([], ArrayType(StringType)),
                }),
                description: component.match({
                    some: (_$3, c) => c.description,
                    none: (_$3) => East.value(none, OptionType(StringType)),
                }),
            }), InspectorContentType),
            visual: (_$2, visual) => East.value(variant("visual", {
                view: viewWords(visual.view),
                source: sourceName(visual.source, sources),
            }), InspectorContentType),
            text: (_$2) => East.value(variant("text", null), InspectorContentType),
        }), InspectorContentType);
        // Its row among the rows, in the order they first appear.
        const rows = $.let([], ArrayType(StringType));
        const seen = $.let(new Set<string>(), SetType(StringType));
        $.for(cells, ($2, c) => {
            $2.if(seen.has(c.row).not(), ($3) => {
                $3(seen.insert(c.row));
                $3(rows.pushLast(c.row));
            });
        });
        const numbers = $.let(new Map(), DictType(StringType, IntegerType));
        $.for(rows, ($2, r, index) => {
            $2(numbers.insert(r, index.add(1n)));
        });
        const row = $.let(numbers.get(cell.row));
        // How far each placement reaches down the page (#1868), and the span and reach this placement may take —
        // matching `east-ui-components`' `reachOf`, `heldSpan` and `heldReach`.
        const reaches = $.const(cellReaches);
        const heldSpanOf = $.const(spanHeld);
        const reachMap = $.let(reaches(cells, numbers));
        const last = $.let(reachMap.get(cell.key));
        const reach = $.let(last.subtract(row).add(1n));
        const most = $.let(12n);
        const fullSpan = $.const(12n, IntegerType);
        const reachCap = $.const(10n, IntegerType);
        const r = $.let(row);
        $.while(r.lessEqual(last), ($2) => {
            const others = $2.let(0n);
            const otherReaching = $2.let(0n);
            $2.for(cells, ($3, c) => {
                $3.if(c.key.notEqual(cell.key), ($4) => {
                    const cOwn = $4.let(numbers.get(c.row));
                    const cLast = $4.let(reachMap.get(c.key));
                    $4.if(cOwn.equal(r).or(() => cOwn.less(r).and(() => cLast.greaterEqual(r))), ($5) => {
                        $5.assign(others, others.add(c.span));
                    });
                    $4.if(cLast.greater(cOwn).and(() => cOwn.lessEqual(r)).and(() => r.lessEqual(cLast)), ($5) => {
                        $5.assign(otherReaching, otherReaching.add(heldSpanOf(c.span)));
                    });
                });
            });
            const avail = $2.let(fullSpan.subtract(others));
            $2.if(avail.less(most), ($3) => {
                $3.assign(most, avail);
            });
            $2.if(last.greater(row), ($3) => {
                const reachAvail = $3.let(reachCap.subtract(otherReaching));
                $3.if(reachAvail.less(most), ($4) => {
                    $4.assign(most, reachAvail);
                });
            });
            $2.assign(r, r.add(1n));
        });
        $.if(most.less(2n), ($2) => {
            $2.assign(most, 2n);
        });
        const withoutSelf = $.let(cells.map((_$2, c) => c.key.equal(cell.key).ifElse(
            () => ({
                key: c.key, row: c.row, through: East.value(none, OptionType(StringType)),
                span: c.span, height: c.height, align: c.align, title: c.title, content: c.content,
            }),
            () => c,
        )));
        const otherReach = $.let(reaches(withoutSelf, numbers));
        const held = $.let(row);
        const r2 = $.let(row);
        const mySpan = $.let(heldSpanOf(cell.span));
        $.while(r2.lessEqual(rows.size()), ($2, loop) => {
            const otherReaching = $2.let(0n);
            $2.for(withoutSelf, ($3, c) => {
                const cOwn = $3.let(numbers.get(c.row));
                const cLast = $3.let(otherReach.get(c.key));
                $3.if(cLast.greater(cOwn).and(() => cOwn.lessEqual(r2)).and(() => r2.lessEqual(cLast)), ($4) => {
                    $4.assign(otherReaching, otherReaching.add(heldSpanOf(c.span)));
                });
            });
            $2.if(otherReaching.add(mySpan).greater(10n), ($3) => {
                $3.break(loop);
            });
            $2.if(r2.greater(row), ($3) => {
                $3.assign(held, r2);
            });
            $2.assign(r2, r2.add(1n));
        });
        return East.value(some({
            key: cell.key,
            name,
            content,
            layout: {
                span: cell.span,
                most,
                row,
                rows: rows.size(),
                height: cell.height,
                align: cell.align,
                reach,
                reachMost: held.subtract(row).add(1n),
            },
            cell,
        }), OptionType(InspectorSelectionType));
    },
);
