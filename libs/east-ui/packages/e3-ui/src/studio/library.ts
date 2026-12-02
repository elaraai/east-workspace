/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<Studio.Library>` (#997, #1762, #1890) — the pages and the templates as
 * cards, in a grid its rail narrows, where new pages start, and — in place —
 * where a page is read and edited.
 *
 * The page library is a component of its own, apart from the builder: an
 * interface — the rail's chrome over its `slice`, whose `rows` source pages
 * the pages and whose `templates` source, where it has one, the templates, each
 * from the pages record through its indexes; the bound record, which every
 * write is one commit through; the listed components, which a layout's
 * summary names; the project a new page starts in; and what it opens — which
 * the `StudioLibrary` renderer draws in a `BuilderFrame`: one toolbar holding
 * Pages · Templates, the rail and New page, over the cards. It has no pane.
 *
 * It reads the record a window at a time, through the slice, and never whole:
 * a page it shows is one entry read by key through the `rows` source.
 *
 * - **In place** (`inPlace`, #1893): a card's press shows its page in the
 *   library's own frame, to read; with `inPlace.edit`, an author switches the
 *   same page to the builder there. What the frame shows is its host's, when
 *   given (`shows`, `onShow`), else its own.
 * - **Joined to a builder elsewhere** (`onOpen`, as before): a page's card,
 *   and a new page once it commits, tell the host, which shows the page in
 *   its builder on a surface of its own; the library opens nothing itself,
 *   and shares no store entry with a builder (#1668).
 * - **For readers** (no `pages`, #1894): nothing writes — no Templates, New
 *   page or Edit — and only published pages are listed.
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
    StringType,
    StructType,
    VariantType,
    none,
    some,
    type ExprType,
    type SubtypeExprOrValue,
} from "@elaraai/east";
import {
    EastUI,
    RecordSlicesChromeType,
    optionsTag,
    type JsxTag,
    type OptionsProps,
    type RecordSlicesChromeOptions,
    type UIComponentType,
} from "@elaraai/east-ui/internal";
import { RecordOutcomeType } from "../bind/record.js";
import { libraryRows, librarySlice, sliceSourceScopes } from "../utils/record-sources.js";
import { StudioAlertsHandleType, alertsPayload, type StudioAlertsHandle } from "./alerts.js";
import { StudioComponentType, componentNames } from "./component.js";
import { viewWords } from "./content.js";
import { StudioCellType, StudioEntryType, StudioKeyType, StudioPagesWriteType, type StudioPagesHandle } from "./pages.js";
import { StudioSourceType, studioSources, type StudioSourceDeclaration } from "./source.js";

// ============================================================================
// Types
// ============================================================================

/**
 * What a page library's frame shows (#1893).
 *
 * @property library - The cards
 * @property page - A page, to read: its published version, by its key
 * @property edit - A page, or a template, in the builder, by its key
 */
export const StudioShowsType = VariantType({
    library: NullType,
    page: StudioKeyType,
    edit: StudioKeyType,
});

/** Type representing what a page library's frame shows. */
export type StudioShowsType = typeof StudioShowsType;

/**
 * What the builder a page library shows in place is given, beside what the
 * library is: the publish preview's words.
 *
 * @property env - Where the publish preview publishes to
 * @property audience - Who sees a published page
 * @property rollout - When they see it
 */
export const StudioLibraryEditType = StructType({
    env: OptionType(StringType),
    audience: OptionType(StringType),
    rollout: OptionType(StringType),
});

/** Type representing what a page library's in-place builder is given. */
export type StudioLibraryEditType = typeof StudioLibraryEditType;

/**
 * A page library's in-place mode (#1893): what the page and the builder it
 * shows in its own frame read.
 *
 * @property sources - The sources a page's visuals read, in the order listed; none when the surface lists none
 * @property alerts - The alerts record, bound with its patch: a page's bells, and what a page's delete removes; `none`, no visual shows a bell
 * @property edit - The builder, for authors; `none`, the library shows pages to read alone
 */
export const StudioLibraryInPlaceType = StructType({
    sources: ArrayType(StudioSourceType),
    alerts: OptionType(StudioAlertsHandleType),
    edit: OptionType(StudioLibraryEditType),
});

/** Type representing a page library's in-place mode. */
export type StudioLibraryInPlaceType = typeof StudioLibraryInPlaceType;

/**
 * The `StudioLibrary` renderer's payload — the page library's interface.
 *
 * @property pages - The pages record's write — its patch write and its history, and no read of it: the library reads the record through its slice alone; `none`, a readers' library, which writes nothing
 * @property slice - The rail's chrome: the narrowing of the pages and the templates, whose `rows` and `templates` sources the renderer pages its cards through
 * @property components - The components the surface lists — what a layout's summary names
 * @property project - The project a new page starts in while the rail has chosen none
 * @property page - The page open in a builder elsewhere, whose card is marked; `none`, no card is marked
 * @property onOpen - Told when a page is asked for, and when a new page commits, with its key; `none`, the library shows it in place and tells nobody
 * @property inPlace - The in-place mode: what a page and the builder shown in the library's frame read; `none`, the library opens nothing itself
 * @property shows - What the frame shows, where its host holds it; `none`, the library holds its own
 * @property onShow - Told what the frame shows as it changes; `none`, nobody is told
 * @property id - Keeps the library's frame apart from another's on its surface; `none` for the one library
 */
export const StudioLibraryPayloadType = StructType({
    pages: OptionType(StudioPagesWriteType),
    slice: RecordSlicesChromeType,
    components: ArrayType(StudioComponentType),
    project: StringType,
    page: OptionType(StudioKeyType),
    onOpen: OptionType(FunctionType([StudioKeyType], NullType)),
    inPlace: OptionType(StudioLibraryInPlaceType),
    shows: OptionType(StudioShowsType),
    onShow: OptionType(FunctionType([StudioShowsType], NullType)),
    id: OptionType(StringType),
});

/** Type representing the `StudioLibrary` renderer's payload. */
export type StudioLibraryPayloadType = typeof StudioLibraryPayloadType;

// ============================================================================
// What the page library shows
// ============================================================================

/** What a layout places of one thing: the words it is shown in, and how many. */
const PlacedType = StructType({ words: StringType, count: IntegerType });

/**
 * What a layout places, as its card's meta line says: each component's name,
 * a visual by its view ("Column chart") and a text block as "Text", counted
 * when placed more than once — "KPI rail ×4 · Revenue trend" — in the order
 * they first appear. A component the surface does not list is named by its
 * key.
 *
 * @remarks
 * Placements are counted by what they are — a component by its key, a visual
 * by its view, a text block — never by the words they are shown in: two
 * components of one name are two entries, and a component named "Text" is
 * none of the text blocks.
 */
export const layoutSummary = East.function(
    [ArrayType(StudioComponentType), ArrayType(StudioCellType)],
    StringType,
    ($, components, cells) => {
        const listed = $.let(componentNames(components));
        const order = $.let([], ArrayType(StringType));
        const placed = $.let(new Map(), DictType(StringType, PlacedType));
        $.for(cells, ($2, cell) => {
            // What it is, told from every other kind of content by its prefix; and the words it is shown in.
            const identity = $2.let(cell.content.match({
                component: (_$3, key) => East.str`component:${key}`,
                visual: (_$3, visual) => East.str`visual:${viewWords(visual.view)}`,
                text: (_$3) => East.value("text"),
            }));
            const words = $2.let(cell.content.match({
                component: (_$3, key) => listed.tryGet(key).match({
                    some: (_$4, name) => name,
                    none: (_$4) => key,
                }),
                visual: (_$3, visual) => viewWords(visual.view),
                text: (_$3) => East.value("Text"),
            }));
            $2.if(placed.has(identity).not(), ($3) => {
                $3(order.pushLast(identity));
            });
            $2(placed.insertOrUpdate(identity, { words, count: 1n }, (_$3, held) => ({ words: held.words, count: held.count.add(1n) })));
        });
        const parts = $.let([], ArrayType(StringType));
        $.for(order, ($2, identity) => {
            const held = $2.let(placed.get(identity));
            $2(parts.pushLast(held.count.greater(1n).ifElse(
                () => East.str`${held.words} ×${East.print(held.count)}`,
                () => held.words,
            )));
        });
        return parts.stringJoin(" · ");
    },
);

/**
 * What refused a write that makes an entry under a new name — a new page, a
 * template — or `none` when it committed. A name another write took first is
 * a conflict; a write that got no answer may have committed, and says so.
 */
export const nameWriteRefusal = East.function(
    [RecordOutcomeType, StringType],
    OptionType(StringType),
    ($, outcome, name) => {
        const refused = $.let(none, OptionType(StringType));
        $.match(outcome, {
            conflict: ($2) => { $2.assign(refused, some(East.str`Another write took the name ${name} first — choose another`)); },
            invalid: ($2, refusal) => { $2.assign(refused, some(refusal.message)); },
            failed: ($2, refusal) => { $2.assign(refused, some(East.str`The write failed: ${refusal.stderr}`)); },
            timed_out: ($2) => { $2.assign(refused, some("The write ran out of time and wrote nothing")); },
            transport: ($2, lost) => { $2.assign(refused, some(East.str`The write got no answer, so it may have been made — ${lost.message}`)); },
        });
        return refused;
    },
);

// ============================================================================
// The renderer's carrier
// ============================================================================

/**
 * Internal {@link EastUI.component} carrier. The React renderer registers
 * against this in `@elaraai/e3-ui-components` via `implementUIComponent`.
 */
export const StudioLibraryComponent = EastUI.component("StudioLibrary", StudioLibraryPayloadType, { optional: true });

// ============================================================================
// <Studio.Library>
// ============================================================================

/**
 * `<Studio.Library>`'s in-place mode (#1893): what the page, and the builder,
 * it shows in its own frame read.
 *
 * @property sources - The sources a page's visuals read, by the names their queries read them by
 * @property alerts - The alerts record, bound with its patch mutation — `Record.bind(alerts)`
 * @property edit - The builder, for authors — `{}` will do — with the publish preview's words
 */
export interface StudioLibraryInPlaceOptions {
    /**
     * The sources a page's visuals read: each name to its
     * `Studio.source(handle, meta)`, as a `<Studio.Page>` and a
     * `<Studio.Builder>` are given them. Omitted, the surface lists none, and a
     * visual on a page says so.
     */
    sources?: Readonly<Record<string, StudioSourceDeclaration>>;
    /**
     * The alerts record, bound with its patch mutation — `Record.bind(alerts)`
     * (#1674). Given, a page's data visuals carry their bells, and a page's
     * delete removes its alerts with it, in a commit of their own. Omitted, no
     * visual shows a bell.
     */
    alerts?: StudioAlertsHandle;
    /**
     * The builder, for authors: given — `{}` will do — Edit shows a page in
     * the builder, in the library's frame, and New page and Duplicate open
     * there once made. Its words are the publish preview's: where it publishes
     * to, who sees a published page, and when. It and `pages` are given
     * together: a library given neither is its readers', and writes nothing.
     */
    edit?: {
        /** Where the publish preview publishes to — its Env pill, and "Publish vN to <env>"; omitted, neither names one. */
        env?: SubtypeExprOrValue<StringType>;
        /** Who sees a published page — the preview's Audience row; omitted, no row. */
        audience?: SubtypeExprOrValue<StringType>;
        /** When they see it — the preview's Rollout row; omitted, no row. */
        rollout?: SubtypeExprOrValue<StringType>;
    };
}

/**
 * `<Studio.Library>` options.
 *
 * @property pages - The pages record, bound — `Record.bind(pages)`: what every write commits through; omitted, a readers' library
 * @property slice - The narrowing: `{ slice: Slice.bindRecords(key, { rows: { source: Data.bindPaged(pages, { indexes }), scope: { kind: ["page"] }, … }, templates: { …, scope: { kind: ["template"] } } }) }`
 * @property components - The components the surface lists — what a layout's summary names
 * @property project - The project a new page starts in while the rail has chosen none
 * @property page - The page open in a builder elsewhere, whose card is marked
 * @property onOpen - Told when a page is asked for, and when a new page commits, with its key
 * @property inPlace - The in-place mode: a card's press shows its page in the library's own frame
 * @property shows - What the frame shows, where its host holds it
 * @property onShow - Told what the frame shows as it changes
 * @property id - Keeps the library's frame apart from another's, when a surface holds two
 */
export interface StudioLibraryOptions {
    /**
     * The pages record, bound — `Record.bind(pages)`: what a new page, a
     * copy, a delete and — in place — a page's Save and Publish commit
     * through. The page library never reads it whole. Omitted, the library is
     * its readers' (#1894): nothing writes — no Templates, no New page, no
     * Edit — and its `rows` source lists published pages alone.
     */
    pages?: StudioPagesHandle;
    /**
     * The narrowing, and where the cards come from: `slice={{ slice }}` over
     * `Slice.bindRecords(key, { rows: { source: Data.bindPaged(pages, {
     * indexes: [...] }), scope: { kind: ["page"] }, … }, templates: { source,
     * scope: { kind: ["template"] }, … } })`. Its `rows` source is the pages
     * and its `templates` source, which it may leave out, the templates — each
     * paged from the pages record through its indexes, and scoped by what an
     * entry is. Its rail — one, in the toolbar — narrows them: by the start of a
     * title, by project, by tag. `Slice.bind` and `Slice.bindRecord` are
     * refused. A readers' library has the `rows` source alone, scoped to the
     * published pages: `scope: { kind: ["page"], published: [true] }`.
     */
    slice: RecordSlicesChromeOptions;
    /** The components the surface lists — what a layout's summary names. */
    components: SubtypeExprOrValue<ArrayType<StudioComponentType>>;
    /** The project a new page starts in while the rail has chosen none: what New page's popover offers. */
    project: SubtypeExprOrValue<StringType>;
    /** The page open in a builder elsewhere, whose card is marked — the value the host gives its builder's `page`. Omitted, no card is marked. */
    page?: SubtypeExprOrValue<StudioKeyType>;
    /**
     * Told when a page's card is pressed, and when a new page commits, with
     * the page's key. Without `inPlace` the host shows it in its builder — it
     * navigates, or writes the state its builder's `page` reads — and the page
     * library opens nothing itself, so it is required. With `inPlace` it is
     * optional: the library shows the page, and a host that follows is told.
     */
    onOpen?: SubtypeExprOrValue<FunctionType<[StudioKeyType], NullType>>;
    /**
     * The in-place mode (#1893): a card's press shows its page in the
     * library's own frame, under Back to library — to read, and, with `edit`,
     * to build. See {@link StudioLibraryInPlaceOptions}.
     */
    inPlace?: StudioLibraryInPlaceOptions;
    /**
     * What the frame shows, where its host holds it — a route's params, so a
     * page has a link of its own and the browser's Back walks between pages:
     * the library, a page, or a page in the builder. Given, the frame shows
     * this until the host changes it, so `onShow` is given with it. Omitted,
     * the library holds its own, kept in the browser for a reload.
     */
    shows?: SubtypeExprOrValue<StudioShowsType>;
    /**
     * Told what the frame shows as it changes — a card's press, Back to
     * library, View · Edit, a page a visual's click opens — so the host draws
     * its title or its breadcrumb from it: the frame draws neither. A host
     * that gives `shows` changes it here.
     */
    onShow?: SubtypeExprOrValue<FunctionType<[StudioShowsType], NullType>>;
    /** Keeps the library's frame apart from another's — needed only when one surface holds two. */
    id?: string;
}

/** How a refusal writes the slice a page library takes. */
const SLICE_CALL = "slice={{ slice: Slice.bindRecords(key, { rows: { source: Data.bindPaged(pages, { indexes: [...] }), scope: { kind: [\"page\"] }, … }, " +
    "templates: { source: …, scope: { kind: [\"template\"] }, … } }) }}";

/** How a refusal writes the slice a readers' page library takes. */
const READERS_SLICE_CALL = "slice={{ slice: Slice.bindRecords(key, { rows: { source: Data.bindPaged(pages, { indexes: [...] }), " +
    "scope: { kind: [\"page\"], published: [true] }, … } }) }}";

/** What each source lists, by its name: the entries of one kind. */
const KINDS: Readonly<Record<string, string>> = { rows: "page", templates: "template" };

/**
 * The project's pages and templates, as cards in a grid, where new pages
 * start, and — in place — where a page is read and edited.
 *
 * @remarks
 * - **The toolbar**, one row: Pages · Templates, where `slice` has a
 *   `templates` source; the rail — the fields the shown view's source lists,
 *   its search, its presets and `N of M pages` — then New page, which follows
 *   the rail shown: with one project chosen it reads "New page in Ops console"
 *   and starts there; otherwise its popover asks for the project, offering a
 *   template's own where it starts from one, else `project`.
 * - **The cards**, a grid as many across as fit: a page, or a template, a
 *   card, read a window at a time in the order e3 returns them — a wireframe
 *   of its layout; its title, and for an author its status, Live, Live ·
 *   edited or Draft; what it places, "KPI rail ×2 · Revenue trend"; its tags;
 *   and a foot holding its project and how many components it places, then
 *   what its press does — Open, Edit for a page never published, Start a page
 *   on a template's — and, for an author, Edit and More. A press on a
 *   template's card opens New page, starting from it.
 * - **A new page** takes a name, its project where the rail has chosen none,
 *   and tags, in a popover under New page, and is one commit through the
 *   record's patch write: its layout a template's, or a blank grid. A name the
 *   project holds, a page's or a template's, is refused by the commit, in the
 *   popover.
 * - **In place** (`inPlace`): a card's press shows its page in the library's
 *   own frame — its published version, as `<Studio.Page>` draws it — under a
 *   toolbar that leads with Back to library. With `inPlace.edit` an author
 *   switches the same page to the builder there (View · Edit), a page never
 *   published and a new page open in it, and More — on a card, in View and in
 *   Edit — duplicates a page, saves it as a template, and deletes it, asking
 *   first in a popover. The library waits under what it shows: Back returns to
 *   the cards as they were left. What the frame shows is the host's when it
 *   gives `shows` and `onShow`, else the library's own; the frame draws no
 *   title or breadcrumb.
 * - **Each source** lists its kind of entry alone. One scoped by nothing is
 *   refused here; one scoped to another kind, or to both — whose values only
 *   the page that runs its scope holds — is refused where the library is
 *   drawn, in its place, saying the scope to give it (east-workspace#1779).
 * - **For readers**, `pages` is left out: nothing writes, there is no
 *   Templates, New page, Edit or More, and the `rows` source is scoped to the
 *   published pages.
 *
 * Without `inPlace` the open page is the host's, which gives it to the page
 * library and to its `<Studio.Builder>` as `page` and changes it in `onOpen`:
 * the two are surfaces of their own — a `ui()` each — since a `<Studio.Builder>`
 * placed apart reads the pages record whole, and a surface that pages a record
 * never loads it whole (#1779). In place, the page and the builder read the
 * one entry they show by key, through the library's `rows` source. The page
 * library draws no border around itself.
 *
 * @param options - The bound record, the slice, the listed components, the project, what it opens and who to tell ({@link StudioLibraryOptions})
 * @returns An East expression of type `UIComponentType`
 * @throws {Error} When `slice` is left out, is not `{ slice: Slice.bindRecords(…) }`, has no `rows` source or one beside it other than `templates`, or a source does not page the pages record's entries scoped by what an entry is; when neither `inPlace` nor `onOpen` is given; when `inPlace.edit` is given without `pages`, or `pages` in place without `inPlace.edit`; when `shows` or `onShow` is given without `inPlace`, or `shows` without `onShow`; when a readers' library has a `templates` source, or its `rows` source is not scoped to the published pages; and when a source of `inPlace.sources` does not fit ({@link studioSources})
 *
 * @example
 * ```tsx
 * import { East, NullType } from "@elaraai/east";
 * import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Record, Studio, ui } from "@elaraai/e3-ui";
 *
 * // The page library, in place: an author browses, reads and edits the pages in its one frame.
 * export const library = ui("library", [], East.function([], UIComponentType, _$ => (
 *     <Reactive>{$ => {
 *         const components = $.let([kpiRail, revenueTrend, breakdownBars]);
 *         const pages      = $.let(Record.bind(d.pages));
 *         const rows       = $.let(Data.bindPaged(d.pages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
 *         const slice      = $.let(Slice.bindRecords("ops.library", {
 *             rows:      { source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title", "project", "tags"],
 *                          fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } } },
 *             templates: { source: rows, label: "Templates", scope: { kind: ["template"] }, search: ["title"], fields: { title: { label: "Name" } } },
 *         }));
 *         return <Studio.Library pages={pages} components={components} project="Ops console" slice={{ slice }}
 *             inPlace={{ edit: { env: "Staging", audience: "Field ops · 24 users", rollout: "Immediate" } }} />;
 *     }}</Reactive>
 * )));
 * ```
 *
 * @example
 * ```tsx
 * import { East, NullType } from "@elaraai/east";
 * import { Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Record, Studio, ui } from "@elaraai/e3-ui";
 *
 * // The page library, joined to a builder on a surface of its own: the surface holds the open page.
 * export const library = ui("library", [], East.function([], UIComponentType, _$ => (
 *     <Reactive>{$ => {
 *         const components = $.let([kpiRail, revenueTrend, breakdownBars]);
 *         const pages      = $.let(Record.bind(d.pages));
 *         const rows       = $.let(Data.bindPaged(d.pages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
 *         const slice      = $.let(Slice.bindRecords("ops.library", {
 *             rows:      { source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title", "project", "tags"],
 *                          fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } } },
 *             templates: { source: rows, label: "Templates", scope: { kind: ["template"] }, search: ["title"], fields: { title: { label: "Name" } } },
 *         }));
 *         const open       = $.let(State.bind([Studio.Types.Key], "studio.open", { project: "Ops console", page: "Overview" }));
 *         const go         = $.const(East.function([Studio.Types.Key], NullType, ($2, key) => { $2(open.write(key)); }));
 *         return <Studio.Library pages={pages} components={components} project="Ops console" slice={{ slice }}
 *             page={open.read()} onOpen={go} />;
 *     }}</Reactive>
 * )));
 * ```
 */
function createLibrary(options: StudioLibraryOptions): ExprType<UIComponentType> {
    const readers = options.pages === undefined;
    const inPlace = options.inPlace;
    if (inPlace === undefined && options.onOpen === undefined) {
        throw new Error("Studio.Library: a card's press must open its page somewhere — give `inPlace`, and the library shows it in its own frame; " +
            "or `onOpen`, which is told the page's key, and the host shows it in its builder");
    }
    if (inPlace?.edit !== undefined && readers) {
        throw new Error("Studio.Library: `inPlace.edit` shows a page in the builder, which saves and publishes through the pages record — " +
            "give `pages`, `Record.bind(pages)`; a library given none is its readers', and writes nothing");
    }
    if (inPlace !== undefined && inPlace.edit === undefined && !readers) {
        throw new Error("Studio.Library: in place, `pages` is what the builder its frame shows saves and publishes through, and what a new page, " +
            "a copy and a delete commit through — give `inPlace.edit` with it, `{}` will do; or omit `pages`, and the library is its readers'");
    }
    if (inPlace === undefined && (options.shows !== undefined || options.onShow !== undefined)) {
        throw new Error("Studio.Library: `shows` and `onShow` are what its frame shows in place — give `inPlace` with them; " +
            "a library joined to a builder elsewhere takes `page` and `onOpen`");
    }
    if (options.shows !== undefined && options.onShow === undefined) {
        throw new Error("Studio.Library: `shows` is given, so its host holds what the frame shows — give `onShow` too, which is told what a card's press, " +
            "Back to library and View · Edit ask for; or omit `shows`, and the library holds its own");
    }
    const call = readers ? READERS_SLICE_CALL : SLICE_CALL;
    // The slice's sources are the pages and — for an author — the templates: a source beside them is refused, naming it.
    const { slice, sources, chrome } = librarySlice(options.slice as RecordSlicesChromeOptions | undefined, readers
        ? { builder: "Studio.Library", names: ["rows"], what: "the published pages", call, cards: "the published pages" }
        : { builder: "Studio.Library", names: ["rows", "templates"], what: "the pages and the templates", call, cards: "the pages and the templates" });
    for (const name of sources.names) {
        libraryRows(slice, name, {
            builder: "Studio.Library", call, row: StudioEntryType, key: StudioKeyType,
            rows: "the pages record's entries", record: "the pages record, of Studio.Types.Pages",
        });
        const scoped = sliceSourceScopes(slice, name);
        // Each source lists one kind of entry: the pages, or the templates.
        if (!scoped.includes("kind")) {
            throw new Error(`Studio.Library: \`slice\`'s \`${name}\` source lists the ${KINDS[name]}s alone — scope it by what an entry is, ` +
                `scope: { kind: ["${KINDS[name]}"] }: ${call}`);
        }
        // A readers' library lists the published pages alone.
        if (readers && !scoped.includes("published")) {
            throw new Error("Studio.Library: with no `pages` it is its readers', who open published pages alone — scope its `rows` source to them, " +
                `scope: { kind: ["page"], published: [true] }: ${call}`);
        }
    }
    return StudioLibraryComponent.Root({
        // Of the bound record, its history and its patch write alone: nothing here reads the record whole.
        pages: options.pages === undefined ? none : some({ history: options.pages.history, commit: { patch: options.pages.commit.patch } }),
        slice: chrome,
        components: options.components,
        project: options.project,
        page: options.page === undefined ? none : some(options.page),
        onOpen: options.onOpen === undefined ? none : some(options.onOpen),
        inPlace: inPlace === undefined ? none : some({
            sources: studioSources("Studio.Library", inPlace.sources),
            alerts: inPlace.alerts === undefined ? none : some(alertsPayload(inPlace.alerts)),
            edit: inPlace.edit === undefined ? none : some({
                env: inPlace.edit.env === undefined ? none : some(inPlace.edit.env),
                audience: inPlace.edit.audience === undefined ? none : some(inPlace.edit.audience),
                rollout: inPlace.edit.rollout === undefined ? none : some(inPlace.edit.rollout),
            }),
        }),
        shows: options.shows === undefined ? none : some(options.shows),
        onShow: options.onShow === undefined ? none : some(options.onShow),
        id: options.id === undefined ? none : some(options.id),
    });
}

// ============================================================================
// Tag
// ============================================================================

/**
 * `<Studio.Library>` — the pages and the templates as cards, in a grid its rail
 * narrows, and where new pages start. See {@link createLibrary}.
 */
export const StudioLibrary: JsxTag<OptionsProps<typeof createLibrary>> = optionsTag(createLibrary);
