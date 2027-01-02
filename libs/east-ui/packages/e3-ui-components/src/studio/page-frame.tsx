/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The frames a page library shows in its own place (east-workspace#1893):
 *
 * - **View** ({@link StudioPageFrame}): a page as its readers see it — its
 *   published version, its filters and its clicks running, as `<Studio.Page>`
 *   draws it — in a `BuilderFrame` whose toolbar leads with Back to library.
 *   For an author it holds the page's status, View · Edit — Edit counting the
 *   builder's unsaved changes while they wait — and More, the page's actions.
 *   While the saved draft has changed since the page was published, the
 *   status reads `Published · draft has changes` and the switch `Published ·
 *   Edit`, Published's tooltip saying it is the version last published
 *   (#1958). For a reader, Back to library alone. It says so where the record
 *   holds no such page, where the page is not published, and where it could
 *   not be read, with Retry.
 * - **Edit** ({@link StudioEditFrame}): the builder over the page
 *   (`StudioBuilderView`), its lead the View's, its More the page's actions.
 *   Its status is the builder's own (`Live · edited`); its switch reads
 *   `Published · Edit`, with the same tooltip, while View's does (#1958).
 *
 * Neither reads the pages record whole (#1892). The page is one entry read by
 * key through the library's `rows` source (`entries.ts`), and so is what the
 * page reads of other pages: the pages its visuals' clicks open, whose
 * starting filters a click narrows from, and the pages its project's alerts
 * are on. The builder writes through the record's write alone, each write
 * built from the entry it read.
 *
 * The frames draw no title and no breadcrumb: those are the host's, told what
 * the frame shows.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Button as ChakraButton, VisuallyHidden } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faEllipsis } from "@fortawesome/free-solid-svg-icons";
import { SortedMap, StringType, compareFor, equalFor, none, some, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import {
    StudioCellType, StudioEntryType, StudioKeyType, type StudioPagesType, type StudioPagesWriteType,
} from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, ChipMenu, EmptyStateView, DEFAULT_RANK, SNAP_GRID_HOST_RANK, useFormatters, useKeptHistory,
    type SnapGridEntryRef, type ToolbarItem,
} from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";

import { startingOf, type PageFilter } from "../query/visual/filters.js";
import { backToLibraryItems, useUnsavedChanges, viewEditItem, type LibraryNotice, type ViewOrEdit } from "../shared/library-frame.js";
import { writeRefusal } from "../shared/write-words.js";
import { useAlertsRead, type AlertsHandle } from "./alert-context.js";
import { StudioBuilderView, builderHistoryKey, type StudioBuilderInPlace, type StudioBuilderParts, type StudioBuilderSource } from "./builder.js";
import { useEntries, useProjectPages } from "./entries.js";
import { useStudioMessages } from "./messages.js";
import { usePageActions, type PageRow } from "./page-actions.js";
import { StudioLayout } from "./page.js";
import { entryOf, layoutOf } from "./page-entry.js";
import { pageStanding, pageStatusItem } from "./page-status.js";
import { studioEast } from "./studio-east.js";

/** A source's part of a slice. */
type Part = ValueTypeOf<RecordSliceBindType>;
/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;
/** One entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;
/** One placement. */
type Cell = ValueTypeOf<typeof StudioCellType>;
/** The pages record: here, the entries read by key alone. */
type Pages = ValueTypeOf<typeof StudioPagesType>;
/** The pages record's write: its history and its patch write, and no read of it. */
type PagesWrite = ValueTypeOf<typeof StudioPagesWriteType>;

const keyOrder = compareFor(StudioKeyType);
const keyEqual = equalFor(StudioKeyType);
const textEqual = equalFor(StringType);
/** No filters: what a reader of a page with no starting filters starts with. */
const NO_FILTERS: readonly PageFilter[] = [];
/** No keys: a page that reads no other page. */
const NO_KEYS: readonly Key[] = [];
/** No name is taken before the commit: the frame holds no other entry's name, and the commit refuses one the project holds. */
const NONE_TAKEN = new Set<string>();

/**
 * The fold order of a frame's lead: the page's status goes once the frame's own items have folded, as the builder's
 * goes; View · Edit folds last, after the history's step, to its icons.
 */
const RANK_STATUS = SNAP_GRID_HOST_RANK + 10;
const RANK_VIEW_EDIT = DEFAULT_RANK + 1;

/** The pages a layout's visuals' clicks open: each one's key. */
function clickTargets(cells: readonly Cell[]): Key[] {
    return cells.flatMap((cell) => (cell.content.type === "visual" && cell.content.value.click.type === "open" ? [cell.content.value.click.value] : []));
}

/** Two reads of entries as one pages record: each key's entry, the first's where both hold it. */
function together(first: Pages, second: Pages): Pages {
    return second.size === 0 ? first : new SortedMap<Key, Entry>([...second, ...first], keyOrder);
}

/** What an author's frame is given: what its lead and its More do. */
export interface StudioFrameAuthor {
    /** The pages record's write. */
    readonly pages: PagesWrite;
    /** The builder's storage key in the library's frame: where it keeps each page's history. */
    readonly editKey: string;
    /** Switches View · Edit. */
    readonly onSwitch: (next: ViewOrEdit) => void;
    /** Told a copy was made, with its key and whether it is a template's. */
    readonly onDuplicated: (key: Key, template: boolean) => void;
    /** Told the page was deleted, with what to say of it. */
    readonly onDeleted: (notice: LibraryNotice) => void;
}

/** A frame that shows no page: Back to library over what it says. */
function FrameMessage({ storageKey, onBack, busy = false, children }: { storageKey: string; onBack: () => void; busy?: boolean; children: ReactNode }) {
    const m = useStudioMessages();
    const toolbar = useMemo(() => backToLibraryItems(m.backToLibrary(), onBack, false), [m, onBack]);
    return <BuilderFrame storageKey={`${storageKey}.frame`} label={m.pageFrame()} toolbar={toolbar} busy={busy}>{children}</BuilderFrame>;
}

/** What a frame says while its page cannot be drawn: it is read, it could not be read, or the record holds none. */
function unreadPage(read: { readonly ready: boolean; readonly error: string | undefined; readonly retry: () => void }, entry: Entry | undefined, page: Key,
    m: ReturnType<typeof useStudioMessages>): { readonly busy: boolean; readonly said: ReactNode } | undefined {
    if (read.error !== undefined) {
        return {
            busy: false,
            said: <BannerView status="error" title={m.pageUnread()} description={read.error}
                actions={<ChakraButton type="button" variant="outline" size="xs" onClick={read.retry}>{m.retry()}</ChakraButton>} />,
        };
    }
    if (!read.ready) return { busy: true, said: <VisuallyHidden role="status">{m.pageLoading()}</VisuallyHidden> };
    if (entry === undefined) {
        return {
            busy: false,
            said: <EmptyStateView icon={{ prefix: "fas", name: "file-circle-question" }} title={m.noPage({ page: page.page })} description={m.noPageHint({ project: page.project })} />,
        };
    }
    return undefined;
}

/** Props of {@link PageMore}. */
interface PageMoreProps {
    /** The page, as the frame read it. */
    readonly row: PageRow;
    /** The record's write, and who is told of a copy and of a delete. */
    readonly author: StudioFrameAuthor;
    /** The alerts record, bound; `undefined` where the library was given none. */
    readonly alerts: AlertsHandle | undefined;
    /** Told whether one of its popovers is open: its toolbar item keeps its form meanwhile. */
    readonly onHeld: (held: boolean) => void;
}

/** The page's actions as the More at the end of an author's toolbar: the chip, its menu, and the popovers hung from it. */
function PageMore({ row, author, alerts, onHeld }: PageMoreProps) {
    const m = useStudioMessages();
    const actions = usePageActions({
        row, pages: author.pages, alerts, template: true, historyKey: builderHistoryKey(author.editKey, row.key),
        onDuplicated: author.onDuplicated, onDeleted: author.onDeleted,
    });
    const open = actions.open;
    useEffect(() => {
        onHeld(open);
        return () => onHeld(false);
    }, [open, onHeld]);
    return actions.hang(<ChipMenu label={m.more()} icon={faEllipsis} data="data-studio-more" onSelect={actions.onSelect}>{actions.items}</ChipMenu>);
}

/** Props of {@link StudioPageFrame}. */
export interface StudioPageFrameProps {
    /** The `rows` source's part of the library's slice: what the page is read through, by key. */
    readonly part: Part;
    /** The page it shows. */
    readonly page: Key;
    /** The components and the sources the surface lists. */
    readonly parts: Pick<StudioBuilderParts, "components" | "sources">;
    /** The alerts record, bound; `undefined` where the library was given none, and no visual shows a bell. */
    readonly alerts: AlertsHandle | undefined;
    /** An author's lead and More; `undefined` for a reader, whose row holds Back to library alone. */
    readonly author: StudioFrameAuthor | undefined;
    /** Back to library. */
    readonly onBack: () => void;
    /** Optional back navigation to the source page that opened this page on click (#1963). */
    readonly previous?: { readonly label: string; readonly onBack: () => void } | undefined;
    /** Told the key of the page a visual's click opens: the frame's host shows it. */
    readonly onOpen: (page: Key) => void;
    /** The structural storage key. */
    readonly storageKey: string;
}

/**
 * Renders the View — a page as its readers see it, in the library's frame —
 * see the module docs.
 *
 * @param props - The source the page is read through, the page, what the surface lists, an author's lead, and who is told
 * @returns The frame
 */
export function StudioPageFrame({ part, page, parts, alerts, author, onBack, previous, onOpen, storageKey }: StudioPageFrameProps) {
    const m = useStudioMessages();
    const east = studioEast();
    const styles = useSlotStyles("libraryFrame");
    const { components, sources } = parts;
    // The page: one entry, read by its key.
    const shown = useMemo(() => [page], [page]);
    const read = useEntries(part, shown);
    const entry = entryOf(read.pages, page);
    const layout = entry === undefined ? undefined : layoutOf(entry, "live");
    // What it reads of other pages, each by key: the pages its visuals' clicks open, and — given an alerts record — the
    // pages its project's alerts are on, which its check finds each alert's visual on.
    const held = useAlertsRead(alerts);
    const others = useMemo((): readonly Key[] => {
        if (layout === undefined) return NO_KEYS;
        const alerted: Key[] = [];
        if (held !== undefined) for (const alert of held.values()) if (textEqual(alert.page.project, page.project)) alerted.push(alert.page);
        return [...clickTargets(layout.cells), ...alerted];
    }, [layout, held, page.project]);
    const beside = useEntries(part, others);
    const pages = useMemo(() => together(read.pages, beside.pages), [read.pages, beside.pages]);
    // A reader of a page starts with the starting filters of its published layout — this one's, and one a click opens.
    const startsWith = useCallback((at: Key): readonly PageFilter[] => {
        const found = entryOf(pages, at);
        const drawn = found === undefined ? undefined : layoutOf(found, "live");
        return drawn === undefined ? NO_FILTERS : startingOf(drawn.filters);
    }, [pages]);

    // The toolbar: Back to library; for an author, the page's status, View · Edit and More.
    const sourceNames = useMemo(() => east.sourceNames(sources), [east, sources]);
    const componentNames = useMemo(() => east.componentNames(components), [east, components]);
    const standing = useMemo(() => (entry === undefined || author === undefined ? undefined : pageStanding(entry, east, sourceNames, componentNames, m, "view")),
        [entry, author, east, sourceNames, componentNames, m]);
    // Published and edited since: View draws the version last published, and its word says so (#1958).
    const published = standing?.edited === true;
    const words = useFormatters();
    const unsaved = useUnsavedChanges(useKeptHistory<SnapGridEntryRef>(builderHistoryKey(author?.editKey ?? storageKey, page)));
    const row = useMemo((): PageRow | undefined => (entry === undefined ? undefined : { key: page, entry }), [page, entry]);
    // More, the page's actions, once the page is read: its item keeps its form while one of its popovers is open.
    const [moreHeld, setMoreHeld] = useState(false);
    const onSwitch = author?.onSwitch;
    const toolbar = useMemo((): ReadonlyArray<ToolbarItem | false | undefined> => [
        ...backToLibraryItems(m.backToLibrary(), onBack, author !== undefined || previous !== undefined),
        previous !== undefined && {
            key: "library-back-previous",
            side: "start" as const,
            version: previous.label,
            forms: [
                <ChakraButton type="button" variant="outline" size="sm" data-studio-back-page="" onClick={previous.onBack}>
                    <Box as="span" css={styles.backIcon} aria-hidden><FontAwesomeIcon icon={faArrowLeft} /></Box>
                    {previous.label}
                </ChakraButton>,
            ],
        },
        standing !== undefined && pageStatusItem(standing, RANK_STATUS),
        onSwitch !== undefined && viewEditItem({
            label: m.viewOrEdit(), view: published ? m.viewPublished() : m.viewPage(), edit: m.editPage(), active: "view", onPick: onSwitch, rank: RANK_VIEW_EDIT,
            ...(published ? { viewHint: m.viewPublishedHint() } : {}),
            ...(unsaved > 0 ? { unsaved: { count: words.number(unsaved), name: m.editUnsaved({ n: unsaved, count: words.number(unsaved) }) } } : {}),
        }),
        row !== undefined && author !== undefined && {
            key: "page-more", side: "end" as const, held: moreHeld,
            forms: [<PageMore row={row} author={author} alerts={alerts} onHeld={setMoreHeld} />],
        },
    ], [m, onBack, previous, styles.backIcon, author, standing, onSwitch, published, unsaved, words, row, alerts, moreHeld]);

    const unread = unreadPage(read, entry, page, m);
    const frameKey = `${storageKey}.frame`;
    if (unread !== undefined) return <BuilderFrame storageKey={frameKey} label={m.pageFrame()} toolbar={toolbar} busy={unread.busy}>{unread.said}</BuilderFrame>;
    if (layout === undefined) {
        return (
            <BuilderFrame storageKey={frameKey} label={m.pageFrame()} toolbar={toolbar}>
                <EmptyStateView icon={{ prefix: "fas", name: "file-circle-question" }} title={m.notPublished({ page: page.page })} description={m.notPublishedHint()} />
            </BuilderFrame>
        );
    }
    return (
        <BuilderFrame storageKey={frameKey} label={m.pageFrame()} toolbar={toolbar}>
            <Box css={styles.page} data-studio-page-frame="">
                <StudioLayout cells={layout.cells} components={components} sources={sources} page={page} storageKey={`${storageKey}.page`} onOpen={onOpen} startsWith={startsWith}
                    alerts={alerts === undefined ? undefined : { handle: alerts, check: { pages, project: page.project } }} />
            </Box>
        </BuilderFrame>
    );
}

/** Props of {@link StudioEditFrame}. */
export interface StudioEditFrameProps {
    /** The `rows` source's part of the library's slice: what the page is read through, by key. */
    readonly part: Part;
    /** The page, or the template, it shows in the builder. */
    readonly page: Key;
    /** What the surface lists, the project, and the builder's name. */
    readonly parts: Pick<StudioBuilderParts, "components" | "sources" | "project" | "id">;
    /** The alerts record, bound; `undefined` where the library was given none. */
    readonly alerts: AlertsHandle | undefined;
    /** The record's write, and what the frame's lead and More do. */
    readonly author: StudioFrameAuthor;
    /** Back to library. */
    readonly onBack: () => void;
    /** Told the key of a page asked for in the builder — a click in its preview: the frame's host shows it there. */
    readonly onOpen: (page: Key) => void;
}

/**
 * Renders Edit — the builder over one page, in the library's frame — see the
 * module docs.
 *
 * @param props - The source the page is read through, the page, what the surface lists, the record's write, and who is told
 * @returns The builder, or — while its page cannot be drawn — the frame saying why
 */
export function StudioEditFrame(props: StudioEditFrameProps) {
    const { part, page, author, onBack } = props;
    const m = useStudioMessages();
    const east = studioEast();
    // The page: one entry, read by its key, and again as the record moves.
    const shown = useMemo(() => [page], [page]);
    const read = useEntries(part, shown);
    const entry = entryOf(read.pages, page);
    const unsaved = useUnsavedChanges(useKeptHistory<SnapGridEntryRef>(builderHistoryKey(author.editKey, page)));
    // Remember the last loaded entry for this page so deleting it in another tab never silently discards unsaved edits (#1963).
    const [retained, setRetained] = useState<{ readonly key: Key; readonly entry: Entry } | undefined>(undefined);
    const [discardedDeleted, setDiscardedDeleted] = useState(false);
    if (entry !== undefined && (retained === undefined || !keyEqual(retained.key, page) || !Object.is(retained.entry, entry))) {
        setRetained({ key: page, entry });
        if (discardedDeleted) setDiscardedDeleted(false);
    } else if (retained !== undefined && !keyEqual(retained.key, page)) {
        setRetained(undefined);
        if (discardedDeleted) setDiscardedDeleted(false);
    }
    const deletedEntry = entry === undefined && read.ready && !discardedDeleted && retained !== undefined && keyEqual(retained.key, page) && unsaved > 0
        ? retained.entry
        : undefined;
    const deletedElsewhere = useMemo((): StudioBuilderInPlace["deleted"] => {
        if (deletedEntry === undefined) return undefined;
        return {
            onRecreate: async (draft) => {
                const outcome = await author.pages.commit.patch("", east.newPage(page, page.page, some({ title: draft.title, cells: [...draft.cells], filters: [...draft.filters] }), deletedEntry.tags));
                if (outcome.type === "conflict") return m.nameTaken({ name: page.page });
                const refused = writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, page.page));
                return refused.type === "some" ? refused.value : undefined;
            },
            onDiscard: () => setDiscardedDeleted(true),
        };
    }, [deletedEntry, author.pages, east, page, m]);
    if (deletedEntry !== undefined) {
        return <EditFrameBuilder {...props} entry={deletedEntry} deleted={deletedElsewhere} />;
    }
    const unread = unreadPage(read, entry, page, m);
    if (unread !== undefined || entry === undefined) {
        return <FrameMessage storageKey={author.editKey} onBack={onBack} busy={unread?.busy === true}>{unread?.said}</FrameMessage>;
    }
    return <EditFrameBuilder {...props} entry={entry} />;
}

/** The builder over a page that has been read: what it reads and writes of the record, and its frame's lead. */
function EditFrameBuilder({ part, page, parts, alerts, author, onBack, onOpen, entry, deleted }: StudioEditFrameProps & {
    readonly entry: Entry;
    readonly deleted?: StudioBuilderInPlace["deleted"] | undefined;
}) {
    const m = useStudioMessages();
    const east = studioEast();
    const { pages: write, editKey, onSwitch } = author;
    // The entry as it was last read: what each Apply is checked against as it is sent.
    const latest = useRef(entry);
    useLayoutEffect(() => {
        latest.current = entry;
    }, [entry]);
    const current = useCallback(() => some(latest.current), []);
    // The project's pages, read through the source under the project alone: what a visual's click may open.
    const project = useProjectPages(part, page.project);
    const projectPages = useMemo(() => east.palettePages(project, page.project), [east, project, page.project]);

    const source = useMemo((): StudioBuilderSource => ({
        open: page, entry, projectPages, pagesTab: false, openAnother: onOpen,
        entryOf: (at) => entryOf(project, at),
        // Each Apply: the batch, one patch on the page through the record's write, checked against the entry read by key.
        saveCells: (batch) => east.saveAt(write, page, current, batch),
        saveFilters: (batch) => east.saveFiltersAt(write, page, current, batch),
        // The publish, from the entry as the builder holds it once an Apply just before it has landed.
        publish: async (held) => writeRefusal(await write.commit.patch("", east.publishEntry(page, held)), m, east.publishRefusal, m.publishUnknown()),
        template: {
            taken: NONE_TAKEN,
            // The page, as last saved, as a template under a name — one commit, which refuses a name the project holds.
            save: async (name) => {
                const outcome = await write.commit.patch("", east.newTemplate({ project: page.project, page: name }, name, latest.current.draft));
                return outcome.type === "conflict" ? some(m.nameTaken({ name })) : writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, name));
            },
        },
        error: undefined,
    }), [page, entry, projectPages, onOpen, project, east, write, current, m]);

    // The lead: Back to library, then — after the page's status, the builder's own — View · Edit, where there is a page
    // to view; and the page's actions, in the builder's More.
    const row = useMemo((): PageRow => ({ key: page, entry }), [page, entry]);
    const actions = usePageActions({
        row, pages: write, alerts, template: false, historyKey: builderHistoryKey(editKey, page),
        onDuplicated: author.onDuplicated, onDeleted: author.onDeleted,
    });
    const words = useFormatters();
    const template = entry.kind.type === "template";
    // Published and edited since, as View says it: View · Edit's View reads Published here too (#1958).
    const sourceNames = useMemo(() => east.sourceNames(parts.sources), [east, parts.sources]);
    const componentNames = useMemo(() => east.componentNames(parts.components), [east, parts.components]);
    const published = useMemo(() => pageStanding(entry, east, sourceNames, componentNames, m).edited, [entry, east, sourceNames, componentNames, m]);
    const inPlace = useMemo((): StudioBuilderInPlace => ({
        back: backToLibraryItems(m.backToLibrary(), onBack, true),
        viewEdit: template ? undefined : (unsaved) => viewEditItem({
            label: m.viewOrEdit(), view: published ? m.viewPublished() : m.viewPage(), edit: m.editPage(), active: "edit", onPick: onSwitch, rank: RANK_VIEW_EDIT,
            ...(published ? { viewHint: m.viewPublishedHint() } : {}),
            ...(unsaved > 0 ? { unsaved: { count: words.number(unsaved), name: m.editUnsaved({ n: unsaved, count: words.number(unsaved) }) } } : {}),
        }),
        actions,
        deleted,
    }), [m, onBack, template, onSwitch, published, words, actions, deleted]);
    const value = useMemo((): StudioBuilderParts => ({
        components: parts.components, sources: parts.sources, project: page.project, id: parts.id,
        alerts: alerts === undefined ? none : some(alerts),
    }), [parts, page.project, alerts]);
    return <StudioBuilderView value={value} source={source} inPlace={inPlace} storageKey={editKey} />;
}
