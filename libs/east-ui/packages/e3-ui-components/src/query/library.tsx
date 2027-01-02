/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraQueryLibrary` — the renderer of the `QueryLibrary` extension
 * declared in `@elaraai/e3-ui` (#1063, #1761, #1890): the query library, a
 * builder-frame component — one toolbar over a grid of cards, and no pane —
 * and, in place, the frame a saved query is run and edited in.
 *
 * - **The toolbar**, the frame's one row: the rail over the library's slice —
 *   its fields' chips, its search, its presets and its count — then New query,
 *   which follows it (L11): with one bound data source chosen it reads "New
 *   query on orders" and starts on it; with none or several it opens a menu of
 *   the bound data sources.
 * - **The cards**, main: the saved queries the rail narrows to, in the order
 *   e3 pages them, as the shared paged gallery — as many across as fit, a
 *   window read and a screenful mounted at a time. A card is the Library's
 *   gallery card, drawn by the Library ({@link queryItem}): a wireframe of the
 *   query, its source and a bar per step; its name; its description — the
 *   author's, else the sentence generated from its steps; its tags; and a foot
 *   holding what it reads and gives and when it was saved, then what its press
 *   does. One whose data sources aren't bound here says why, in the warning
 *   tone, and takes no press.
 * - **Joined to a builder elsewhere** (`onOpen`, no `inPlace`): a press on a
 *   card, or ⏎ or Space with the keyboard on it, tells the host which query is
 *   asked for, in a turn of its own, and does nothing else; the query the host
 *   says is open is marked, and a card's foot says Open in builder.
 * - **In place** (`inPlace`, east-workspace#1897): the frame shows the library,
 *   a query's result or the builder, in turn, and the library waits under what
 *   it shows (`LibraryStage`). A card is a group of buttons: its press is
 *   Open, which runs the query once and shows its result (`query-frame.tsx`'s
 *   View); an author's card also holds Edit, the pen, and More, the query's
 *   actions (`query-actions.tsx`), at its foot's end — one that can't open
 *   here keeps More, to delete it. New query opens the builder in the frame.
 *   What the frame shows is its host's when given (`shows`, `onShow`), else
 *   its own, kept for a reload (`useOpen`).
 * - **For readers** (no `queries`, east-workspace#1899): nothing saves — no
 *   Edit on a saved query, no More — and New query, where the library is given
 *   its builder, starts a query they run and never save.
 * - **What was done** to a query from its More — deleted — is said in a band
 *   under the toolbar, until it is closed or something is opened.
 *
 * It reads no dataset, and never the saved queries whole: a card's query is a
 * row of a page e3 read, a query shown is one entry read by key, and a write
 * is a patch built from what its card, its frame and its popover hold. It
 * shares no store entry with a builder (#1668).
 *
 * Its wireframe's and New query's styles are the `queryLibrary` recipe's, the
 * grid and a card the `library` recipe's, its button the `button` recipe's,
 * its menu the `menu`'s, and the frame's parts the `libraryFrame` recipe's
 * (`shared/library-frame.tsx`).
 *
 * @packageDocumentation
 */

import { createContext, memo, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Box, Menu as ChakraMenu, Portal } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { faEllipsis, faPen } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor, equivalentFor, fromEastTypeValue, isValueOf, none, some, variant, type ValueTypeOf, type option } from "@elaraai/east";
import { QueryLibraryComponent, QueryLibraryPayloadType, QueryShowsType, SavedQueryType, queryKeys } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, ChipMenu, getSomeorUndefined, implementUIComponent,
    type LibraryCardExtras, type LibraryItemValue, type ToolbarItem,
} from "@elaraai/east-ui-components";
import type { RecordSliceEntry } from "@elaraai/east-ui/internal";
import { useSlotStyles, type PagedLibraryGallery, type SlotStyles } from "@elaraai/east-ui-components/internal";
import { useEquivalent } from "../shared/equivalent.js";
import { CardIconButton, LibraryNoticeBand, LibraryStage, type LibraryNotice, type ViewOrEdit } from "../shared/library-frame.js";
import { entryRow } from "../shared/records/entry-row.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { LeaveContext, type Leave } from "../shared/no-answer.js";
import { openCodec, tellHost, useOpen, useStillShown } from "../shared/open.js";
import { LibraryNewButton, SliceGallery, libraryCard, libraryGallery, useLibraryRail, useRailValue } from "../shared/slice-gallery.js";
import { shownViews } from "../shared/views.js";
import { queryAbout, refusalGlyph, whenWords, type QueryAbout } from "./about.js";
import { sourceKind } from "./datasets-tab.js";
import { useQueryRoot } from "./hooks.js";
import type { QueryWords } from "./model/words.js";
import type { QueryRoot } from "./one-shot.js";
import { newQuery, type QueryOpen } from "./open-query.js";
import { useQueryActions } from "./query-actions.js";
import { QueryEditFrame, QueryResultFrame, useRailTags, type QueryFrameAuthor } from "./query-frame.js";
import type { ResultView } from "./results.js";
import type { QueriesWrite, SavedQuery } from "./session.js";
import type { QueryView } from "./toolbar.js";
import { useQueryWords } from "./words.js";

/** The renderer's payload, decoded. */
type QueryLibraryValue = ValueTypeOf<typeof QueryLibraryComponent.schema>;
/** What the library's frame shows: the cards, a saved query's result, or a query in the builder. */
type Shows = ValueTypeOf<typeof QueryShowsType>;

/** The payload's equivalence: its data, and its functions by their IR and what they capture. */
const payloadEquivalent = equivalentFor(QueryLibraryPayloadType);
/**
 * Its write, who it tells, its in-place mode and the slice's chrome, by the same equivalence: each kept while a new
 * payload's is equivalent (`useEquivalent`), so a press — which moves what shows alone — makes none of them again, nor
 * the cards, the rail and the reads over them.
 */
const queriesEquivalent = equivalentFor(QueryLibraryPayloadType.fields.queries);
const onOpenEquivalent = equivalentFor(QueryLibraryPayloadType.fields.onOpen);
const onShowEquivalent = equivalentFor(QueryLibraryPayloadType.fields.onShow);
const inPlaceEquivalent = equivalentFor(QueryLibraryPayloadType.fields.inPlace);
const sliceEquivalent = equivalentFor(QueryLibraryPayloadType.fields.slice);
const nameEqual = equalFor(StringType);
/** What the frame shows, as the browser keeps it and as one is told from another. */
const SHOWS = openCodec(QueryShowsType);
/** The frame showing its cards. */
const LIBRARY: Shows = variant("library", null);
/** What a library that shows nothing in place keeps of what its frame shows: nothing stands. */
const nothingStands = (): boolean => false;
/** What a library in place keeps of what its frame shows stands: the frame says so itself where the record holds no such query. */
const whateverStands = (): boolean => true;

/** The saved query's field that holds the names of the data sources it reads: what the rail's Data source filter narrows by. */
const SOURCES_FIELD = "sources";
/** How many of a query's steps its wireframe draws before it counts the rest: what a card's media holds. */
const WIRE_STEPS = 4;
/** The query's views, and the result's, in their switches' order. */
const QUERY_VIEWS: readonly QueryView[] = ["visual", "jq"];
const RESULT_VIEWS: readonly ResultView[] = ["table", "tree"];
/** No views named: every one is offered. */
const EVERY_VIEW: readonly { readonly type: string }[] = [];

/** What the library's parts read: the root, the words, and who to tell. */
interface QueryLibraryFacts {
    readonly root: QueryRoot;
    readonly words: QueryWords;
    readonly styles: SlotStyles;
    /** Starts a new query on a data source: in place, in the builder in the frame; else it tells the host. */
    readonly onNew: (source: string) => void;
    /** Each bound data source's icon, by its name. */
    readonly icons: ReadonlyMap<string, string>;
}

const QueryLibraryContext = createContext<QueryLibraryFacts | undefined>(undefined);

/** Reads what the library's parts read; a part outside the library is a mistake of its frame's, and throws. */
function useQueryLibrary(): QueryLibraryFacts {
    const facts = useContext(QueryLibraryContext);
    if (facts === undefined) throw new Error("A query library part is drawn outside the query library");
    return facts;
}

/**
 * A query's wireframe: its source, then a bar per step, each its icon and title, the steps past {@link WIRE_STEPS}
 * counted — or, for a query with problems here, their count, dashed, and why.
 */
function QueryWireframe({ about, icon, styles, words }: { about: QueryAbout; icon: string; styles: SlotStyles; words: QueryWords }) {
    const m = words.messages;
    const f = words.formatters;
    if (about.problems > 0) {
        const why = about.refusal ?? about.problem;
        return (
            <Box css={styles.problems} data-query-wireframe="problems">
                <Box as="span" css={styles.problemCount}>{m.problemCount({ count: f.number(about.problems), n: about.problems })}</Box>
                {why !== undefined && <Box as="span" css={styles.problemText}>{why}</Box>}
            </Box>
        );
    }
    const outline = about.steps?.outline ?? [];
    const drawn = outline.length > WIRE_STEPS ? outline.slice(0, WIRE_STEPS - 1) : outline;
    const more = outline.length - drawn.length;
    return (
        <Box css={styles.wireframe} data-query-wireframe="steps">
            <Box css={styles.wireRow} data-wire="source">
                <Box as="span" css={styles.wireIcon} aria-hidden><FontAwesomeIcon icon={["fas", icon as IconName]} /></Box>
                <Box as="span" css={styles.wireTitle}>{about.source}</Box>
            </Box>
            {about.steps === undefined ? (
                <Box css={styles.wireRow} data-wire="jq">
                    <Box as="span" css={styles.wireIcon} aria-hidden><FontAwesomeIcon icon={["fas", "code"]} /></Box>
                    <Box as="span" css={styles.wireTitle}>{m.jqProgram()}</Box>
                </Box>
            ) : drawn.map((line, i) => (
                <Box key={i} css={styles.wireRow} data-wire="step">
                    <Box as="span" css={styles.wireIcon} aria-hidden><FontAwesomeIcon icon={["fas", line.icon as IconName]} /></Box>
                    <Box as="span" css={styles.wireTitle}>{line.title}</Box>
                </Box>
            ))}
            {more > 0 && <Box as="span" css={styles.wireMore}>{m.moreSteps({ count: f.number(more), n: more })}</Box>}
        </Box>
    );
}

/**
 * A saved query's card, as the Library's gallery card draws it: its name, and Open while it is the one its host says
 * is open, which is then the card marked; its description, or — where it can't open here — why, as its note; its tags;
 * and a foot holding what it reads and gives and when it was saved, then its action, or a warning's glyph.
 *
 * @param saved - The saved query
 * @param about - What the library says of it
 * @param open - Whether it is the query its host says is open
 * @param action - Its foot's action's words: Open in builder, or — in place — Open
 * @param words - The words
 * @returns The card
 */
function queryItem(saved: SavedQuery, about: QueryAbout, open: boolean, action: string, words: QueryWords): LibraryItemValue {
    const m = words.messages;
    const f = words.formatters;
    const steps = about.steps === undefined ? undefined : { count: f.number(about.steps.count), n: about.steps.count };
    const gives = about.gives ?? (about.problems > 0 ? m.problemCount({ count: f.number(about.problems), n: about.problems }) : "");
    return libraryCard({
        key: saved.name, label: saved.name,
        sublabel: about.refusal !== undefined || about.description === undefined ? none : some(about.description),
        trailing: refusalGlyph(about),
        byline: some(m.libraryByline({ source: about.source, steps, gives, when: whenWords(saved.saved_at, new Date(), f), run: false })),
        action: about.refusal === undefined ? some(action) : none,
        open, openWord: m.openNow(), tags: saved.tags,
    });
}

/** Props of {@link EastChakraQueryLibrary}. */
export interface EastChakraQueryLibraryProps {
    /** The payload, decoded. */
    value: QueryLibraryValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * Renders the query library — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The query library
 */
export const EastChakraQueryLibrary = memo(function EastChakraQueryLibrary({ value, storageKey }: EastChakraQueryLibraryProps) {
    const words = useQueryWords();
    // The root: each bound data source, by its name.
    const root = useQueryRoot(value.datasets, words);
    if (typeof root === "string") return <BannerView status="error" title={root} />;
    return <QueryLibraryView value={value} root={root} words={words} storageKey={storageKey} />;
}, (prev, next) => payloadEquivalent(prev.value, next.value) && prev.storageKey === next.storageKey);

/**
 * A page's row, as the saved queries' source reads it: the saved query its entry holds — the row it joins, or the one
 * its index carries (`entryRow`) — checked of its type.
 *
 * @param entry - An entry of a page of the `rows` source
 * @returns The saved query; `undefined` for an entry that holds none, or a row of another type
 */
function savedRow(entry: RecordSliceEntry): SavedQuery | undefined {
    const row = entryRow(entry);
    return isValueOf(row, SavedQueryType) ? row as SavedQuery : undefined;
}

/** New query (L11): on the one data source the rail narrows to, or a menu of the bound data sources. */
function NewQuery({ labelled, source }: { labelled: boolean; source: string | undefined }) {
    const { root, words, styles, onNew: start, icons } = useQueryLibrary();
    const m = words.messages;
    if (source !== undefined) {
        return <LibraryNewButton label={m.newQueryOn({ source })} labelled={labelled} data-query-library-new={source} onClick={() => start(source)} />;
    }
    return (
        <ChakraMenu.Root positioning={{ placement: "bottom-end" }} onSelect={(picked) => start(picked.value)}>
            <ChakraMenu.Trigger asChild>
                <LibraryNewButton label={m.newQuery()} labelled={labelled} caret data-query-library-new="" disabled={root.entries.length === 0} />
            </ChakraMenu.Trigger>
            <Portal>
                <ChakraMenu.Positioner>
                    <ChakraMenu.Content aria-label={m.newQueryMenu()} data-query-library-new-menu="">
                        {root.entries.map((entry) => (
                            <ChakraMenu.Item key={entry.name} value={entry.name}>
                                <Box as="span" css={styles.menuIcon} aria-hidden><FontAwesomeIcon icon={["fas", (icons.get(entry.name) ?? "table-list") as IconName]} /></Box>
                                {entry.name}
                            </ChakraMenu.Item>
                        ))}
                    </ChakraMenu.Content>
                </ChakraMenu.Positioner>
            </Portal>
        </ChakraMenu.Root>
    );
}

/** The wireframe a card's media is: its query's, on the library's recipe. */
const CardWireframe = memo(function CardWireframe({ about }: { about: QueryAbout }) {
    const { styles, words, icons } = useQueryLibrary();
    return <QueryWireframe about={about} icon={icons.get(about.source) ?? "table-list"} styles={styles} words={words} />;
});

/** What an author's card does beside its press: what its Edit and its More write through, and who is told. */
interface CardAuthor {
    /** The saved queries record's write. */
    readonly queries: QueriesWrite;
    /** The tags a copy's popover suggests: the rail's. */
    readonly knownTags: readonly string[];
    /** The builder's storage key in the library's frame, and this viewer's recent runs' key. */
    readonly editKey: string;
    readonly recentKey: string;
    /** Opens the card's query in the builder. */
    readonly onEdit: (saved: SavedQuery) => void;
    /** Told a copy of the card's query was made, with the copy's name. */
    readonly onDuplicated: (saved: SavedQuery, name: string) => void;
    /** Told the card's query was deleted, with what to say of it. */
    readonly onDeleted: (notice: LibraryNotice) => void;
}

/**
 * An author's card's quieter buttons, at its foot's end: Edit, the pen, which opens its query in the builder — none on
 * one that can't open here — and More, the query's actions, Duplicate… and Delete…, its popovers hung from it.
 */
const CardEnd = memo(function CardEnd({ saved, pen, author }: { saved: SavedQuery; pen: boolean; author: CardAuthor }) {
    const { root, words } = useQueryLibrary();
    const m = words.messages;
    const { onEdit, onDuplicated, onDeleted } = author;
    const duplicated = useCallback((name: string) => onDuplicated(saved, name), [onDuplicated, saved]);
    const actions = useQueryActions({
        saved, queries: author.queries, root, words, knownTags: author.knownTags, drafts: undefined, editKey: author.editKey, recentKey: author.recentKey,
        onDuplicated: duplicated, onDeleted,
    });
    return (
        <>
            {pen && <CardIconButton label={m.editOf({ name: saved.name })} icon={faPen} data="data-query-library-edit" onPress={() => onEdit(saved)} />}
            {actions?.hang(
                <ChipMenu bare label={m.moreFor({ name: saved.name })} icon={faEllipsis} data="data-query-library-more" onSelect={actions.onSelect}>{actions.items}</ChipMenu>,
            )}
        </>
    );
});

/** What {@link useQueryGallery} draws its cards from. */
interface GalleryOptions {
    /** The bound data sources. */
    readonly root: QueryRoot;
    /** The words. */
    readonly words: QueryWords;
    /** The query its host says is open in a builder elsewhere: its card is marked where the library is joined to one. */
    readonly open: option<QueryOpen>;
    /** In place: an author's buttons, where the library has an author; `undefined`, a library joined to a builder elsewhere. */
    readonly place: { readonly author: CardAuthor | undefined } | undefined;
    /** Told the saved query whose card was pressed. */
    readonly onPress: (saved: SavedQuery) => void;
}

/**
 * The gallery's cards: each saved query the Library's gallery card ({@link queryItem}), its media the query's
 * wireframe. A press on one is told its query; one that can't open here takes none, and says why in the warning tone.
 * In place a card is a group of buttons, its press Open's, named for its card, an author's Edit and More after it. What
 * the library says of a query is worked out once a row, and kept as what shows moves: a press works out none again.
 *
 * @param options - The root, the words, the open query, the in-place mode, and the press
 * @returns The gallery the paged gallery draws
 */
function useQueryGallery({ root, words, open, place, onPress }: GalleryOptions): PagedLibraryGallery<SavedQuery> {
    const aboutOf = useMemo(() => {
        const abouts = new WeakMap<SavedQuery, QueryAbout>();
        return (saved: SavedQuery): QueryAbout => {
            const held = abouts.get(saved);
            if (held !== undefined) return held;
            const about = queryAbout(saved, root, words);
            abouts.set(saved, about);
            return about;
        };
    }, [root, words]);
    const inPlace = place !== undefined;
    const author = place?.author;
    return useMemo((): PagedLibraryGallery<SavedQuery> => {
        const m = words.messages;
        const isOpen = (saved: SavedQuery) => !inPlace && open.type === "some" && open.value.type === "saved" && nameEqual(open.value.value, saved.name);
        const action = inPlace ? m.openAction() : m.openInBuilder();
        return libraryGallery({
            item: (saved) => queryItem(saved, aboutOf(saved), isOpen(saved), action, words),
            media: (saved) => <CardWireframe about={aboutOf(saved)} />,
            extras: (saved): LibraryCardExtras | undefined => {
                const refusal = aboutOf(saved).refusal;
                const why: LibraryCardExtras = refusal === undefined ? {} : { title: refusal, note: { text: refusal, tone: "warning" } };
                if (!inPlace) return refusal === undefined ? undefined : why;
                // An author keeps More on a query that can't open here, to delete it; it has no pen.
                const end: ReactNode = author === undefined ? undefined : <CardEnd saved={saved} pen={refusal === undefined} author={author} />;
                return { ...why, actions: { name: m.cardActionOf({ action, name: saved.name }), end } };
            },
            clicks: (saved) => aboutOf(saved).refusal === undefined,
            onOpen: (_name, saved) => onPress(saved),
        });
    }, [aboutOf, words, open, inPlace, author, onPress]);
}

/** The library over its root: the frame's one toolbar — the rail, then New query — over the cards, and what the frame shows in their place. */
function QueryLibraryView({ value, root, words, storageKey }: { value: QueryLibraryValue; root: QueryRoot; words: QueryWords; storageKey: string }) {
    const m = words.messages;
    const styles = useSlotStyles("queryLibrary");
    const id = getSomeorUndefined(value.id);
    const keys = useMemo(() => queryKeys(id), [id]);
    // Its write, who to tell, its in-place mode and the slice: each the payload's last one while a new payload's is
    // equivalent — the same function, the same captures — so a press, which moves what shows alone, makes none again.
    const queries = getSomeorUndefined(useEquivalent(value.queries, queriesEquivalent));
    const onOpen = getSomeorUndefined(useEquivalent(value.onOpen, onOpenEquivalent));
    const onShow = getSomeorUndefined(useEquivalent(value.onShow, onShowEquivalent));
    const place = getSomeorUndefined(useEquivalent(value.inPlace, inPlaceEquivalent));
    const chrome = useEquivalent(value.slice, sliceEquivalent);
    const rows = useMemo(() => sourcePart(chrome, "rows"), [chrome]);
    const icons = useMemo(() => new Map(root.entries.map((entry) => [entry.name, sourceKind(fromEastTypeValue(entry.type)).icon])), [root]);
    // In place, the builder: given, New query opens in it — and, for an author, a saved query too.
    const edit = place === undefined ? undefined : getSomeorUndefined(place.edit);
    const authors = queries !== undefined && edit !== undefined;
    const editKey = `${storageKey}.${keys.library}.edit`;
    const views = useMemo(() => shownViews(QUERY_VIEWS, edit?.views ?? EVERY_VIEW), [edit]);
    const resultViews = useMemo(() => shownViews(RESULT_VIEWS, edit?.resultViews ?? EVERY_VIEW), [edit]);

    // What the frame shows (east-workspace#1897): its host's when given, else its own, kept for a reload. A library that
    // shows nothing in place shows its cards alone; one given no builder never shows it; and a reader's builder is a new
    // query's alone, so a saved query asked for in it shows its result.
    const [asked, show] = useOpen({
        codec: SHOWS, storageKey: `${storageKey}.${keys.library}.shows`, given: value.shows, first: LIBRARY,
        stands: place === undefined ? nothingStands : whateverStands, onOpen: onShow,
    });
    const shows = useMemo((): Shows => {
        if (place === undefined) return LIBRARY;
        if (asked.type !== "edit") return asked;
        if (asked.value.type === "saved" && !authors) return variant("view", asked.value.value);
        return edit === undefined ? LIBRARY : asked;
    }, [place, asked, authors, edit]);
    // The card that opened what shows, which takes the focus as the library shows again; and what was done to a query from
    // its More, said under the toolbar until it is closed or something is opened.
    const [opened, setOpened] = useState<string | undefined>(undefined);
    const [notice, setNotice] = useState<LibraryNotice | undefined>(undefined);
    const go = useCallback((next: Shows) => {
        if (next.type !== "library") setNotice(undefined);
        show(next);
    }, [show]);
    const back = useCallback(() => go(LIBRARY), [go]);
    // A write's answer may take a while, and its popover be left meanwhile: who has opened something else since the press
    // (`from`) stays there, and the notice says what became of it.
    const still = useStillShown(SHOWS, shows);
    const leave = useMemo((): Leave => ({ close: m.writeClose(), refusedLate: (text) => setNotice({ status: "error", text }) }), [m]);
    const onDeleted = useCallback((from: Shows, said: LibraryNotice) => {
        if (still(from)) show(LIBRARY);
        setNotice(said);
    }, [show, still]);
    // A query asked for in the builder: a copy once made, a card's Edit, and what the builder's own tabs open. The host is
    // told of it, as it is told of a card's press.
    const edits = edit !== undefined;
    const openInBuilder = useCallback((next: QueryOpen) => {
        if (edits) go(variant("edit", next));
        tellHost(onOpen, next);
    }, [edits, go, onOpen]);
    const onDuplicated = useCallback((from: Shows, name: string) => {
        if (still(from)) openInBuilder(variant("saved", name));
        else setNotice({ status: "success", text: m.writeMade({ name }) });
    }, [openInBuilder, still, m]);

    // New query: in place, in the builder in the frame; else the host is told, which opens it in its builder.
    const onNew = useCallback((source: string) => {
        setOpened(undefined);
        openInBuilder(newQuery(source));
    }, [openInBuilder]);
    const facts = useMemo((): QueryLibraryFacts => ({ root, words, styles, onNew, icons }), [root, words, styles, onNew, icons]);

    // A press on a card: joined to a builder elsewhere, it asks the host for the query; in place, it runs the query in the
    // frame and shows its result.
    const inPlace = place !== undefined;
    const onPress = useCallback((saved: SavedQuery) => {
        if (inPlace) {
            setOpened(saved.name);
            go(variant("view", saved.name));
        }
        tellHost(onOpen, variant("saved", saved.name));
    }, [inPlace, go, onOpen]);
    // An author's card's own buttons, in place.
    const recentKey = keys.recent;
    const knownTags = useRailTags(rows);
    const cardAuthor = useMemo((): CardAuthor | undefined => (queries === undefined || edit === undefined ? undefined : {
        queries, knownTags, editKey, recentKey,
        onEdit: (saved) => {
            setOpened(saved.name);
            openInBuilder(variant("saved", saved.name));
        },
        onDuplicated: (saved, name) => {
            if (still(LIBRARY)) setOpened(saved.name);
            onDuplicated(LIBRARY, name);
        },
        onDeleted: (said) => onDeleted(LIBRARY, said),
    }), [queries, edit, knownTags, editKey, recentKey, openInBuilder, still, onDuplicated, onDeleted]);
    const cards = useMemo(() => (inPlace ? { author: cardAuthor } : undefined), [inPlace, cardAuthor]);
    const gallery = useQueryGallery({ root, words, open: value.query, place: cards, onPress });

    // The rail, counted in the library's noun, then New query, which follows it.
    const nouns = useMemo(() => ({ rows: m.savedNoun({ n: 2 }) }), [m]);
    const rail = useLibraryRail(chrome, nouns);
    // New query starts on the one data source the rail narrows the cards to, where it is bound here (L11).
    const chosen = useRailValue(rows, SOURCES_FIELD);
    const railSource = chosen !== undefined && root.entries.some((entry) => nameEqual(entry.name, chosen)) ? chosen : undefined;
    const empty = useMemo(() => ({ title: m.noQueries(), description: m.saveInBuilder() }), [m]);
    const narrowed = useMemo(() => ({ title: m.noQueriesMatch(), description: m.changeFilters() }), [m]);
    // New query stands wherever it has a builder to open in: the frame's own, or the host's.
    const startsQueries = edits || onOpen !== undefined;
    const toolbar = useMemo((): ReadonlyArray<ToolbarItem> => [...rail, ...(startsQueries ? [{
        key: "query-library-new", side: "end" as const,
        forms: [<NewQuery key="full" labelled source={railSource} />, <NewQuery key="compact" labelled={false} source={railSource} />],
    }] : [])], [rail, railSource, startsQueries]);

    // What shows in the library's place: a saved query's result, or the builder over a query.
    const frameAuthor = useMemo((): QueryFrameAuthor | undefined => {
        if (queries === undefined || edit === undefined || shows.type === "library") return undefined;
        // View · Edit switches a saved query between its result and the builder.
        const name = shows.type === "view" ? shows.value : shows.value.type === "saved" ? shows.value.value : undefined;
        return {
            queries,
            onDuplicated: (copy) => onDuplicated(shows, copy),
            onDeleted: (said) => onDeleted(shows, said),
            onSwitch: (next: ViewOrEdit) => { if (name !== undefined) go(next === "view" ? variant("view", name) : variant("edit", variant("saved", name))); },
        };
    }, [queries, edit, shows, onDuplicated, onDeleted, go]);
    const framed = useMemo((): ReactNode | undefined => {
        if (place === undefined || rows === undefined || shows.type === "library") return undefined;
        if (shows.type === "view") {
            return <QueryResultFrame key={`view:${shows.value}`} part={rows} name={shows.value} root={root} words={words} author={frameAuthor}
                resultViews={resultViews} onBack={back} editKey={editKey} recentKey={recentKey} storageKey={`${storageKey}.${keys.library}.shown`} />;
        }
        // The builder is one for every query it shows: its pane and its results stay as the open query moves.
        return <QueryEditFrame part={rows} open={shows.value} root={root} words={words} author={frameAuthor} views={views} resultViews={resultViews}
            onBack={back} onOpen={openInBuilder} editKey={editKey} recentKey={recentKey} />;
    }, [place, rows, shows, root, words, frameAuthor, views, resultViews, back, openInBuilder, editKey, recentKey, storageKey, keys]);

    const band = notice === undefined ? undefined : <LibraryNoticeBand notice={notice} onDismiss={() => setNotice(undefined)} />;
    const library = (
        <BuilderFrame storageKey={`${storageKey}.${keys.library}.frame`} label={m.tab({ tab: "library" })} toolbar={toolbar} banners={band}>
            {rows !== undefined && <SliceGallery part={rows} id={keys.library} gallery={gallery} decode={savedRow} empty={empty} narrowed={narrowed} />}
        </BuilderFrame>
    );
    return (
        <QueryLibraryContext.Provider value={facts}>
            <LeaveContext.Provider value={leave}>
                {/* Joined to a builder elsewhere, the library is its frame alone, as it was. */}
                {place === undefined ? library : <LibraryStage shown={framed} opened={opened} notice={band}>{library}</LibraryStage>}
            </LeaveContext.Provider>
        </QueryLibraryContext.Provider>
    );
}

implementUIComponent(QueryLibraryComponent, EastChakraQueryLibrary);
