/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The builder's inspector (#996) — the selected placement's content — its
 * component, what it reads and its description; its visual's view and source;
 * or its text block (#1669) — and its layout — its sizes, and the groups it
 * sits in (#1962) — computed in East for the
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
import { StudioCellType } from "./pages.js";
import { StudioSourceType, sourceName } from "./source.js";

// ============================================================================
// What the inspector shows
// ============================================================================

/**
 * One group the selected placement sits in, as the inspector's Within row names it (#1962).
 *
 * @property key - The group's key — what selecting it names
 * @property name - Its title, else its content's own name: "Row" across, "Column" down
 */
export const InspectorGroupType = StructType({ key: StringType, name: StringType });

/** Type representing one group the selected placement sits in. */
export type InspectorGroupType = typeof InspectorGroupType;

/**
 * The selected placement's layout, as the canvas draws it (#1962): the same
 * for a tile and a group, wherever it sits.
 *
 * @property width - Its width: a share of the room its group gives it, a px size, its content's, or a fill: the room left
 * @property height - Its height, as its width
 * @property direction - The way it lays out its placements, a group; `none`, a tile
 * @property children - How many placements sit directly in it: `0` for a tile
 * @property within - The groups it sits in, outermost first; empty where it sits on the page
 */
export const InspectorLayoutType = StructType({
    width: SnapGrid.Types.Size,
    height: SnapGrid.Types.Size,
    direction: OptionType(SnapGrid.Types.Direction),
    children: IntegerType,
    within: ArrayType(InspectorGroupType),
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
 * @property group - A group, which holds placements and nothing of its own (#1962): its layout says which way
 */
export const InspectorContentType = VariantType({
    component: StructType({ key: StringType, reads: ArrayType(StringType), description: OptionType(StringType) }),
    visual: StructType({ view: StringType, source: StringType }),
    text: NullType,
    group: NullType,
});

/** Type representing what the selected placement holds. */
export type InspectorContentType = typeof InspectorContentType;

/**
 * The selected placement, as the inspector shows it.
 *
 * @property key - The placement's key — what a layout request names
 * @property name - Its title, else its content's own name (`contentWords`):
 *   its component's name, else its component's key; its visual's view and
 *   source; "Text"; a group's "Row" or "Column"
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
 * @property onSelect - Selects a placement by its key — a group the Within row names, which is selected from there alone (#1962)
 */
export const StudioInspectorPayloadType = StructType({
    selection: OptionType(InspectorSelectionType),
    sources: ArrayType(StudioSourceType),
    editors: ArrayType(StudioViewEditorType),
    onRequest: FunctionType([SnapGrid.Types.Request], NullType),
    onSelect: FunctionType([StringType], NullType),
});

/** Type representing the inspector, as the builder draws it. */
export type StudioInspectorPayloadType = typeof StudioInspectorPayloadType;

/** The group a placement sits in, of the page's groups by key: the one its parent names, where that is a group other than itself. */
const groupIn = East.function(
    [DictType(StringType, StudioCellType), StudioCellType],
    OptionType(StringType),
    (_$, groups, cell) => cell.parent.match({
        some: (_$2, key) => groups.has(key).and(() => key.notEqual(cell.key)).ifElse(
            () => East.value(some(key), OptionType(StringType)),
            () => East.value(none, OptionType(StringType)),
        ),
        none: (_$2) => East.value(none, OptionType(StringType)),
    }),
);

/**
 * The selected placement, as the inspector shows it — `none` when nothing is
 * selected, or the page has no placement under the selected key.
 *
 * @remarks
 * `cells` are the page's placements as the canvas draws them, its unsaved
 * drafts in place — its groups among them, a group answered for as a tile is
 * (#1962); `sources` each listed source's name, by its key. A placement whose
 * component the surface does not list is named by its component's key, reads
 * nothing and has no description. The groups it sits in are read as the
 * SnapGrid lays them out: a `parent` that names no group, or the placement
 * itself, sits it on the page.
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
        }, (_$2) => East.value(none, OptionType(StudioComponentType))), OptionType(StudioComponentType));
        const names = $.let(componentNames(listed));
        const name = $.let(cell.title.match({
            some: (_$2, title) => title,
            none: (_$2) => contentWords(cell.content, sources, names),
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
            group: (_$2) => East.value(variant("group", null), InspectorContentType),
        }), InspectorContentType);
        // The page's groups, by key.
        const groups = $.let(new Map(), DictType(StringType, StudioCellType));
        $.for(cells, ($2, c) => {
            $2.if(c.content.hasTag("group"), ($3) => {
                $3(groups.insertOrUpdate(c.key, c, (_$4, existing) => existing));
            });
        });
        // The group a placement sits in.
        const parentOf = $.const(groupIn);
        // The groups it sits in, walked innermost first and turned outermost first, each once — a parent that comes
        // round again ends the walk.
        const inward = $.let([], ArrayType(InspectorGroupType));
        const seen = $.let(new Set<string>(), SetType(StringType));
        $(seen.insert(cell.key));
        const at = $.let(parentOf(groups, cell), OptionType(StringType));
        $.while(at.hasTag("some"), ($2, loop) => {
            const key = $2.let(at.unwrap("some"));
            $2.if(seen.has(key), ($3) => { $3.break(loop); });
            $2(seen.insert(key));
            const group = $2.let(groups.get(key));
            $2(inward.pushLast({
                key,
                name: group.title.match({
                    some: (_$3, title) => title,
                    none: (_$3) => contentWords(group.content, sources, names),
                }),
            }));
            $2.assign(at, parentOf(groups, group));
        });
        const within = $.let(inward.reverse());
        const children = $.let(cell.content.hasTag("group").ifElse(
            () => cells.filter((_$2, c) => East.equal(parentOf(groups, c), some(cell.key))).size(),
            () => 0n,
        ));
        const direction = $.let(cell.content.match({
            group: (_$2, d) => East.value(some(d), OptionType(SnapGrid.Types.Direction)),
        }, (_$2) => East.value(none, OptionType(SnapGrid.Types.Direction))), OptionType(SnapGrid.Types.Direction));
        return East.value(some({
            key: cell.key,
            name,
            content,
            layout: { width: cell.width, height: cell.height, direction, children, within },
            cell,
        }), OptionType(InspectorSelectionType));
    },
);
