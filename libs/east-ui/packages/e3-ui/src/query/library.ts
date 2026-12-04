/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<Query.Library>` (#1063, #1761, #1890) — every saved query as a card, in a
 * grid its rail narrows, where new queries start, and — in place — where a
 * query is run and edited.
 *
 * The query library is an interface: the rail's chrome over the `rows` source
 * of its `slice` — the saved queries, paged through the record's indexes — the
 * data sources a query may read, and what it opens. The `QueryLibrary`
 * renderer draws it in a `BuilderFrame`: one toolbar holding the rail and New
 * query, over the cards. It has no pane: a card says what its query is, and a
 * query is edited — its tags too — in the builder.
 *
 * Its cards are read a window at a time through the record's indexes, and the
 * rail narrows them: it never reads the record whole.
 *
 * - **In place** (`inPlace`, #1897): a card's press runs its saved query once
 *   in the library's own frame and shows its result. With `inPlace.edit`, New
 *   query shows the builder there, and — given `queries` — an author edits a
 *   saved query there too. What the frame shows is its host's, when given
 *   (`shows`, `onShow`), else its own.
 * - **Joined to a builder elsewhere** (`onOpen`, as before): a card, and New
 *   query, tell the host, which shows the query in its builder on a surface
 *   of its own; the library opens nothing itself, writes nothing, and shares
 *   no store entry with a builder (#1668).
 * - **For readers** (no `queries`, #1899): nothing saves — no Edit on a saved
 *   query, no Save… and no More. They open and download the saved queries,
 *   and New query starts one of their own that runs and is never saved.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    FunctionType,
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
import { DataSourceType, dataSources, type BoundSource } from "../bind/sources.js";
import { libraryRows, librarySlice } from "../utils/record-sources.js";
import { viewsProp, type ViewsProp } from "../utils/views.js";
import { QueryResultViewType, QueryViewType } from "./builder.js";
import { QueryOpenType, openOf } from "./open.js";
import { QueriesWriteType, type QueriesHandle } from "./queries.js";
import { SavedQueryType } from "./types.js";

// ============================================================================
// Types
// ============================================================================

/**
 * What a query library's frame shows (#1897).
 *
 * @property library - The cards
 * @property view - A saved query's result, by the query's name: the query run once, as it opens
 * @property edit - A query in the builder: a saved one by its name, or a new one on a data source
 */
export const QueryShowsType = VariantType({
    library: NullType,
    view: StringType,
    edit: QueryOpenType,
});

/** Type representing what a query library's frame shows. */
export type QueryShowsType = typeof QueryShowsType;

/**
 * What the builder a query library shows in place is given, beside what the
 * library is: the views it offers.
 *
 * @property views - The query's views the builder offers; empty, both
 * @property resultViews - The result's views it offers, and a saved query's result in the frame; empty, both
 */
export const QueryLibraryEditType = StructType({
    views: ArrayType(QueryViewType),
    resultViews: ArrayType(QueryResultViewType),
});

/** Type representing what a query library's in-place builder is given. */
export type QueryLibraryEditType = typeof QueryLibraryEditType;

/**
 * A query library's in-place mode (#1897).
 *
 * @property edit - The builder: for New query, and — where the library is given `queries` — for a saved query; `none`, the library runs saved queries alone
 */
export const QueryLibraryInPlaceType = StructType({
    edit: OptionType(QueryLibraryEditType),
});

/** Type representing a query library's in-place mode. */
export type QueryLibraryInPlaceType = typeof QueryLibraryInPlaceType;

/**
 * The `QueryLibrary` renderer's payload — the query library's interface.
 *
 * @property queries - The saved queries record's write — its patch write and its history, and no read of it: the library reads the record through its slice alone; `none`, nothing saves
 * @property slice - The rail's chrome: the narrowing of the saved queries, whose `rows` source the renderer pages its cards through
 * @property datasets - The data sources a query may read, by the names it reads them
 * @property query - The query open in a builder elsewhere, whose card is marked; `none`, no card is marked
 * @property onOpen - Told when a query is asked for, with that query; `none`, the library shows it in place and tells nobody
 * @property inPlace - The in-place mode; `none`, the library opens nothing itself
 * @property shows - What the frame shows, where its host holds it; `none`, the library holds its own
 * @property onShow - Told what the frame shows as it changes; `none`, nobody is told
 * @property id - Keeps the library's frame apart from another's on its surface; `none` for the one library
 */
export const QueryLibraryPayloadType = StructType({
    queries: OptionType(QueriesWriteType),
    slice: RecordSlicesChromeType,
    datasets: ArrayType(DataSourceType),
    query: OptionType(QueryOpenType),
    onOpen: OptionType(FunctionType([QueryOpenType], NullType)),
    inPlace: OptionType(QueryLibraryInPlaceType),
    shows: OptionType(QueryShowsType),
    onShow: OptionType(FunctionType([QueryShowsType], NullType)),
    id: OptionType(StringType),
});

/** Type representing the `QueryLibrary` renderer's payload. */
export type QueryLibraryPayloadType = typeof QueryLibraryPayloadType;

// ============================================================================
// The renderer's carrier
// ============================================================================

/**
 * Internal {@link EastUI.component} carrier. The React renderer registers
 * against this in `@elaraai/e3-ui-components` via `implementUIComponent`.
 */
export const QueryLibraryComponent = EastUI.component("QueryLibrary", QueryLibraryPayloadType, { optional: true });

// ============================================================================
// <Query.Library>
// ============================================================================

/**
 * `<Query.Library>`'s in-place mode (#1897): a card's press runs its saved
 * query in the library's own frame.
 *
 * @property edit - The builder, shown in the frame — `{}` will do — with the views it offers
 */
export interface QueryLibraryInPlaceOptions {
    /**
     * The builder, shown in the library's frame: given — `{}` will do — New
     * query opens there, and, where the library is given `queries`, so does a
     * saved query's Edit and a copy once made. A library given no `queries`
     * is its readers': their new query runs and is never saved.
     */
    edit?: {
        /**
         * The query's views the builder offers: literal tags (`["visual"]`), `Query.Types.View` values, or an
         * expression of an array of them. Omitted, or empty as the page runs, both.
         */
        views?: ViewsProp<QueryViewType, "visual" | "jq">;
        /**
         * The result's views the builder offers, and a saved query's result in the frame: literal tags
         * (`["table"]`), `Query.Types.ResultView` values, or an expression of an array of them. Omitted, or empty as
         * the page runs, both.
         */
        resultViews?: ViewsProp<QueryResultViewType, "table" | "tree">;
    };
}

/**
 * `<Query.Library>` options.
 *
 * @property queries - The saved queries record, bound — `Record.bind(queries)`: what a Save, a copy and a delete commit through; omitted, nothing saves
 * @property datasets - The data sources a query may read: each name, as a query reads it, to its binding
 * @property slice - The narrowing: `{ slice: Slice.bindRecords(key, { rows: { source: Data.bindPaged(queries, { indexes }), … } }) }`
 * @property query - The query open in a builder elsewhere, whose card is marked: a saved query's name, or a `Query.Types.Open`
 * @property onOpen - Told when a query is asked for, with that query
 * @property inPlace - The in-place mode: a card's press runs its query in the library's own frame
 * @property shows - What the frame shows, where its host holds it
 * @property onShow - Told what the frame shows as it changes
 * @property id - Keeps the library's frame apart from another's, when a surface holds two
 */
export interface QueryLibraryOptions {
    /**
     * The saved queries record, bound — `Record.bind(queries)`: what the
     * in-place builder's Save…, a copy and a delete commit through, so it is
     * given with `inPlace.edit`. The library never reads it whole. Omitted,
     * the library is its readers' (#1899): no Edit on a saved query, no Save…
     * and no More — they open and download the saved queries, and with
     * `inPlace.edit` start a query of their own that is never saved.
     */
    queries?: QueriesHandle;
    /**
     * The data sources a query may read: each name, as a query reads it
     * (`orders` for `.orders`), to its `Data.bind`, `Data.bindPaged` or
     * `Record.bind` handle — the builder's own, so a query opens where its data
     * sources are bound.
     */
    datasets: Readonly<Record<string, BoundSource>>;
    /**
     * The narrowing, and where the cards come from: `slice={{ slice }}` over
     * `Slice.bindRecords(key, { rows: { source: Data.bindPaged(queries, {
     * indexes: [...] }), … } })`. Its `rows` source is the saved queries, paged
     * from their record through its indexes, and its rail — one, in the
     * toolbar — narrows them: by data source, by tag, by when a query was
     * saved, and by the start of a name. It has that one source. `Slice.bind`
     * and `Slice.bindRecord` are refused.
     */
    slice: RecordSlicesChromeOptions;
    /**
     * The query open in a builder elsewhere, whose card is marked — the value
     * the host gives its builder's `query`, in either form the builder takes
     * it: a saved query's name, or a `Query.Types.Open`. Omitted, no card is
     * marked.
     */
    query?: SubtypeExprOrValue<StringType | QueryOpenType>;
    /**
     * Told when a card or New query is pressed, with the query asked for: a
     * saved query as itself, or a new query on a data source. Without
     * `inPlace` the host shows it in its builder — it navigates, or writes the
     * state its builder's `query` reads — and the query library opens nothing
     * itself, so it is required. With `inPlace` it is optional: the library
     * shows the query, and a host that follows is told.
     */
    onOpen?: SubtypeExprOrValue<FunctionType<[QueryOpenType], NullType>>;
    /**
     * The in-place mode (#1897): a card's press runs its saved query once in
     * the library's own frame, under Back to library, and shows its result —
     * and, with `edit`, the builder shows there too. See
     * {@link QueryLibraryInPlaceOptions}.
     */
    inPlace?: QueryLibraryInPlaceOptions;
    /**
     * What the frame shows, where its host holds it — a route's params, so a
     * query has a link of its own and the browser's Back walks between them:
     * the library, a saved query's result, or a query in the builder. Given,
     * the frame shows this until the host changes it, so `onShow` is given
     * with it. Omitted, the library holds its own, kept in the browser for a
     * reload.
     */
    shows?: SubtypeExprOrValue<QueryShowsType>;
    /**
     * Told what the frame shows as it changes — a card's press, Back to
     * library, View · Edit — so the host draws its title or its breadcrumb
     * from it: the frame draws neither. A host that gives `shows` changes it
     * here.
     */
    onShow?: SubtypeExprOrValue<FunctionType<[QueryShowsType], NullType>>;
    /** Keeps the library's frame apart from another's — needed only when one surface holds two. */
    id?: string;
}

/** How a refusal writes the slice a query library takes. */
const SLICE_CALL = "slice={{ slice: Slice.bindRecords(key, { rows: { source: Data.bindPaged(queries, { indexes: [...] }), … } }) }}";

/**
 * Every saved query, as a card in a grid, where new queries start, and — in
 * place — where a query is run and edited.
 *
 * @remarks
 * - **The toolbar**, one row: the rail — the fields its `rows` source lists,
 *   its range and its search, its presets and `N of M queries` — then New
 *   query, which follows the rail: with one data source chosen it reads "New
 *   query on orders" and starts on it; with none or several it opens a menu
 *   of the bound data sources.
 * - **The cards**, a grid as many across as fit: a card a saved query, read a
 *   window at a time in the order e3 returns them — a wireframe of its query,
 *   its source and a bar a step; its name; its description (the author's,
 *   else the sentence generated from its steps); its tags; and a foot holding
 *   what it reads and gives and when it was saved, then what its press does —
 *   Open — and, for an author, Edit and More. A query whose data sources
 *   aren't bound here says why on its card, and doesn't open.
 * - **In place** (`inPlace`): a card's press runs its saved query once, as it
 *   opens, and its result fills the library's own frame as a Table or a Tree,
 *   with Download, under a toolbar that leads with Back to library; to read
 *   it again, open it again. With `inPlace.edit`, New query shows the builder
 *   there, and an author — the library given `queries` — switches a saved
 *   query to it (View · Edit), a copy opens in it, and More — on a card, in
 *   View and in Edit — duplicates a query and deletes it, asking first in a
 *   popover. The library waits under what it shows: Back returns to the cards
 *   as they were left. What the frame shows is the host's when it gives
 *   `shows` and `onShow`, else the library's own; the frame draws no title or
 *   breadcrumb.
 * - **For readers**, `queries` is left out: nothing saves. They open and
 *   download the saved queries, and their New query runs and is never saved —
 *   the builder with no Save… — which Recent brings back.
 *
 * Without `inPlace` the open query is the host's, which gives it to the query
 * library and to its `<Query.Builder>` as `query` and changes it in `onOpen`:
 * the two are surfaces of their own — a `ui()` each — since a
 * `<Query.Builder>` placed apart reads the saved queries whole, and a surface
 * that pages a record never loads it whole (#1779). In place, the result and
 * the builder work from the one saved query the library's row holds. The
 * query library draws no border around itself. Its data sources are the
 * surface's bindings: bind a large one with `Data.bindPaged`, which is
 * declared and never loaded whole.
 *
 * @param options - The data sources, the slice, the bound record, what it opens and who to tell ({@link QueryLibraryOptions})
 * @returns An East expression of type `UIComponentType`
 * @throws {Error} When `datasets` is empty, or a name is not a jq identifier; when `slice` is left out, is not `{ slice: Slice.bindRecords(…) }`, has no `rows` source or a source beside it, or its `rows` source does not page saved queries; when neither `inPlace` nor `onOpen` is given; when `queries` is given without `inPlace.edit`; when `shows` or `onShow` is given without `inPlace`, or `shows` without `onShow`
 *
 * @example
 * ```tsx
 * import { East } from "@elaraai/east";
 * import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Query, Record, ui } from "@elaraai/e3-ui";
 *
 * // The query library, in place: an author browses, runs and edits the saved queries in its one frame.
 * export const library = ui("query_library", [], East.function([], UIComponentType, _$ => (
 *     <Reactive>{$ => {
 *         const orders    = $.let(Data.bindPaged(d.orders));
 *         const customers = $.let(Data.bind(d.customers));
 *         const saved     = $.let(Record.bind(d.queries));
 *         const rows      = $.let(Data.bindPaged(d.queries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
 *         const slice     = $.let(Slice.bindRecords("analysis.library", {
 *             rows: {
 *                 source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
 *                 fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
 *             },
 *         }));
 *         return <Query.Library queries={saved} datasets={{ orders, customers }} slice={{ slice }} inPlace={{ edit: {} }} />;
 *     }}</Reactive>
 * )));
 * ```
 *
 * @example
 * ```tsx
 * import { East, NullType } from "@elaraai/east";
 * import { Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Query, ui } from "@elaraai/e3-ui";
 *
 * // The query library, joined to a builder on a surface of its own: the surface holds the open query.
 * export const library = ui("query_library", [], East.function([], UIComponentType, _$ => (
 *     <Reactive>{$ => {
 *         const orders    = $.let(Data.bindPaged(d.orders));
 *         const customers = $.let(Data.bind(d.customers));
 *         const rows      = $.let(Data.bindPaged(d.queries, { indexes: ["queries_by_source", "queries_by_tag", "queries_by_name", "queries_by_saved_at"] }));
 *         const slice     = $.let(Slice.bindRecords("analysis.library", {
 *             rows: {
 *                 source: rows, label: "Queries", range: "saved_at", search: ["name", "sources", "tags"],
 *                 fields: { name: { label: "Name" }, sources: { label: "Data source" }, tags: { label: "Tag" }, saved_at: { label: "Saved" } },
 *             },
 *         }));
 *         const open      = $.let(State.bind([Query.Types.Open], "queries.open", Query.open.saved("Top shipped orders, 2026")));
 *         const go        = $.const(East.function([Query.Types.Open], NullType, ($2, next) => { $2(open.write(next)); }));
 *         return <Query.Library datasets={{ orders, customers }} slice={{ slice }} query={open.read()} onOpen={go} />;
 *     }}</Reactive>
 * )));
 * ```
 */
function createLibrary(options: QueryLibraryOptions): ExprType<UIComponentType> {
    const inPlace = options.inPlace;
    if (inPlace === undefined && options.onOpen === undefined) {
        throw new Error("Query.Library: a card's press must open its query somewhere — give `inPlace`, and the library runs it in its own frame; " +
            "or `onOpen`, which is told the query, and the host shows it in its builder");
    }
    if (options.queries !== undefined && inPlace?.edit === undefined) {
        throw new Error("Query.Library: `queries` is what the builder its frame shows saves through — give `inPlace: { edit: {} }` with it; " +
            "a library joined to a builder elsewhere writes nothing, and one that runs saved queries alone takes no `queries`");
    }
    if (inPlace === undefined && (options.shows !== undefined || options.onShow !== undefined)) {
        throw new Error("Query.Library: `shows` and `onShow` are what its frame shows in place — give `inPlace` with them; " +
            "a library joined to a builder elsewhere takes `query` and `onOpen`");
    }
    if (options.shows !== undefined && options.onShow === undefined) {
        throw new Error("Query.Library: `shows` is given, so its host holds what the frame shows — give `onShow` too, which is told what a card's press, " +
            "Back to library and View · Edit ask for; or omit `shows`, and the library holds its own");
    }
    // The slice has the one source, the saved queries': a source beside it is refused, naming it.
    const { slice, chrome } = librarySlice(options.slice as RecordSlicesChromeOptions | undefined, {
        builder: "Query.Library", names: ["rows"], what: "the saved queries", call: SLICE_CALL, cards: "the saved queries",
    });
    libraryRows(slice, "rows", {
        builder: "Query.Library", call: SLICE_CALL, row: SavedQueryType, rows: "saved queries", record: "the saved queries record, of Query.Types.Saved",
    });
    return QueryLibraryComponent.Root({
        // Of the bound record, its history and its patch write alone: nothing here reads the record whole.
        queries: options.queries === undefined ? none : some({ history: options.queries.history, commit: { patch: options.queries.commit.patch } }),
        slice: chrome,
        datasets: dataSources("Query.Library", options.datasets),
        query: options.query === undefined ? none : some(openOf(options.query)),
        onOpen: options.onOpen === undefined ? none : some(options.onOpen),
        inPlace: inPlace === undefined ? none : some({
            edit: inPlace.edit === undefined ? none : some({
                views: viewsProp("Query.Library", QueryViewType, inPlace.edit.views, undefined, "inPlace.edit.views"),
                resultViews: viewsProp("Query.Library", QueryResultViewType, inPlace.edit.resultViews, undefined, "inPlace.edit.resultViews"),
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
 * `<Query.Library>` — every saved query, as a card in a grid, and where new
 * queries start. See {@link createLibrary}.
 */
export const QueryLibrary: JsxTag<OptionsProps<typeof createLibrary>> = optionsTag(createLibrary);
