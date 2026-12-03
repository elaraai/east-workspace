/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The frames a query library shows in its own place (east-workspace#1897):
 *
 * - **View** ({@link QueryResultFrame}): a saved query's result. The query
 *   runs once, as the frame opens, and its result fills the frame as a Table
 *   or a Tree — the builder's own results — in a `BuilderFrame` whose toolbar
 *   leads with Back to library and holds the result's own controls, Table ·
 *   Tree and Download, in its row. It has no Run: to read the query again,
 *   open it again. For an author the row also holds View · Edit — Edit
 *   counting the builder's unsaved changes while they wait — and More, the
 *   query's actions. It says so where the record holds no such query, where
 *   the query's data sources are not bound here, and where it could not be
 *   read, with Retry.
 * - **Edit** ({@link QueryEditFrame}): the builder over the query
 *   (`QueryBuilderView`), its lead the View's, its More the query's actions.
 *   A query never saved has neither View · Edit nor More; a reader's new
 *   query has nowhere to save, and no Save… or Save.
 *
 * Neither reads the saved queries record whole (#1896). The query is one
 * entry read by key through the library's `rows` source
 * (`shared/records/rows-by-key.ts`), and so are the saved queries this
 * viewer's recent runs are of — ten at most — which the builder's Library tab
 * opens a recent run as; a run of a saved query the record holds no more is
 * forgotten. The builder saves through the record's write alone, each save
 * built from the entry it read.
 *
 * The frames draw no title and no breadcrumb: those are the host's, told what
 * the frame shows.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button as ChakraButton, VisuallyHidden } from "@chakra-ui/react";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons";
import { ArrayType, SortedMap, SortedSet, StringType, checkJq, compareFor, equalFor, none, parseFor, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import { SavedQueryType } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, ChipMenu, DEFAULT_RANK, EmptyStateView, NARROW_FRAME, useContainerWidth, useDataStable, useFormatters, useTrackedEvaluation,
    type ToolbarItem,
} from "@elaraai/east-ui-components";
import { changeCount, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { backToLibraryItems, viewEditItem, type LibraryNotice, type ViewOrEdit } from "../shared/library-frame.js";
import { useRowsByKey } from "../shared/records/rows-by-key.js";
import { shownView } from "../shared/views.js";
import { QueryBuilderView, type QueryBuilderInPlace } from "./builder.js";
import { downloadResult } from "./downloads.js";
import {
    useQueryCall, useQueryCollection, useQueryPlanOptions, useQuerySourceStatus, useQuerySplitCall, useQuerySplitExplain, useRecentQueries,
} from "./hooks.js";
import type { QueryWords } from "./model/words.js";
import type { QueryResult, QueryRoot } from "./one-shot.js";
import { querySourceId, type OpenQueryWrite, type QueryArrival, type QueryOpen } from "./open-query.js";
import { usePartStyles } from "./parts.js";
import { querySessionKey, useQueryActions, useQueryDrafts, type QueryDrafts } from "./query-actions.js";
import { queryEast } from "./query-east.js";
import { QueryResults, ResultStrips, pickedView, resultToolbarItems, type DownloadFormat, type ResultView } from "./results.js";
import { planRun, useQueryRun, type RunEditor, type RunPlan } from "./run.js";
import { entriesQuery, noTags, rootRefusal, savedEntries, type QueriesWrite, type SavedQueries, type SavedQuery } from "./session.js";
import { checkSteps } from "./steps/check.js";
import type { QueryView } from "./toolbar.js";
import { useQuerySession } from "./use-query-session.js";

/** A source's part of a slice. */
type Part = ValueTypeOf<RecordSliceBindType>;

const nameCompare = compareFor(StringType);
const nameEqual = equalFor(StringType);
/** One list of tags told from another. */
const tagsEqual = equalFor(ArrayType(StringType));
/** A String field's value, as the rail lists it. */
const readText = parseFor(StringType);

/** The saved queries' field their tags are narrowed by: what the rail's Tag values are of. */
const TAGS_FIELD = "tags";
/** No names: a frame that reads no saved query. */
const NO_NAMES: readonly string[] = [];
/** No tags known: a rail that offers none. */
const NO_TAGS: string[] = [];

/** View · Edit folds last, after the history's step, to its icons. */
const RANK_VIEW_EDIT = DEFAULT_RANK + 1;

/** A write for a reader's builder, which has nowhere to save: never called — it draws no Save. */
const NO_WRITE: QueriesWrite = {
    history: () => none,
    commit: { patch: () => Promise.reject(new Error("A readers' query library saves nothing")) },
};

/**
 * The tags the rail of a query library lists (east-workspace#1896): the
 * values of its `tags` field, in East's order — what a save popover suggests
 * as a tag is typed, in place of the tags of a record it does not read whole.
 * A rail that offers no tags knows none.
 *
 * @param part - The `rows` source's part of the library's slice; `undefined` where the slice has none, and no tag is known
 * @returns The tags, the same list while they are the same
 */
export function useRailTags(part: Part | undefined): readonly string[] {
    const offered = useMemo(() => part?.config.fields.some((field) => nameEqual(field.fieldId, TAGS_FIELD)) === true, [part]);
    const read = useCallback((): string[] => {
        if (part === undefined || !offered) return NO_TAGS;
        const known = new SortedSet<string>([], nameCompare);
        for (const value of part.values(TAGS_FIELD)) {
            const tag = readText(value.value);
            if (tag.success) known.add(tag.value);
        }
        return [...known];
    }, [part, offered]);
    const { result } = useTrackedEvaluation(read);
    // The last list read stands while its values are read again, and is the same list while the tags are the same.
    const [last, setLast] = useState<string[]>(NO_TAGS);
    const current = result.ok ? result.value : undefined;
    if (current !== undefined && !Object.is(last, current)) setLast(current);
    return useDataStable(current ?? last, tagsEqual);
}

/** What an author's frame is given: what its lead and its More do. */
export interface QueryFrameAuthor {
    /** The saved queries record's write. */
    readonly queries: QueriesWrite;
    /** Switches View · Edit. */
    readonly onSwitch: (next: ViewOrEdit) => void;
    /** Told a copy was made, with its name. */
    readonly onDuplicated: (name: string) => void;
    /** Told the query was deleted, with what to say of it. */
    readonly onDeleted: (notice: LibraryNotice) => void;
}

/** What both frames are given. */
interface QueryFrameProps {
    /** The `rows` source's part of the library's slice: what the query is read through, by key. */
    readonly part: Part;
    /** The root. */
    readonly root: QueryRoot;
    /** The words. */
    readonly words: QueryWords;
    /** An author's lead and More; `undefined` for a reader. */
    readonly author: QueryFrameAuthor | undefined;
    /** The result's views the library offers. */
    readonly resultViews: readonly ResultView[];
    /** Back to library. */
    readonly onBack: () => void;
    /** The builder's storage key in the library's frame: where it keeps each query's session. */
    readonly editKey: string;
    /** This viewer's recent runs' key. */
    readonly recentKey: string;
}

/** A frame that shows no query: Back to library over what it says. */
function FrameMessage({ storageKey, words, onBack, busy = false, children }: { storageKey: string; words: QueryWords; onBack: () => void; busy?: boolean; children: ReactNode }) {
    const m = words.messages;
    const toolbar = useMemo(() => backToLibraryItems(m.backToLibrary(), onBack, false), [m, onBack]);
    return <BuilderFrame storageKey={`${storageKey}.frame`} label={m.resultFrame()} toolbar={toolbar} busy={busy}>{children}</BuilderFrame>;
}

/** What a frame says while a read of the query it shows has not landed, or failed. */
function unreadQuery(read: { readonly ready: boolean; readonly error: string | undefined; readonly retry: () => void }, words: QueryWords): { readonly busy: boolean; readonly said: ReactNode } | undefined {
    const m = words.messages;
    if (read.error !== undefined) {
        return {
            busy: false,
            said: <BannerView status="error" title={m.queryUnread()} description={read.error}
                actions={<ChakraButton type="button" variant="outline" size="xs" onClick={read.retry}>{m.retry()}</ChakraButton>} />,
        };
    }
    if (!read.ready) return { busy: true, said: <VisuallyHidden role="status">{m.queryLoading()}</VisuallyHidden> };
    return undefined;
}

/** What a frame says of a saved query the record holds none of. */
function goneQuery(name: string, words: QueryWords): ReactNode {
    const m = words.messages;
    return <EmptyStateView icon={{ prefix: "fas", name: "magnifying-glass" }} title={m.queryGone({ name })} description={m.queryGoneBack()} />;
}

/** How the builder's runs reach e3, and how they plan: the seams a run takes, as the builder gathers them. */
function useRunSeams() {
    const call = useQueryCall();
    const split = useQuerySplitCall();
    const explain = useQuerySplitExplain();
    const collection = useQueryCollection();
    const status = useQuerySourceStatus();
    const options = useQueryPlanOptions();
    return useMemo(() => ({ call, split, explain, collection, status, options }), [call, split, explain, collection, status, options]);
}

/**
 * A saved query as a run plans it: its steps, checked — or, for a program
 * that is not steps, its jq — as the builder holds an open query.
 *
 * @param saved - The saved query
 * @param root - The root
 * @returns What planning its run needs
 */
function savedRunEditor(saved: SavedQuery, root: QueryRoot): RunEditor {
    const { header, query } = entriesQuery(savedEntries(saved, root.type));
    if (header.jq.type === "some") {
        return { view: "jq", header, query, checked: undefined, jqText: header.jq.value, jqChecked: checkJq(header.jq.value, root.type, { root: true }) };
    }
    return { view: "visual", header, query, checked: checkSteps(query, root.type), jqText: "", jqChecked: undefined };
}

/** The query's actions as the More at the end of an author's toolbar: the chip, its menu, and the popovers hung from it. */
function ResultMore({ saved, author, root, words, knownTags, drafts, editKey, recentKey, onHeld }: {
    saved: SavedQuery; author: QueryFrameAuthor; root: QueryRoot; words: QueryWords; knownTags: readonly string[]; drafts: QueryDrafts;
    editKey: string; recentKey: string; onHeld: (held: boolean) => void;
}) {
    const actions = useQueryActions({
        saved, queries: author.queries, root, words, knownTags, drafts, editKey, recentKey, onDuplicated: author.onDuplicated, onDeleted: author.onDeleted,
    });
    const open = actions?.open === true;
    useEffect(() => {
        onHeld(open);
        return () => onHeld(false);
    }, [open, onHeld]);
    if (actions === undefined) return null;
    return actions.hang(<ChipMenu label={words.messages.more()} icon={faEllipsis} data="data-query-more" onSelect={actions.onSelect}>{actions.items}</ChipMenu>);
}

/** Props of {@link QueryResultFrame}. */
export interface QueryResultFrameProps extends QueryFrameProps {
    /** The saved query it shows, by its name. */
    readonly name: string;
    /** The structural storage key. */
    readonly storageKey: string;
}

/**
 * Renders the View — a saved query's result, in the library's frame — see the
 * module docs.
 *
 * @param props - The source the query is read through, its name, the root, an author's lead, and who is told
 * @returns The frame
 */
export function QueryResultFrame(props: QueryResultFrameProps) {
    const { part, name, words, onBack, storageKey } = props;
    // The query: one entry, read by its name.
    const names = useMemo(() => [name], [name]);
    const read = useRowsByKey(part, names, StringType, SavedQueryType);
    const saved = read.rows.get(name);
    const unread = unreadQuery(read, words);
    if (unread !== undefined) return <FrameMessage storageKey={storageKey} words={words} onBack={onBack} busy={unread.busy}>{unread.said}</FrameMessage>;
    if (saved === undefined) return <FrameMessage storageKey={storageKey} words={words} onBack={onBack}>{goneQuery(name, words)}</FrameMessage>;
    return <ResultFrameView {...props} saved={saved} />;
}

/** The View over a saved query that has been read: its one run, its result, and its frame's row. */
function ResultFrameView({ part, root, words, author, resultViews, onBack, editKey, recentKey, storageKey, saved }: QueryResultFrameProps & { readonly saved: SavedQuery }) {
    const m = words.messages;
    const f = useFormatters();
    const { styles } = usePartStyles(words);
    const seg = useSlotStyles("seg");
    const widthRef = useRef<HTMLDivElement | null>(null);
    const width = useContainerWidth(widthRef);
    const phone = width > 0 && width <= NARROW_FRAME;

    // Its run joins this viewer's recent queries as a saved query's: what its delete forgets.
    const { remember } = useRecentQueries(recentKey);
    const onRan = useCallback((result: QueryResult, plan: RunPlan) => {
        const own = checkJq(plan.canonical, root.type, { root: true }).program;
        if (own === null) return;
        const reads = result.inputs.map((input) => ({ name: input.name, path: input.path }));
        remember({
            name: plan.name, description: plan.description, tags: noTags(), program: own,
            root: reads, sources: queryEast().sources(reads), saved_at: new Date(),
        }, true);
    }, [remember, root]);
    const { state: run, run: start } = useQueryRun(root, useRunSeams(), onRan);
    // The saved query runs once, as the frame opens: to read it again, it is opened again. One whose data sources are not
    // bound here is not run, and says why.
    const refusal = useMemo(() => rootRefusal(saved, root, words), [saved, root, words]);
    const plan = useMemo(() => (refusal === undefined ? planRun(savedRunEditor(saved, root), root) : undefined), [refusal, saved, root]);
    const ran = useRef(false);
    useEffect(() => {
        if (ran.current || plan === undefined) return;
        ran.current = true;
        start(plan);
    }, [plan, start]);
    const again = useCallback(() => { if (plan !== undefined) start(plan); }, [plan, start]);

    // How the result shows, and its downloads: the view the run picked until another is chosen, the note until dismissed.
    const output = run.status === "done" ? run.output : undefined;
    const picked = output === undefined ? undefined : pickedView(output);
    const [chosen, setChosen] = useState<ResultView | undefined>(undefined);
    const [note, setNote] = useState<string | undefined>(undefined);
    const asked = chosen ?? picked;
    const view = asked === undefined ? undefined : shownView(asked, resultViews);
    const onDismissNote = useCallback(() => setNote(undefined), []);
    const onDownload = useCallback((format: DownloadFormat) => {
        if (run.status !== "done" || run.output === undefined) return;
        setNote(downloadResult(run, format, saved.name, words));
    }, [run, saved.name, words]);

    // The row: Back to library; for an author View · Edit, Edit counting the builder's drafts; the result's own controls;
    // and, for an author, More.
    const knownTags = useRailTags(part);
    const drafts = useQueryDrafts(saved, author?.queries ?? NO_WRITE, root, editKey, words);
    const [moreHeld, setMoreHeld] = useState(false);
    const onSwitch = author?.onSwitch;
    const toolbar = useMemo((): ReadonlyArray<ToolbarItem | false | undefined> => [
        ...backToLibraryItems(m.backToLibrary(), onBack, author !== undefined),
        onSwitch !== undefined && viewEditItem({
            label: m.viewOrEdit(), view: m.viewResult(), edit: m.editQuery(), active: "view", onPick: onSwitch, rank: RANK_VIEW_EDIT,
            ...(drafts.count > 0 ? { unsaved: { count: f.number(drafts.count), name: m.editUnsaved({ n: drafts.count, count: f.number(drafts.count) }) } } : {}),
        }),
        ...resultToolbarItems({
            view: output === undefined ? undefined : view, downloadable: output?.paged === undefined, picked, onView: setChosen, views: resultViews, onDownload, words, styles, seg,
        }),
        author !== undefined && {
            key: "query-more", side: "end" as const, held: moreHeld,
            forms: [<ResultMore saved={saved} author={author} root={root} words={words} knownTags={knownTags} drafts={drafts} editKey={editKey} recentKey={recentKey} onHeld={setMoreHeld} />],
        },
    ], [m, f, onBack, author, onSwitch, drafts, output, view, picked, resultViews, onDownload, words, styles, seg, moreHeld, saved, root, knownTags, editKey, recentKey]);

    return (
        <BuilderFrame ref={widthRef} storageKey={`${storageKey}.frame`} label={m.resultFrame()} toolbar={toolbar}
            banners={refusal === undefined ? <ResultStrips state={run} stale={false} note={note} onDismissNote={onDismissNote} onRunAgain={again} words={words} /> : undefined}>
            {refusal !== undefined
                ? <EmptyStateView icon={{ prefix: "fas", name: "triangle-exclamation" }} title={refusal} />
                : <QueryResults state={run} stale={false} view={view ?? resultViews[0]!} words={words} storageKey={storageKey} controls={NO_CONTROLS} controlsBand={false} phone={phone} />}
        </BuilderFrame>
    );
}

/** The result's controls stand in the frame's own row: its results draw none. */
const NO_CONTROLS: readonly ToolbarItem[] = [];

/** Props of {@link QueryEditFrame}. */
export interface QueryEditFrameProps extends QueryFrameProps {
    /** The query it shows in the builder: a saved one, or a new one. */
    readonly open: QueryOpen;
    /** The query's views the library offers. */
    readonly views: readonly QueryView[];
    /** Told the query the builder's own tabs ask for — a new one on a data source, a recent run, the query a save renamed: the frame's host shows it there. */
    readonly onOpen: (next: QueryOpen) => void;
}

/**
 * Renders Edit — the builder over one query, in the library's frame — see
 * the module docs.
 *
 * @param props - The source the query is read through, the query, the root, the views, an author's lead, and who is told
 * @returns The builder, or — while its query cannot be drawn — the frame saying why
 */
export function QueryEditFrame({ part, root, words, author, views, resultViews, onBack, editKey, recentKey, open, onOpen }: QueryEditFrameProps) {
    const m = words.messages;
    const f = useFormatters();
    const sourceId = querySourceId(open);
    // What it reads of the saved queries, each by its name: the open query's entry, and the saved queries this viewer's
    // recent runs are of — ten at most — which its Library tab opens a recent run as.
    const { runs, forget } = useRecentQueries(recentKey);
    const openName = open.type === "saved" ? open.value : undefined;
    const names = useMemo(() => {
        const asked = runs.map((one) => one.run.name);
        return openName === undefined ? (asked.length === 0 ? NO_NAMES : asked) : [openName, ...asked];
    }, [openName, runs]);
    const read = useRowsByKey(part, names, StringType, SavedQueryType);
    // The rows last read stand while the names asked move — a save under a new name, another query opened — so the builder
    // is never taken down under its own save.
    const [last, setLast] = useState<SavedQueries | undefined>(undefined);
    const current = read.ready ? read.rows : undefined;
    if (current !== undefined && !Object.is(last, current)) setLast(current);
    const record = current ?? last;
    // A run of a saved query the record holds no more is forgotten: its query was deleted, or renamed.
    useEffect(() => {
        if (!read.ready) return;
        for (const one of runs) if (one.saved && !read.rows.has(one.run.name)) forget(one.run.name);
    }, [read.ready, read.rows, runs, forget]);

    // What its own tabs last asked for, and the notice they gave it; else the builder's own words for the query opened.
    const [asked, setAsked] = useState<{ sourceId: string; text: string | undefined } | undefined>(undefined);
    useEffect(() => {
        setAsked((was) => (was !== undefined && was.sourceId !== sourceId ? undefined : was));
    }, [sourceId]);
    const writeOpen = useCallback<OpenQueryWrite>((next, notice) => {
        setAsked({ sourceId: querySourceId(next), text: notice });
        onOpen(next);
    }, [onOpen]);
    const arrival = useMemo((): QueryArrival | undefined => {
        if (asked !== undefined && asked.sourceId === sourceId) return asked.text === undefined ? undefined : { sourceId, text: asked.text };
        if (open.type === "saved") return { sourceId, text: m.opened({ name: open.value }) };
        return { sourceId, text: open.value.from.type === "some" ? m.opened({ name: open.value.from.value.name }) : m.startedOn({ name: open.value.source }) };
    }, [asked, sourceId, open, m]);

    // The open query's session, over what was read: a save commits through the record's write alone.
    const session = useQuerySession({ handle: author?.queries ?? NO_WRITE, record, root, open, writeOpen, storageKey: querySessionKey(editKey), words });
    const saved = session.base?.saved;
    const edited = session.session;
    const version = session.version;
    const drafts = useMemo((): QueryDrafts => {
        // The session's version moves with its drafts, not its identity.
        void version;
        return { count: changeCount(edited), discard: () => edited.discard() };
    }, [edited, version]);
    const knownTags = useRailTags(part);
    // The query's actions, for an author's saved query: a query never saved has none.
    const actions = useQueryActions({
        saved: author === undefined ? undefined : saved, queries: author?.queries ?? NO_WRITE, root, words, knownTags, drafts, editKey, recentKey,
        onDuplicated: author?.onDuplicated ?? ignore, onDeleted: author?.onDeleted ?? ignore,
    });
    const onSwitch = author?.onSwitch;
    const inPlace = useMemo((): QueryBuilderInPlace => ({
        back: backToLibraryItems(m.backToLibrary(), onBack, onSwitch !== undefined && saved !== undefined),
        // View · Edit, where there is a saved query to view.
        viewEdit: onSwitch === undefined || saved === undefined ? undefined : viewEditItem({
            label: m.viewOrEdit(), view: m.viewResult(), edit: m.editQuery(), active: "edit", onPick: onSwitch, rank: RANK_VIEW_EDIT,
            ...(drafts.count > 0 ? { unsaved: { count: f.number(drafts.count), name: m.editUnsaved({ n: drafts.count, count: f.number(drafts.count) }) } } : {}),
        }),
        actions,
        saves: author !== undefined,
        knownTags,
        recent: record ?? NO_RECENT,
    }), [m, f, onBack, onSwitch, saved, drafts, actions, author, knownTags, record]);

    if (session.entries === undefined || record === undefined) {
        // Not read yet; unreadable; or a saved query the record holds none of.
        const unread = unreadQuery(read, words);
        return (
            <FrameMessage storageKey={editKey} words={words} onBack={onBack} busy={unread?.busy === true}>
                {unread !== undefined ? unread.said : goneQuery(openName ?? "", words)}
            </FrameMessage>
        );
    }
    return (
        <QueryBuilderView session={session} entries={session.entries} record={record} inPlace={inPlace} root={root} open={open}
            writeOpen={writeOpen} arrival={arrival} words={words} storageKey={editKey} recentKey={recentKey} views={views} resultViews={resultViews} />
    );
}

/** No saved query read: what a builder's Library tab resolves its recent runs against before any is. */
const NO_RECENT: SavedQueries = new SortedMap<string, SavedQuery>([], nameCompare);
const ignore = (): void => {};
