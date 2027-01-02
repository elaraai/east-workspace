/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraStudioLibrary` — the renderer of the `StudioLibrary` extension
 * declared in `@elaraai/e3-ui` (#997, #1762, #1890): the page library, a
 * builder-frame component — one toolbar over a grid of cards, and no pane —
 * and, in place, the frame a page is read and edited in.
 *
 * - **The toolbar**, the frame's one row: Pages · Templates, where its slice
 *   has a `templates` source; the rail's fields of the view it shows, their
 *   search, the presets and the count; then, for an author, New page, which
 *   follows the rail shown (L12): with one project chosen it reads "New page
 *   in Ops console" and starts there; otherwise its popover asks for the
 *   project — a template's own, where it starts from one. The pages' project
 *   is no choice of the templates' rail.
 * - **The cards**, main: the pages — or the templates — the rail narrows to,
 *   in the order e3 pages them, as the shared paged gallery: as many across as
 *   fit, a window read and a screenful mounted at a time. A card is the
 *   Library's gallery card: a wireframe of its layout; its title; what it
 *   places — "KPI rail ×2 · Revenue trend"; its tags; and a foot holding its
 *   project and how many components it places, then what its press does.
 * - **Joined to a builder elsewhere** (`onOpen`, no `inPlace`): a press on a
 *   page's card, or ⏎ or Space with the keyboard on it, tells the host which
 *   page is asked for, in a turn of its own, and does nothing else; the page
 *   the host says is open is marked. Nothing on a card says Live or Draft
 *   (L9), and its foot says Open in builder.
 * - **In place** (`inPlace`, east-workspace#1893): the frame shows the
 *   library, a page or the builder, in turn, and the library waits under what
 *   it shows (`LibraryStage`). A card is a group of buttons: its press is its
 *   primary, which its foot names — Open, a page to read (`page-frame.tsx`'s
 *   View); Edit, for a page never published, which has nothing to read; Start
 *   a page, a template's. An author's card also says where its page stands —
 *   Live, Live · edited, Draft, in the builder's words — and holds Edit, the
 *   pen, and More, the page's actions (`page-actions.tsx`), at its foot's end.
 *   A published page's wireframe, summary and count are its live version's:
 *   what Open shows. What the frame shows is its host's when given (`shows`,
 *   `onShow`), else its own, kept for a reload (`useOpen`).
 * - **For readers** (no `pages`, east-workspace#1894): nothing writes — no
 *   Templates, New page, Edit, More or status — and a card's press opens its
 *   page to read.
 * - **New page**: in the edit popover under New page, a name, the project
 *   where the rail has chosen none, and tags; one commit through the record's
 *   patch write, the page the template's layout or a blank grid. A name the
 *   project holds — a page's or a template's — is refused by the commit, in the
 *   popover. Once it commits, the page opens in the builder in place, and the
 *   host is told the new page (L10).
 * - **What was done** to a page from its More — deleted, or deleted with
 *   alerts that could not be — is said in a band under the toolbar, until it
 *   is closed or something is opened.
 * - **Its sources' scope**: each view's source lists its kind of entry alone.
 *   One scoped by nothing is refused where the page is built; one scoped to
 *   another kind, or to both — which only the page that runs its scope tells —
 *   is refused here, in the library's place, saying the scope to give it
 *   (east-workspace#1779).
 *
 * It reads the record a window at a time, through the slice, and never whole:
 * a card is a row of a page e3 read, a page shown is one entry read by key,
 * and a write is a patch built from what its card, its frame and its popover
 * hold. It shares no store entry with a builder (#1668), and draws no border
 * around itself.
 *
 * It draws nothing of its own recipe's: the grid, a card and New page are the
 * `library` recipe's — the parts every library of cards shares
 * (`shared/slice-gallery.tsx`) — a card's media the snap grid's wireframe,
 * Pages · Templates the `seg` strip, New page's popover the edit popover's,
 * its fields the shared form's, and the frame's parts the `libraryFrame`
 * recipe's (`shared/library-frame.tsx`).
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box } from "@chakra-ui/react";
import { faEllipsis, faFileLines, faLayerGroup, faPen } from "@fortawesome/free-solid-svg-icons";
import {
    StringType, StructType, defaultValue, equalFor, equivalentFor, isValueOf, none, printFor, some, variant,
    type ValueTypeOf, type option,
} from "@elaraai/east";
import { Fields } from "@elaraai/east-ui";
import type { RecordSliceEntry } from "@elaraai/east-ui/internal";
import {
    StudioCellType, StudioEntryType, StudioKeyType, StudioLibraryComponent, StudioLibraryPayloadType, StudioShowsType,
    type StudioLibraryInPlaceType, type StudioPagesWriteType,
} from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, ChipMenu, FieldForm, SnapGridTiles, getSomeorUndefined, implementUIComponent, useFormatters, usePersistedState,
    type Formatters, type LibraryCardExtras, type LibraryItemValue, type SnapGridLayoutCell, type ToolbarItem,
} from "@elaraai/east-ui-components";
import { keptRead, useSlotStyles, type PagedLibraryGallery } from "@elaraai/east-ui-components/internal";
import { useEquivalent } from "../shared/equivalent.js";
import { useE3ConfigOptional } from "../platform/e3-config.js";
import { CardIconButton, LibraryNoticeBand, LibraryStage, type LibraryNotice, type ViewOrEdit } from "../shared/library-frame.js";
import { NamePopover } from "../shared/name-popover.js";
import { LeaveContext, type Leave } from "../shared/no-answer.js";
import { openCodec, tellHost, useOpen, useStillShown } from "../shared/open.js";
import { entryRow } from "../shared/records/entry-row.js";
import { Seg, SegMenu } from "../shared/schedule/segments.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { LibraryNewButton, SliceGallery, libraryCard, libraryGallery, scopedToOne, useLibraryRail, useRailValue } from "../shared/slice-gallery.js";
import { TagsFormType, TagsType, type Tags } from "../shared/tags-form.js";
import { writeRefusal } from "../shared/write-words.js";
import type { AlertsHandle } from "./alert-context.js";
import { builderHistoryKey } from "./builder.js";
import { useStudioMessages, type StudioMessages } from "./messages.js";
import { usePageActions, type PageRow } from "./page-actions.js";
import { layoutOf } from "./page-entry.js";
import { StudioEditFrame, StudioPageFrame, type StudioFrameAuthor } from "./page-frame.js";
import { pageStanding, type PageStanding } from "./page-status.js";
import { studioEast } from "./studio-east.js";
import { componentLeastHeights, leastSize } from "./visual/values.js";

/** The renderer's payload, decoded. */
type StudioLibraryValue = ValueTypeOf<typeof StudioLibraryComponent.schema>;
/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;
/** An entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;
/** One placement. */
type Cell = ValueTypeOf<typeof StudioCellType>;
/** The pages record's write: its history and its patch write, and no read of it. */
type PagesWrite = ValueTypeOf<typeof StudioPagesWriteType>;
/** What the library's frame shows: the cards, a page to read, or a page in the builder. */
type Shows = ValueTypeOf<typeof StudioShowsType>;
/** The sources a library in place lists: what a page's visuals read. */
type PlaceSources = ValueTypeOf<StudioLibraryInPlaceType>["sources"];
/** What the cards are: the pages, or the templates. */
type View = "pages" | "templates";
/** Where New page starts from while its popover is open: a template's card, or none — a blank grid. */
interface Starting {
    readonly from: PageRow | undefined;
}

/** The payload's equivalence: its data, and its functions by their IR and what they capture. */
const payloadEquivalent = equivalentFor(StudioLibraryPayloadType);
/**
 * Its write, who it tells, its in-place mode, the components and the slice, by the same equivalence: each kept while a
 * new payload's is equivalent (`useEquivalent`), so a press — which moves what shows alone — makes none of them again,
 * nor the cards, the rail and the reads over them.
 */
const pagesEquivalent = equivalentFor(StudioLibraryPayloadType.fields.pages);
const onOpenEquivalent = equivalentFor(StudioLibraryPayloadType.fields.onOpen);
const onShowEquivalent = equivalentFor(StudioLibraryPayloadType.fields.onShow);
const inPlaceEquivalent = equivalentFor(StudioLibraryPayloadType.fields.inPlace);
const componentsEquivalent = equivalentFor(StudioLibraryPayloadType.fields.components);
const sliceEquivalent = equivalentFor(StudioLibraryPayloadType.fields.slice);
const keyEqual = equalFor(StudioKeyType);
const textEqual = equalFor(StringType);

function isText(value: unknown): value is string {
    return isValueOf(value, StringType);
}

function isTags(value: unknown): value is Tags {
    return isValueOf(value, TagsType);
}
/** A card's key: its page's key, as East prints it. */
const printKey = printFor(StudioKeyType);
/** What the frame shows, as the browser keeps it and as one is told from another. */
const SHOWS = openCodec(StudioShowsType);
/** The frame showing its cards. */
const LIBRARY: Shows = variant("library", null);
/** What a library that shows nothing in place keeps of what its frame shows: nothing stands. */
const nothingStands = (): boolean => false;
/** What a library in place keeps of what its frame shows stands: the frame says so itself where the record holds no such page. */
const whateverStands = (): boolean => true;

/** Each view's source in the slice. */
const SOURCE: Readonly<Record<View, string>> = { pages: "rows", templates: "templates" };
/** The views, in the order Pages · Templates lists them. */
const VIEWS: readonly View[] = ["pages", "templates"];
/** What an entry is: what each view's source is scoped by. */
const KindType = StudioEntryType.fields.kind;
const KIND_FIELD = "kind";
/** The kind of entry each view's source lists alone. */
const KIND: Readonly<Record<View, ValueTypeOf<typeof KindType>>> = { pages: variant("page", null), templates: variant("template", null) };
/** The pages' field New page follows (L12): the one project the rail has chosen. */
const PROJECT_FIELD = "project";

/** What New page's form edits where the rail has chosen no project: the project, and the tags (`TagsFormType` where it has). */
const ProjectFormType = StructType({ project: StringType, tags: TagsType });
/** No tags. */
const NO_TAGS: Tags = defaultValue(TagsType);
/** No name is taken before the commit: the library holds no page's name, and the commit refuses one the project holds. */
const NONE_TAKEN: ReadonlySet<string> = new Set();

/** The view a viewer last showed, as storage keeps it. */
const readView = keptRead.record<{ view: View }>({ view: keptRead.oneOf("pages", "templates") });

/**
 * A page's row, as a source of the pages record reads it: its key and the entry it holds — the row it joins, or the
 * one its index carries (`entryRow`) — each checked of its type.
 *
 * @param entry - An entry of a page of the source
 * @returns The row; `undefined` for an entry that holds none, or a row of another type
 */
function pageRow(entry: RecordSliceEntry): PageRow | undefined {
    const row = entryRow(entry);
    return isValueOf(entry.key, StudioKeyType) && isValueOf(row, StudioEntryType) ? { key: entry.key as Key, entry: row as Entry } : undefined;
}

/** A placement holds no content in a wireframe: its frame alone. */
const noContent = () => null;

/** A wireframe's heights: a twelfth of the page's. */
const WIREFRAME_SCALE = 1 / 12;

/** Props of {@link LayoutWireframe}. */
interface LayoutWireframeProps {
    /** The layout's placements, in order. */
    readonly cells: readonly Cell[];
    /** Each listed component's declared least height, in px, by its key ({@link componentLeastHeights}). */
    readonly heights: ReadonlyMap<string, bigint>;
}

/**
 * A layout's wireframe — a card's media: the snap grid, a frame a placement, its groups nesting them across and down
 * (#1962), each tile at least its least size — a component's its own where it declares one, as the page draws it —
 * its heights at a twelfth of the page's.
 */
const LayoutWireframe = memo(function LayoutWireframe({ cells, heights }: LayoutWireframeProps) {
    const tiles = useMemo(() => cells.map((cell): SnapGridLayoutCell => {
        const least = leastSize(cell.content, cell.height, heights);
        return {
            key: cell.key, parent: cell.parent, width: cell.width, height: cell.height,
            direction: cell.content.type === "group" ? some(cell.content.value) : none,
            minWidth: least === undefined ? none : some(least.w), minHeight: least === undefined ? none : some(least.h),
            frame: true,
        };
    }), [cells, heights]);
    return <SnapGridTiles wireframe scale={WIREFRAME_SCALE} cells={tiles} content={noContent} />;
});

/**
 * An entry's card in a library joined to a builder elsewhere, as the Library's gallery card draws it: its title, and
 * Open while it is the page its host says is open, which is then the card marked; what it places; its tags; and a foot
 * holding its project and how many components it places, then Open in builder — or, on a template's, Start a page.
 *
 * @param row - The entry, and its key
 * @param view - Whether it is a page's card or a template's
 * @param open - Whether it is the page its host says is open
 * @param summary - What its layout places, in words
 * @param m - The words
 * @param words - The locale's formatters
 * @returns The card
 */
function entryItem(row: PageRow, view: View, open: boolean, summary: string, m: StudioMessages, words: Formatters): LibraryItemValue {
    const n = studioEast().placements(row.entry.draft.cells).length;
    return libraryCard({
        key: printKey(row.key), label: row.entry.title,
        sublabel: some(textEqual(summary, "") ? m.blankSummary() : summary),
        byline: some(m.entryByline({ project: row.key.project, placements: m.placements({ n, count: words.number(n) }) })),
        action: some(view === "pages" ? m.openInBuilder() : m.startFromTemplate()),
        open, openWord: m.openNow(), tags: row.entry.tags,
    });
}

/** What a card's press does in place: opens its page to read, opens it in the builder, or starts a page from its template. */
type Primary = "open" | "edit" | "start";

/** What a card in place says of its entry, worked out once an entry. */
interface CardFace {
    /** The layout it draws: a published page's live version — what Open shows — else its draft; a template's own. */
    readonly cells: Cell[];
    /** How many components the layout places: its placements that are not groups. */
    readonly placed: number;
    /** What the layout places, in words. */
    readonly summary: string;
    /** Where its page stands, for an author; `undefined` for a reader, and on a template's. */
    readonly standing: PageStanding | undefined;
    /** What its press does. */
    readonly primary: Primary;
}

/**
 * An entry's card in place (east-workspace#1893): its title and — for an author — where its page stands; what the layout
 * its press shows places; its tags; and a foot holding its project and how many components that layout places, then its
 * primary's words.
 *
 * @param row - The entry, and its key
 * @param face - What the card says of it
 * @param action - Its primary's words
 * @param m - The words
 * @param words - The locale's formatters
 * @returns The card
 */
function placeItem(row: PageRow, face: CardFace, action: string, m: StudioMessages, words: Formatters): LibraryItemValue {
    const n = face.placed;
    const standing = face.standing;
    return {
        ...libraryCard({
            key: printKey(row.key), label: row.entry.title,
            sublabel: some(textEqual(face.summary, "") ? m.blankSummary() : face.summary),
            byline: some(m.entryByline({ project: row.key.project, placements: m.placements({ n, count: words.number(n) }) })),
            action: some(action), open: false, openWord: m.openNow(), tags: row.entry.tags,
        }),
        status: standing === undefined ? none : some({ label: standing.label, tone: variant(standing.tone, null), ring: standing.ring }),
    };
}

/** What an author's card does beside its press: what its Edit and its More write through, and who is told. */
interface CardAuthor {
    /** The pages record's write. */
    readonly pages: PagesWrite;
    /** The alerts record, bound; `undefined` where the library was given none. */
    readonly alerts: AlertsHandle | undefined;
    /** The builder's storage key in the library's frame: where it keeps each page's history. */
    readonly editKey: string;
    /** Opens the card's entry in the builder. */
    readonly onEdit: (row: PageRow) => void;
    /** Told a copy of the card's entry was made, with the copy's key and whether it is a template's. */
    readonly onDuplicated: (row: PageRow, key: Key, template: boolean) => void;
    /** Told the card's entry was deleted, with what to say of it. */
    readonly onDeleted: (notice: LibraryNotice) => void;
}

/** Props of {@link CardEnd}. */
interface CardEndProps {
    /** The card's entry, and its key. */
    readonly row: PageRow;
    /** Whether it holds Edit: every card whose press is not Edit itself. */
    readonly pen: boolean;
    /** What its buttons write through, and who is told. */
    readonly author: CardAuthor;
}

/**
 * An author's card's quieter buttons, at its foot's end: Edit, the pen, which opens its entry in the builder; and More,
 * the entry's actions — Duplicate…, Save as template… and Delete… — its popovers hung from it.
 */
const CardEnd = memo(function CardEnd({ row, pen, author }: CardEndProps) {
    const m = useStudioMessages();
    const title = row.entry.title;
    const { onEdit, onDuplicated, onDeleted } = author;
    const duplicated = useCallback((key: Key, template: boolean) => onDuplicated(row, key, template), [onDuplicated, row]);
    const actions = usePageActions({
        row, pages: author.pages, alerts: author.alerts, template: true, historyKey: builderHistoryKey(author.editKey, row.key),
        onDuplicated: duplicated, onDeleted,
    });
    return (
        <>
            {pen && <CardIconButton label={m.editOf({ title })} icon={faPen} data="data-page-library-edit" onPress={() => onEdit(row)} />}
            {actions.hang(
                <ChipMenu bare label={m.moreFor({ title })} icon={faEllipsis} data="data-page-library-more" onSelect={actions.onSelect}>{actions.items}</ChipMenu>,
            )}
        </>
    );
});

/** What {@link useEntryGallery} draws its cards from. */
interface GalleryOptions {
    /** The pages, or the templates. */
    readonly view: View;
    /** The page its host says is open in a builder elsewhere: its card is marked where the library is joined to one. */
    readonly open: option<Key>;
    /** The listed components: what a summary names. */
    readonly components: StudioLibraryValue["components"];
    /** In place: the sources a page's visuals read — what an author's status compares its draft with its live version over — and an author's buttons; `undefined`, a library joined to a builder elsewhere. */
    readonly place: { readonly sources: PlaceSources; readonly author: CardAuthor | undefined } | undefined;
    /** Told the entry whose card was pressed. */
    readonly onPress: (row: PageRow) => void;
}

/**
 * A view's gallery: each entry the Library's gallery card ({@link entryItem}, or in place {@link placeItem}), its media
 * its layout's wireframe. A press on a card is told the entry its card was drawn from, so the library holds none of the
 * rows it draws. What a card says of its entry is worked out once an entry, and kept as the view and what shows move: a
 * press works out none again.
 *
 * @param options - The view, the open page, what the surface lists, the in-place mode, and the press
 * @returns The gallery the paged gallery draws
 */
function useEntryGallery({ view, open, components, place, onPress }: GalleryOptions): PagedLibraryGallery<PageRow> {
    const m = useStudioMessages();
    const words = useFormatters();
    const sources = place?.sources;
    const author = place?.author;
    const inPlace = place !== undefined;
    // Each listed component's declared least height: what a card's wireframe lays a placement of it out at, as the page does.
    const heights = useMemo(() => componentLeastHeights(components), [components]);
    const faceOf = useMemo(() => {
        const east = studioEast();
        const sourceNames = sources === undefined ? undefined : east.sourceNames(sources);
        const componentNames = east.componentNames(components);
        const faces = new WeakMap<Entry, CardFace>();
        return (row: PageRow): CardFace => {
            const held = faces.get(row.entry);
            if (held !== undefined) return held;
            const entry = row.entry;
            const template = entry.kind.type === "template";
            const published = entry.live.type === "some";
            // In place a published page's card draws what Open shows: its live version. Joined, a card draws the draft.
            const cells = (inPlace ? layoutOf(entry, "live") : undefined)?.cells ?? entry.draft.cells;
            const face: CardFace = {
                cells,
                placed: east.placements(cells).length,
                summary: east.layoutSummary(components, cells),
                standing: author === undefined || sourceNames === undefined || template ? undefined : pageStanding(entry, east, sourceNames, componentNames, m),
                // A page never published has nothing to read: an author's press is Edit.
                primary: template ? "start" : published || author === undefined ? "open" : "edit",
            };
            faces.set(entry, face);
            return face;
        };
    }, [components, sources, author, inPlace, m]);
    const actionOf = useCallback((primary: Primary): string => (primary === "open" ? m.openAction() : primary === "edit" ? m.editPage() : m.startPageAction()), [m]);
    return useMemo((): PagedLibraryGallery<PageRow> => libraryGallery({
        item: (row) => (inPlace
            ? placeItem(row, faceOf(row), actionOf(faceOf(row).primary), m, words)
            : entryItem(row, view, view === "pages" && open.type === "some" && keyEqual(open.value, row.key), faceOf(row).summary, m, words)),
        media: (row) => <LayoutWireframe cells={faceOf(row).cells} heights={heights} />,
        // In place a card is a group of buttons: its press its primary's, named for its card; an author's Edit and More after it.
        ...(inPlace ? {
            extras: (row): LibraryCardExtras => {
                const primary = faceOf(row).primary;
                const end: ReactNode = author === undefined ? undefined : <CardEnd row={row} pen={primary !== "edit"} author={author} />;
                return { actions: { name: m.cardActionOf({ action: actionOf(primary), title: row.entry.title }), end } };
            },
        } : {}),
        onOpen: (_key, row) => onPress(row),
    }), [view, open, faceOf, actionOf, inPlace, author, onPress, heights, m, words]);
}

/** Props of {@link NewPage}. */
interface NewPageProps {
    /** Its full words, or its plus alone: the toolbar's folded form. */
    readonly labelled: boolean;
    /** The one project the rail has chosen (L12); `undefined` while it has chosen none, or several. */
    readonly fixed: string | undefined;
    /** Where it starts from while its popover is open; `undefined` while it is closed. */
    readonly starting: Starting | undefined;
    /** Opens its popover from a blank grid, or closes it. */
    readonly onStarting: (next: Starting | undefined) => void;
    /** The project its popover offers while the rail has chosen none. */
    readonly home: string;
    /** Makes the page: its key, the layout it starts from and its tags — resolving to what refused it, or `undefined` once it is made. */
    readonly onCreate: (key: Key, from: PageRow | undefined, tags: Tags) => Promise<string | undefined>;
}

/**
 * New page (L12), and its popover: a name, the project where the rail has chosen none — the template's, else the
 * library's own — and tags, over Cancel and Create page. It hangs from the button, however it opens.
 */
function NewPage({ labelled, fixed, starting, onStarting, home, onCreate }: NewPageProps) {
    const m = useStudioMessages();
    const edit = useSlotStyles("sliceEdit");
    const label = fixed === undefined ? m.newPage() : m.newPageIn({ project: fixed });
    const open = starting !== undefined;
    // The form as it was last told — a tag typed and left for Create is told as the press lands, whether or not the
    // popover has drawn again by then. Each opening starts from the project it offers, and no tags.
    const offered = starting?.from?.key.project ?? home;
    const [form, setForm] = useState({ project: offered, tags: NO_TAGS });
    const latest = useRef(form);
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) setForm({ project: offered, tags: NO_TAGS });
    }
    useLayoutEffect(() => {
        latest.current = form;
    }, [form]);
    const specs = useMemo(() => (fixed === undefined
        ? Fields.specs(ProjectFormType, { project: Fields.text({ label: m.pageProject() }), tags: Fields.tags({ label: m.tags(), help: m.pageTagsHelp() }) })
        : Fields.specs(TagsFormType, { tags: Fields.tags({ label: m.tags(), help: m.pageTagsHelp() }) })), [fixed, m]);
    const value = useMemo(() => (fixed === undefined ? form : { tags: form.tags }), [fixed, form]);
    const onField = useCallback((path: readonly string[], next: unknown) => {
        if (textEqual(path[0] ?? "", "project")) {
            if (!isText(next)) return;
            latest.current = { ...latest.current, project: next };
            setForm(latest.current);
        } else if (isTags(next)) {
            latest.current = { ...latest.current, tags: next };
            setForm(latest.current);
        }
    }, []);
    const create = (name: string) => {
        const project = (fixed ?? latest.current.project).trim();
        if (textEqual(project, "")) return Promise.resolve(m.pageProjectMissing());
        return onCreate({ project, page: name }, starting?.from, latest.current.tags);
    };
    return (
        <NamePopover
            open={open}
            onOpenChange={(next) => onStarting(next ? { from: undefined } : undefined)}
            trigger={<LibraryNewButton label={label} labelled={labelled} data-page-library-new={fixed ?? ""} />}
            label={fixed === undefined ? m.newPage() : <>{m.newPage()} · <Box as="span" css={edit.clauseField}>{fixed}</Box></>}
            placeholder={m.pageName()}
            initial=""
            taken={NONE_TAKEN}
            missing={m.pageNameMissing()}
            nameTaken={(name) => m.nameTaken({ name })}
            confirm={m.createPage()}
            cancel={m.cancel()}
            noAnswer={m.writeNoAnswer()}
            onConfirm={create}
        >
            <Box as="span" css={edit.hint} data-page-library-from="">{m.startsFrom({ template: starting?.from?.entry.title })}</Box>
            <Box data-page-library-form="">
                {/* Live: a project typed is told as it is typed, so Create — a press that may move no focus — reads it. */}
                <FieldForm specs={specs} value={value} onChange={onField} live />
            </Box>
        </NamePopover>
    );
}

/** Props of {@link EastChakraStudioLibrary}. */
export interface EastChakraStudioLibraryProps {
    /** The payload, decoded. */
    value: StudioLibraryValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * Renders the page library — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The page library
 */
export const EastChakraStudioLibrary = memo(function EastChakraStudioLibrary({ value, storageKey }: EastChakraStudioLibraryProps) {
    const m = useStudioMessages();
    const id = getSomeorUndefined(value.id);
    const libraryKey = id === undefined ? "studio.library" : `studio.library.${id}`;
    // Its write, who to tell, the components, the slice and its in-place mode: each the payload's last one while a new
    // payload's is equivalent, so a press, which moves what shows alone, makes none of them again.
    const write = getSomeorUndefined(useEquivalent(value.pages, pagesEquivalent));
    const onOpen = getSomeorUndefined(useEquivalent(value.onOpen, onOpenEquivalent));
    const onShow = getSomeorUndefined(useEquivalent(value.onShow, onShowEquivalent));
    const place = getSomeorUndefined(useEquivalent(value.inPlace, inPlaceEquivalent));
    const components = useEquivalent(value.components, componentsEquivalent);
    const chrome = useEquivalent(value.slice, sliceEquivalent);
    const parts = useMemo(() => ({ pages: sourcePart(chrome, SOURCE.pages), templates: sourcePart(chrome, SOURCE.templates) }), [chrome]);
    // A view whose source is scoped to another kind of entry, or to both: the scope's values are the page's, which may be
    // an expression's, so the build refuses only one scoped by nothing (east-workspace#1779).
    const misscoped = useMemo(() => VIEWS.find((v) => {
        const part = parts[v];
        return part !== undefined && !scopedToOne(part.config.scope, KIND_FIELD, KindType, KIND[v]);
    }), [parts]);
    // In place, the builder: an author's, given the record's write and edit enabled together.
    const edit = place?.edit === true;
    const alerts = place === undefined ? undefined : getSomeorUndefined(place.alerts);
    const editKey = `${storageKey}.${libraryKey}.edit`;
    // Scope persisted library state (open page, Pages/Templates tab) by workspace so different workspaces stay isolated (#1963).
    const e3 = useE3ConfigOptional();
    const workspaceScope = e3 === null ? "" : `${e3.apiUrl}|${e3.repo ?? ""}|${e3.workspace ?? ""}`;
    const scopedKey = (key: string) => (workspaceScope === "" ? key : `${key}@${encodeURIComponent(workspaceScope)}`);

    // The view shown: the pages, or — where an author's slice has them — the templates; the viewer's, kept.
    const { state: kept, setState: setKept } = usePersistedState<{ view: View }>(scopedKey(`${storageKey}.${libraryKey}.view`), { view: "pages" }, readView);
    const view: View = parts.templates === undefined || write === undefined ? "pages" : kept.view;
    const pickView = useCallback((next: View) => setKept({ view: next }), [setKept]);
    const shown = parts[view];

    // What the frame shows (east-workspace#1893): its host's when given, else its own, kept for a reload. A library that
    // shows nothing in place shows its cards alone, and a readers' never the builder.
    const [asked, show] = useOpen({
        codec: SHOWS, storageKey: scopedKey(`${storageKey}.${libraryKey}.shows`), given: value.shows, first: LIBRARY,
        stands: place === undefined ? nothingStands : whateverStands, onOpen: onShow,
    });
    const shows = useMemo((): Shows => (place === undefined ? LIBRARY
        : asked.type === "edit" && (write === undefined || !edit) ? variant("page", asked.value) : asked), [place, asked, write, edit]);
    // Trail of pages opened via "Open a page" clicks so readers can return via in-app Back or browser Back (#1963).
    const [trail, setTrail] = useState<readonly Key[]>([]);
    const trailRef = useRef(trail);
    trailRef.current = trail;
    // The card that opened what shows, which takes the focus as the library shows again; and what was done to a page from
    // its More, said under the toolbar until it is closed or something is opened.
    const [opened, setOpened] = useState<string | undefined>(undefined);
    const [notice, setNotice] = useState<LibraryNotice | undefined>(undefined);
    useEffect(() => {
        if (shows.type !== "library") setNotice(undefined);
    }, [shows.type]);
    const go = useCallback((next: Shows, keepTrail = false) => {
        if (next.type !== "library") setNotice(undefined);
        if (!keepTrail) setTrail([]);
        show(next);
    }, [show]);
    const back = useCallback(() => go(LIBRARY), [go]);
    const backToPrevious = useCallback(() => {
        const current = trailRef.current;
        if (current.length === 0) return;
        const prev = current[current.length - 1]!;
        setTrail(current.slice(0, -1));
        go(variant("page", prev), true);
    }, [go]);
    useEffect(() => {
        if (typeof window === "undefined") return;
        const onPopState = () => {
            if (trailRef.current.length > 0) backToPrevious();
        };
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [backToPrevious]);
    // A write's answer may take a while, and its popover be left meanwhile: who has opened something else since the press
    // (`from`) stays there, and the notice says what became of it.
    const still = useStillShown(SHOWS, shows);
    const madeElsewhere = useCallback((from: Shows, name: string): boolean => {
        if (still(from)) return false;
        setNotice({ status: "success", text: m.writeMade({ name }) });
        return true;
    }, [still, m]);
    const leave = useMemo((): Leave => ({ close: m.writeClose(), refusedLate: (text) => setNotice({ status: "error", text }) }), [m]);
    const onDeleted = useCallback((from: Shows, said: LibraryNotice) => {
        if (still(from)) {
            setTrail([]);
            show(LIBRARY);
        }
        setNotice(said);
    }, [show, still]);
    // A copy opens in the builder; the host is told of a new page, as New page tells it.
    const onDuplicated = useCallback((from: Shows, key: Key, template: boolean) => {
        if (madeElsewhere(from, key.page)) return;
        go(variant("edit", key));
        if (!template) tellHost(onOpen, key);
    }, [go, onOpen, madeElsewhere]);

    // The rail, the shown view's source's fields alone, each source counted in its noun; then New page, which follows it.
    const nouns = useMemo(() => ({ [SOURCE.pages]: m.pageNoun().plural, [SOURCE.templates]: m.templateNoun().plural }), [m]);
    const hidden = useMemo(() => chrome.slice.parts.filter((part) => part.source !== SOURCE[view])
        .flatMap((part) => part.slice.config.fields.map((field) => `${part.source}.${field.fieldId}`)), [chrome, view]);
    const rail = useLibraryRail(chrome, nouns, hidden);
    // New page follows the rail shown (L12): over the templates, their own project's choice — which their rail rarely
    // offers — and never the pages', a chip the view hides (east-workspace#1779).
    const fixed = useRailValue(shown, PROJECT_FIELD);

    // New page: open from a blank grid by its button, or from a template by its card. Made, it is one commit; in place it
    // opens in the builder, and the host is told of it (L10).
    const [starting, setStarting] = useState<Starting | undefined>(undefined);
    const inPlace = place !== undefined;
    const onCreate = useCallback(async (key: Key, from: PageRow | undefined, tags: Tags): Promise<string | undefined> => {
        // A readers' library draws no New page.
        if (write === undefined) return undefined;
        const east = studioEast();
        const outcome = await write.commit.patch("", east.newPage(key, key.page, from === undefined ? none : some(from.entry.draft), tags));
        // A conflict is a name the project holds — before the popover opened, or since: the library holds no page's name
        // to refuse it by sooner, so it says the name is taken, never that another write took it first.
        if (outcome.type === "conflict") return m.nameTaken({ name: key.page });
        const refused = writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, key.page));
        if (refused.type === "some") return refused.value;
        if (madeElsewhere(LIBRARY, key.page)) return undefined;
        if (inPlace) {
            setOpened(from === undefined ? undefined : printKey(from.key));
            go(variant("edit", key));
        }
        tellHost(onOpen, key);
        return undefined;
    }, [write, inPlace, go, onOpen, m, madeElsewhere]);

    // A press on a template's card opens New page from it. On a page's: joined to a builder elsewhere, it asks the host for
    // the page; in place, it shows the page — to read, or, for an author's page never published, in the builder.
    const authors = write !== undefined && edit;
    const onPress = useCallback((row: PageRow) => {
        if (row.entry.kind.type === "template") {
            setStarting({ from: row });
            return;
        }
        if (inPlace) {
            setOpened(printKey(row.key));
            go(variant(row.entry.live.type === "some" || !authors ? "page" : "edit", row.key));
        }
        tellHost(onOpen, row.key);
    }, [inPlace, authors, go, onOpen]);
    // An author's card's own buttons, in place.
    const cardAuthor = useMemo((): CardAuthor | undefined => (write === undefined || !edit ? undefined : {
        pages: write, alerts, editKey,
        onEdit: (row) => {
            setOpened(printKey(row.key));
            go(variant("edit", row.key));
        },
        onDuplicated: (row, key, template) => {
            if (still(LIBRARY)) setOpened(printKey(row.key));
            onDuplicated(LIBRARY, key, template);
        },
        onDeleted: (said) => onDeleted(LIBRARY, said),
    }), [write, edit, alerts, editKey, go, still, onDuplicated, onDeleted]);
    const sources = place?.sources;
    const cards = useMemo(() => (sources === undefined ? undefined : { sources, author: cardAuthor }), [sources, cardAuthor]);
    const gallery = useEntryGallery({ view, open: value.page, components, place: cards, onPress });
    const empty = useMemo(() => (view === "pages" ? { title: m.noPages(), description: m.noPagesHint() } : { title: m.noTemplates(), description: m.noTemplatesHint() }), [view, m]);
    const narrowed = useMemo(() => ({ title: m.noneMatch({ templates: view === "templates" }), description: m.noneMatchHint({ templates: view === "templates" }) }), [view, m]);

    const toolbar = useMemo((): ReadonlyArray<ToolbarItem> => {
        const items = [
            { key: "pages", label: m.pages(), icon: faFileLines },
            { key: "templates", label: m.templates(), icon: faLayerGroup },
        ] as const;
        const newPage = (labelled: boolean) => (
            <NewPage key={labelled ? "full" : "compact"} labelled={labelled} fixed={fixed} starting={starting} onStarting={setStarting} home={value.project} onCreate={onCreate} />
        );
        return [
            ...(parts.templates === undefined || write === undefined ? [] : [{
                key: "studio-library-view",
                forms: [
                    <Seg key="strip" label={m.libraryView()} name="view" scope="studio-library" items={items} active={view} onPick={pickView} />,
                    <SegMenu key="menu" label={m.libraryView()} name="view" scope="studio-library" items={items} active={view} onPick={pickView} />,
                ],
                version: view,
            }]),
            ...rail,
            // A readers' library writes nothing: no New page. On phone, fold "+ New page" to its compact "+" icon button (#1963).
            ...(write === undefined ? [] : [{ key: "studio-library-new", side: "end" as const, held: starting !== undefined, forms: [newPage(true), newPage(false)], phone: { form: newPage(false) }, version: fixed }]),
        ];
    }, [parts.templates, write, view, pickView, rail, fixed, starting, value.project, onCreate, m]);

    // What shows in the library's place: a page to read, or — for an author — the builder over it.
    const frameAuthor = useMemo((): StudioFrameAuthor | undefined => {
        if (write === undefined || !edit || shows.type === "library") return undefined;
        const key = shows.value;
        return {
            pages: write, editKey,
            onDuplicated: (copy, template) => onDuplicated(shows, copy, template),
            onDeleted: (said) => onDeleted(shows, said),
            onSwitch: (next: ViewOrEdit) => go(variant(next === "view" ? "page" : "edit", key)),
        };
    }, [write, edit, shows, editKey, onDuplicated, onDeleted, go]);
    // A page a visual's click opens shows in the frame, to read; push the source page onto the back trail & browser history (#1963).
    const openPage = useCallback((key: Key) => {
        if (shows.type === "page" && !keyEqual(shows.value, key)) {
            setTrail((prev) => [...prev, shows.value]);
            if (typeof window !== "undefined") {
                try { window.history.pushState({ studioTrail: true }, ""); } catch { /* ignore history errors in sandboxed frames */ }
            }
            go(variant("page", key), true);
        } else {
            go(variant("page", key));
        }
        tellHost(onOpen, key);
    }, [shows, go, onOpen]);
    const openInBuilder = useCallback((key: Key) => go(variant("edit", key)), [go]);
    const pagesPart = parts.pages;
    const previousPage = trail.length > 0 ? trail[trail.length - 1] : undefined;
    const previous = useMemo(() => (previousPage === undefined ? undefined : {
        label: m.backToPage({ page: previousPage.page }),
        onBack: backToPrevious,
    }), [previousPage, m, backToPrevious]);
    const framed = useMemo((): ReactNode | undefined => {
        if (place === undefined || pagesPart === undefined || shows.type === "library") return undefined;
        const key = shows.value;
        if (shows.type === "edit" && frameAuthor !== undefined && edit) {
            return <StudioEditFrame key={`edit:${printKey(key)}`} part={pagesPart} page={key} alerts={alerts} author={frameAuthor} onBack={back} onOpen={openInBuilder}
                parts={{ components, sources: place.sources, project: value.project, id: value.id }} />;
        }
        return <StudioPageFrame key={`page:${printKey(key)}`} part={pagesPart} page={key} parts={{ components, sources: place.sources }} alerts={alerts} author={frameAuthor}
            onBack={back} previous={previous} onOpen={openPage} storageKey={`${storageKey}.${libraryKey}.shown`} />;
    }, [place, pagesPart, shows, frameAuthor, edit, alerts, back, previous, openInBuilder, openPage, components, value.project, value.id, storageKey, libraryKey]);

    if (misscoped !== undefined) {
        const templates = misscoped === "templates";
        return <BannerView status="error" title={m.sourceKind({ templates })} description={m.sourceKindHint({ templates })} />;
    }
    const band = notice === undefined ? undefined : <LibraryNoticeBand notice={notice} onDismiss={() => setNotice(undefined)} />;
    const library = (
        <BuilderFrame storageKey={`${storageKey}.${libraryKey}.frame`} label={m.pageLibrary()} toolbar={toolbar} banners={band}>
            {shown !== undefined && (
                <SliceGallery key={view} part={shown} id={`${libraryKey}.${view}`} gallery={gallery} decode={pageRow} empty={empty} narrowed={narrowed} />
            )}
        </BuilderFrame>
    );
    return (
        <LeaveContext.Provider value={leave}>
            {/* Joined to a builder elsewhere, the library is its frame alone, as it was. */}
            {place === undefined ? library : <LibraryStage shown={framed} opened={opened} notice={band}>{library}</LibraryStage>}
        </LeaveContext.Provider>
    );
}, (prev, next) => payloadEquivalent(prev.value, next.value) && prev.storageKey === next.storageKey);

implementUIComponent(StudioLibraryComponent, EastChakraStudioLibrary);
