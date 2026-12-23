/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Studio.value` (#1759) — the value of the pages record a solution ships:
 * each page and template it writes inline, built as every write of the record
 * builds an entry — and `Studio.across` and `Studio.down` (#1962), which nest
 * its placements in rows and columns without a `parent` written by hand.
 *
 * @packageDocumentation
 */

import {
    East, OptionType, SortedMap, SortedSet, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, variant,
    type EastType, type ValueTypeOf,
} from "@elaraai/east";
import type { SnapGrid } from "@elaraai/east-ui/internal";
import { keptTags } from "../utils/tags.js";
import { StudioKeyType, StudioLiveType, StudioPageType, studioEntry, type StudioEntryType, type StudioPagesType } from "./pages.js";

/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;
/** A layout: its title, its placements and its starting filters. */
type Layout = ValueTypeOf<StudioPageType>;
/** A published version of a page. */
type Live = ValueTypeOf<typeof StudioLiveType>;
/** One entry of the pages record. */
type Entry = ValueTypeOf<StudioEntryType>;
/** An entry's tags. */
type Tags = Entry["tags"];
/** One placement of a layout. */
type Cell = Layout["cells"][number];
/** A placement's size: a share, a px size, its content's own, or a fill: the room left. */
type Size = ValueTypeOf<typeof SnapGrid.Types.Size>;

/**
 * A placement as a solution writes one (#1962): its `parent` may be left out, which places it on the page — a layout of
 * placements none of which names a group is a column — or, given to {@link studioAcross} or {@link studioDown}, in the
 * group it makes.
 */
export type StudioCellInput = Omit<Cell, "parent"> & { readonly parent?: Cell["parent"] };

/** A layout as a solution writes one: its title, its placements ({@link StudioCellInput}) and its starting filters. */
export type StudioLayoutInput = Omit<Layout, "cells"> & { readonly cells: readonly StudioCellInput[] };

/** A published version as a solution writes one: its number and the layout it published ({@link StudioLayoutInput}). */
export type StudioLiveInput = Omit<Live, "page"> & { readonly page: StudioLayoutInput };

const compareKeys = compareFor(StudioKeyType);
const compareStrings = compareFor(StringType);
const printKey = printFor(StudioKeyType);

/** {@link studioEntry}, compiled on first use: the one function an entry is built by. */
let entryOf: ((key: Key, kind: Entry["kind"], draft: Layout, live: Entry["live"], tags: Tags) => Entry) | undefined;

/** {@link keptTags}, compiled on first use: the one function an entry's tags are kept by. */
let tagsOf: ((tags: Tags) => Tags) | undefined;

/** Each type's codec, made on first use: how what is written of it is read ({@link written}). */
const codecs = new Map<EastType, (value: unknown) => unknown>();

/**
 * What an entry holds of a type, read as East reads it: through the type's own codec, which takes a struct's fields
 * in whatever order they were written and gives the value East holds — and refuses what is no value of the type, a
 * `null`, a field left out, a number where an Integer goes. So a seed read from data is checked where its entry is
 * built, naming the entry, and never built into the record to fail where it is next read.
 *
 * @typeParam T - The East type
 * @param key - The entry's key, for the refusal
 * @param field - The field of the entry that holds it, as written
 * @param what - What it is, in words
 * @param type - Its East type
 * @param value - What was written
 * @returns The value, as East holds it
 * @throws {Error} When what was written is no value of the type, naming the entry, the field and why
 */
function written<T extends EastType>(key: Key, field: string, what: string, type: T, value: unknown): ValueTypeOf<T> {
    let read = codecs.get(type);
    if (read === undefined) {
        const encode = encodeBeast2For(type) as (value: unknown) => Uint8Array;
        const decode = decodeBeast2For(type) as (bytes: Uint8Array) => unknown;
        read = (given) => decode(encode(given));
        codecs.set(type, read);
    }
    try {
        return read(value) as ValueTypeOf<T>;
    } catch (error) {
        throw new Error(`Studio.value: ${printKey(key)}'s \`${field}\` is no ${what} (${error instanceof Error ? error.message : "it does not encode"})`);
    }
}

/**
 * A layout as written, each placement that leaves its `parent` out on the page (#1962). What holds no placements is
 * left as it is, for its codec to refuse ({@link written}).
 *
 * @param layout - What was written
 * @returns The layout, each placement's `parent` written
 */
function parentsWritten(layout: unknown): unknown {
    const cells = (layout as { readonly cells?: unknown } | null | undefined)?.cells;
    if (!Array.isArray(cells)) return layout;
    return {
        ...(layout as object),
        cells: cells.map((cell: unknown) => {
            if (cell === null || typeof cell !== "object" || Array.isArray(cell)) return cell;
            return (cell as { readonly parent?: unknown }).parent === undefined ? { ...cell, parent: none } : cell;
        }),
    };
}

/**
 * A page a solution ships, as it writes one.
 *
 * @property key - Its key: its project, and its name in the project
 * @property draft - Its layout as last saved: its title, its placements and its starting filters
 * @property live - Its published version; omitted, it has not been published
 * @property tags - What it is tagged, each a word or two to find it by; omitted, none
 */
export interface StudioPageInput {
    /** Its key: its project, and its name in the project. */
    readonly key: Key;
    /** Its layout as last saved: its title, its placements and its starting filters. */
    readonly draft: StudioLayoutInput;
    /** Its published version: its number, counting up from 1, and the layout it published. Omitted, the page has not been published. */
    readonly live?: StudioLiveInput;
    /** What it is tagged, each a word or two to find it by; omitted, none. A tag is kept without the spaces around it, once. */
    readonly tags?: readonly string[];
    /** A page is no template: an entry written with both is refused. */
    readonly template?: never;
}

/**
 * A template a solution ships, as it writes one.
 *
 * @property key - Its key: its project, and its name in the project
 * @property template - Its layout: its title, its placements and its starting filters
 * @property tags - What it is tagged, each a word or two to find it by; omitted, none
 */
export interface StudioTemplateInput {
    /** Its key: its project, and its name in the project. */
    readonly key: Key;
    /** Its layout: its title, its placements and its starting filters — what a new page starts from. */
    readonly template: StudioLayoutInput;
    /** What it is tagged, each a word or two to find it by; omitted, none. A tag is kept without the spaces around it, once. */
    readonly tags?: readonly string[];
    /** A template is no page: an entry written with both is refused. */
    readonly draft?: never;
    /** A template has no published version. */
    readonly live?: never;
}

/**
 * An entry as it may be written past the compiler — from data, or a cast: what is refused where it is built, which
 * fields it has and what each holds.
 */
interface Written {
    readonly draft?: unknown;
    readonly template?: unknown;
    readonly live?: unknown;
}

/**
 * The pages record's value — every page and template a solution ships in it,
 * by key — what it declares the record with.
 *
 * @remarks
 * - **An entry with `draft` is a page**, and one with `template` a template.
 *   An entry is one or the other: written with both, or as a template with a
 *   `live` version, it is refused — by the compiler, and where it is built —
 *   so nothing written is dropped unsaid.
 * - **What an entry holds is read where it is built** too: its layout as
 *   `Studio.Types.Page` and its published version as `Studio.Types.Live`,
 *   through East's own codec. A struct's fields may be written in any order.
 *   A seed read from data — a `live` of `null`, a version that is no Integer,
 *   a layout with no placements — is refused here, naming the entry, never
 *   built into the record to fail where it is next read.
 * - **Each entry is built as every write builds one** (`studioEntry`): its
 *   project is its key's and its title its layout's, so the record's indexes
 *   on them list it where it is. Neither is written here.
 * - **Its tags** are the ones given, each without the spaces around it.
 * - **A placement's content** is built with `Studio.visual`, and its `parent`
 *   may be left out: it then sits on the page, and a layout of such
 *   placements is a column (#1962). `Studio.across` and `Studio.down` nest
 *   placements in rows and columns, writing each one's `parent`.
 *
 * @param entries - The pages and the templates, each its key, its layout, and its published version and tags ({@link StudioPageInput}, {@link StudioTemplateInput})
 * @returns The entries, by key: a value of the record's type, `Studio.Types.Pages`
 * @throws {Error} When two entries have one key, naming it; when a tag is empty; when an entry is written as both a
 *   page and a template, as neither, or as a template with a published version; and when its layout or its published
 *   version is no value of its type
 *
 * @example
 * ```ts
 * import { none, variant } from "@elaraai/east";
 * import { Studio } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * const trend = { key: "trend", width: variant("share", 100.0), height: variant("content", null), title: none, content: Studio.visual.component("revenue_trend") };
 *
 * // The record ships with one page, published as it was drafted, and one template.
 * export const pages = e3.record("pages", Studio.Types.Pages, {
 *     initial: Studio.value([
 *         {
 *             key: { project: "Ops console", page: "Overview" }, tags: ["weekly"],
 *             draft: { title: "Overview", cells: [trend], filters: [] },
 *             live: { version: 1n, page: { title: "Overview", cells: [trend], filters: [] } },
 *         },
 *         { key: { project: "Ops console", page: "One chart" }, template: { title: "One chart", cells: [trend], filters: [] } },
 *     ]),
 *     mutations: (mutation) => ({
 *         patch: mutation.patch(),
 *     }),
 * });
 * ```
 */
export function studioPagesValue(entries: readonly (StudioPageInput | StudioTemplateInput)[]): ValueTypeOf<StudioPagesType> {
    const pages = new SortedMap<Key, Entry>([], compareKeys);
    for (const entry of entries) {
        if (pages.has(entry.key)) {
            throw new Error(`Studio.value: ${printKey(entry.key)} is written twice — an entry's key is its own in the record`);
        }
        const given: Written = entry;
        if (given.template !== undefined && given.draft !== undefined) {
            throw new Error(`Studio.value: ${printKey(entry.key)} is written as a page, with a \`draft\`, and as a template — an entry is one or the other`);
        }
        if (given.template === undefined && given.draft === undefined) {
            throw new Error(`Studio.value: ${printKey(entry.key)} has neither a \`draft\` nor a \`template\` — a page is written with its draft, a template with its layout`);
        }
        if (given.template !== undefined && given.live !== undefined) {
            throw new Error(`Studio.value: ${printKey(entry.key)} is a template written with a \`live\` version — a template has no published version`);
        }
        // What it holds, read past the compiler: a seed from data holds what its file held.
        const layout = given.template !== undefined
            ? written(entry.key, "template", "layout — its title, its placements and its starting filters, `Studio.Types.Page`", StudioPageType, parentsWritten(given.template))
            : written(entry.key, "draft", "layout — its title, its placements and its starting filters, `Studio.Types.Page`", StudioPageType, parentsWritten(given.draft));
        const held = given.live as { readonly page?: unknown } | null | undefined;
        const live = given.live === undefined ? none
            : some(written(entry.key, "live", "published version — its number, an Integer, and the layout it published, `Studio.Types.Live`; a page not yet published is written with no `live`", StudioLiveType,
                held?.page === undefined ? given.live : { ...(given.live as object), page: parentsWritten(held.page) }));
        const keep = (tagsOf ??= East.compile(keptTags, []));
        // A tag nothing is kept of is the author's slip, never dropped in silence.
        if ((entry.tags ?? []).some(tag => keep(new SortedSet([tag], compareStrings)).size === 0)) {
            throw new Error(`Studio.value: ${printKey(entry.key)} has an empty tag — a tag is a word or two to find the entry by`);
        }
        const tags = keep(new SortedSet(entry.tags ?? [], compareStrings));
        const build = (entryOf ??= East.compile(studioEntry, []));
        pages.set(entry.key, build(entry.key, given.template !== undefined ? variant("template", null) : variant("page", null), layout, live, tags));
    }
    return pages;
}

/** Whether a placement's `parent` is `none`: it names no group. */
const sameParent = equalFor(OptionType(StringType));

/** Whether what a group is given is the placements of a group made by {@link studioAcross} or {@link studioDown}, rather than one placement. */
function isPlacements(child: StudioCellInput | readonly StudioCellInput[]): child is readonly StudioCellInput[] {
    return Array.isArray(child);
}

/** A group's own sizes, as {@link studioAcross} and {@link studioDown} take them: each a full share unless given. */
export interface StudioGroupSize {
    /** Its width: a share of the room its group gives it, a px size, its content's own, or a fill, the room left; `share(100)` unless given. */
    readonly width?: Size;
    /** Its height: a share of the room its group gives it, a px size, its content's own, or a fill, the room left; `share(100)` unless given. */
    readonly height?: Size;
}

/**
 * A group of placements, laid out one way, as the flat placements a layout holds (#1962).
 *
 * @param direction - The way the group lays out its placements
 * @param children - Its placements, in order: each a placement, or the placements of a group made here
 * @param size - The group's own sizes
 * @returns The group, then each placement given, in order — every one that names no group sitting in this one
 * @throws {Error} When no placement is given
 */
function groupOf(direction: "across" | "down", children: readonly (StudioCellInput | readonly StudioCellInput[])[], size: StudioGroupSize = {}): Cell[] {
    const cells = children.flatMap((child): readonly StudioCellInput[] => (isPlacements(child) ? child : [child]));
    const first = cells[0];
    if (first === undefined) throw new Error(`Studio.${direction}: a group holds a placement at least — give it its placements`);
    const key = `${direction}-${first.key}`;
    const group: Cell = {
        key, parent: none,
        width: size.width ?? variant("share", 100.0), height: size.height ?? variant("share", 100.0),
        title: none, content: variant("group", variant(direction, null)),
    };
    return [group, ...cells.map((cell): Cell => ({ ...cell, parent: cell.parent === undefined || sameParent(cell.parent, none) ? some(key) : cell.parent }))];
}

/**
 * A row of placements — a group that lays them out across, left to right — as the flat placements a layout holds
 * (#1962): what `Studio.value` takes, nested without a `parent` written by hand.
 *
 * @remarks
 * The group is keyed `across-<the first placement's key>`, and its title is `none`. Each placement given that names no
 * group sits in it; a group made by `Studio.across` or `Studio.down` and given here keeps its own placements, and
 * itself sits in this one. A layout's placements that sit in no group are a column, so a page of rows needs no group
 * around them.
 *
 * @param children - Its placements, left to right: each a placement, or what `Studio.across` or `Studio.down` made
 * @param size - The row's own sizes: each `share(100)` unless given
 * @returns The row, then its placements — the flat placements a layout holds
 * @throws {Error} When no placement is given
 *
 * @example
 * ```ts
 * import { none, variant } from "@elaraai/east";
 * import { Studio } from "@elaraai/e3-ui";
 *
 * // A list 320 px wide beside a table over a chart, the table 40 of the height and the chart 60.
 * const cells = Studio.across([
 *     { key: "tickets", width: variant("fixed", 320n), height: variant("share", 100.0), title: none, content: Studio.visual.component("ticket_list") },
 *     Studio.down([
 *         { key: "messages", width: variant("share", 100.0), height: variant("share", 40.0), title: none, content: Studio.visual.component("messages") },
 *         { key: "response", width: variant("share", 100.0), height: variant("share", 60.0), title: none, content: Studio.visual.component("response_times") },
 *     ]),
 * ]);
 * ```
 */
export function studioAcross(children: readonly (StudioCellInput | readonly StudioCellInput[])[], size?: StudioGroupSize): Cell[] {
    return groupOf("across", children, size);
}

/**
 * A column of placements — a group that lays them out down, top to bottom — as the flat placements a layout holds
 * (#1962), as {@link studioAcross} makes a row.
 *
 * @remarks
 * The group is keyed `down-<the first placement's key>`, and its title is `none`. Each placement given that names no
 * group sits in it; a group made by `Studio.across` or `Studio.down` and given here keeps its own placements, and
 * itself sits in this one.
 *
 * @param children - Its placements, top to bottom: each a placement, or what `Studio.across` or `Studio.down` made
 * @param size - The column's own sizes: each `share(100)` unless given
 * @returns The column, then its placements — the flat placements a layout holds
 * @throws {Error} When no placement is given
 */
export function studioDown(children: readonly (StudioCellInput | readonly StudioCellInput[])[], size?: StudioGroupSize): Cell[] {
    return groupOf("down", children, size);
}
