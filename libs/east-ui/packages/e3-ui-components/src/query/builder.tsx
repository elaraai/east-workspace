/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraQueryBuilder` — the renderer of the `QueryBuilder` extension
 * declared in `@elaraai/e3-ui` (#935): the query builder, built in the browser
 * from its interface — the saved queries record bound with its patch, the data
 * sources it may read, the query it shows and who to tell of another, and its
 * name.
 *
 * As Studio's builder is the canvas's, it is:
 * - **the record**, read where the builder renders and again when it moves;
 *   a failed read is a banner;
 * - **the root**, each bound data source a root field, by its name
 *   ({@link useQueryRoot});
 * - **the open query**, its host's when it gives one — the builder shows it,
 *   and tells the host when its own tabs ask for another — else the builder's
 *   own, kept under its storage key ({@link useOpen}, #1668), a new query on
 *   the first bound data source to begin with;
 * - **the editing session**, one per open query ({@link useQuerySession}):
 *   every gesture of the surfaces is one transaction, which the history item
 *   in the one toolbar undoes, redoes and discards, and Apply — the builder's
 *   Save — commits the query as one patch on the record, once it is finished
 *   and checks;
 * - **the layout**, the shared `BuilderFrame` (#1125): the one toolbar (#936:
 *   the history item, Copy jq, Save… and Run — a row short of room folding
 *   Copy jq and Save… into one ⋯ chip, #1229); the result's strips as its
 *   banners, under the toolbar, the builder's full width; the pane at its
 *   start, with the tabs Query — Visual · jq at the top of its body —
 *   Datasets and Library, its open tab and its collapse the builder's to
 *   drive, pinned beside the results while they keep their room and over
 *   them otherwise; the results as main, Table · Tree and Download ▾ in their
 *   band, which lines up with the pane's tab row; and the status line as its
 *   footer.
 *
 * The Query tab (#936) edits the open query ({@link useQueryEditor}), its
 * slots' autocomplete hanging inside the builder; Save… names, describes and tags
 * it in the save popover, and saves it through the session's Apply. Run, ⌘/Ctrl ⏎
 * anywhere in the builder, and opening a saved query run it (#938, `run.ts`),
 * each run planned as one call or as a split call over a dataset larger than
 * one piece (#941, `plan.ts`): the results show what came back and how it was
 * read, a fresh visual run's counts its shape lines, and each run that answers
 * joins this viewer's recent queries. The
 * Datasets tab (#939) lists the data sources, and a click starts a new query
 * on one; the Library tab lists this viewer's recent runs and the saved
 * queries, and a click opens one, which runs. A query opened or started there
 * arrives with its notice, and one its host opens in it with the builder's own
 * ("Opened “Big orders”."); ⌘/Ctrl / opens the Datasets tab. The builder fills
 * its host and draws no border around itself.
 *
 * The builder itself is {@link QueryBuilderView}, over what it holds of the
 * saved queries (east-workspace#1896): the record whole, as the tag reads it;
 * or — in a query library's frame ({@link QueryBuilderInPlace}, `query-frame.tsx`)
 * — the open query's entry alone, read by key. There its toolbar leads with
 * Back to library and View · Edit, its More holds the query's actions, a name
 * another query holds is refused by the commit, its tags' suggestions are the
 * rail's, its Library tab lists Recent alone, and no saved query is offered
 * to start from: the saved queries are one Back away, and listing them would
 * read the record whole. A reader's new query has nowhere to save: no Save…,
 * and no Save in its history.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Box, Button, useSlotRecipe } from "@chakra-ui/react";
import { SortedSet, StringType, checkJq, compareFor, equalFor, equivalentFor, variant, type ValueTypeOf, type option } from "@elaraai/east";
import { QueryBuilderComponent, QueryBuilderPayloadType, queryKeys } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, EmptyStateView, NARROW_FRAME, SessionBanners, historyShortcut, historyToolbarItem, implementUIComponent, sessionErrorText, typedInto, useContainerWidth, usePersistedState,
    useTrackedEvaluation,
    type BuilderFrameDock, type EditIssue, type EditSession, type EditingWords, type HistoryAction, type ToolbarItem,
} from "@elaraai/east-ui-components";
import { LoadingLine, keptRead, unsavedText } from "@elaraai/east-ui-components/internal";
import { useE3ConfigOptional } from "../platform/e3-config.js";
import { SlotAutocomplete } from "./autocomplete.js";
import { DatasetsTab, type SourceRole } from "./datasets-tab.js";
import {
    useQueryCall, useQueryCollection, useQueryPlanOptions, useQueryRoot, useQuerySourceStatus, useQuerySplitCall, useQuerySplitExplain, useQuerySummaries, useRecentQueries,
} from "./hooks.js";
import { downloadResult } from "./downloads.js";
import type { SavedOffer, SlotItem } from "./model/slots.js";
import { describeQuery } from "./model/step-words.js";
import type { QueryWords } from "./model/words.js";
import type { Card } from "./model/cards.js";
import type { QueryResult, QueryRoot } from "./one-shot.js";
import { LibraryTab } from "./library-tab.js";
import { OPEN_QUERY, newQuery, querySourceId, type OpenQueryWrite, type QueryArrival, type QueryOpen } from "./open-query.js";
import { usePartStyles, type Styles } from "./parts.js";
import { queryEast } from "./query-east.js";
import { QueryTabPanel } from "./query-tab.js";
import { QueryLiveBand, phoneQueryToolbar } from "./phone.js";
import { QueryPhoneView } from "./phone-steps.js";
import { QueryResults, ResultStrips, pickedView, resultFooter, resultToolbarItems, type DownloadFormat, type ResultView } from "./results.js";
import { canonicalProgram, planRun, useQueryRun, type RunPlan } from "./run.js";
import { QuerySavePopover } from "./save-popover.js";
import {
    entriesQuery, noTags, queryEntries, queryProgram, savedEntries, savedOffers, type QueryEntry, type SavedQueries, type SavedQuery,
} from "./session.js";
import { QueryStatusLine, type QuerySaveLine } from "./status-line.js";
import { queryToolbarItems, type QueryView } from "./toolbar.js";
import { useQueryEditor, type SlotPopover } from "./use-query-editor.js";
import { useQuerySession, type QuerySessionState } from "./use-query-session.js";
import { useQueryEditingWords, useQueryWords } from "./words.js";
import type { LibraryActions } from "../shared/library-frame.js";
import { useOpen } from "../shared/open.js";
import { shownView, shownViews } from "../shared/views.js";

/** The renderer's payload, decoded. */
type QueryBuilderValue = ValueTypeOf<typeof QueryBuilderComponent.schema>;

/** The payload's equivalence: its data, and its functions by their IR and what they capture. */
const payloadEquivalent = equivalentFor(QueryBuilderPayloadType);
const nameEqual = equalFor(StringType);
const nameCompare = compareFor(StringType);

/** The query's views, in the switch's order. */
const QUERY_VIEWS = ["visual", "jq"] as const;
/** The result's views, in the switch's order. */
const RESULT_VIEWS = ["table", "tree"] as const;

/** How long "Saved" keeps the success ink after a save. */
const SAVED_MS = 1800;

/** No name is taken before the commit, in a library's frame: the builder holds no other query's name, and the commit refuses one another holds. */
const NONE_TAKEN: ReadonlySet<string> = new Set();
/** No saved query is offered to start from, in a library's frame. */
const NO_OFFERS: SavedOffer[] = [];

/** A tab of the pane. */
export type QueryTab = "query" | "datasets" | "library";

/** Where an issue the history item goes to is: its step, and its slot. */
export interface QueryFocus {
    /** The step's id, or `$query` for the query as a whole. */
    readonly entry: string;
    /** The slot, when the issue is on one. */
    readonly slot: string | undefined;
}

/** Props of {@link EastChakraQueryBuilder}. */
export interface EastChakraQueryBuilderProps {
    /** The payload, decoded. */
    value: QueryBuilderValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * Why the open query cannot be saved now, in the history item's words: the
 * first issue — a problem, a step not finished, the source's refusal — else
 * the session's error, else its state: drafts gone stale under a change of the
 * record, or another save of the query still running.
 */
function refusalOf(session: EditSession<QueryEntry>, words: EditingWords): string {
    const readiness = session.readiness;
    const issues = readiness.type === "ready" ? session.issues : readiness.value;
    if (issues.length > 0) return issues[0]!.message;
    const unsaved = unsavedText(session, words);
    if (unsaved !== undefined) return unsaved;
    if (session.error !== undefined) return sessionErrorText(session.error, words);
    if (session.stale) return words.m.historyStatus({ status: "stale" });
    return words.m.historyStatus({ status: session.status === "idle" ? "applying" : session.status });
}

/**
 * Renders the query builder — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The builder
 */
export const EastChakraQueryBuilder = memo(function EastChakraQueryBuilder({ value, storageKey }: EastChakraQueryBuilderProps) {
    const words = useQueryWords();
    const m = words.messages;
    const { queries: handle, datasets } = value;
    const id = value.id.type === "some" ? value.id.value : undefined;
    const keys = useMemo(() => queryKeys(id), [id]);

    // The record, read where the builder renders, and again when it moves.
    const read = useCallback(() => handle.read(), [handle]);
    const { result } = useTrackedEvaluation(read);
    const record = result.ok ? result.value : undefined;

    // The root: each bound data source, by its name.
    const root = useQueryRoot(datasets, words);

    // The open query: its host's, else its own — the new query on the first data source until another is opened, the one
    // `Query.open.on` gives a host for that source.
    const firstSource = datasets[0]?.name ?? "";
    const first = useMemo((): QueryOpen => queryEast().openOn(firstSource), [firstSource]);
    // The query it kept from before stands while it is still saved, or its data source still bound.
    const stands = useCallback((kept: QueryOpen) => {
        if (record === undefined || typeof root === "string") return false;
        return kept.type === "saved" ? record.has(kept.value) : root.entries.some((entry) => nameEqual(entry.name, kept.value.source));
    }, [record, root]);
    const [open, openAnother] = useOpen({
        codec: OPEN_QUERY, storageKey: `${storageKey}.open`, given: value.query, first, stands,
        onOpen: value.onOpen.type === "some" ? value.onOpen.value : undefined,
    });
    const sourceId = querySourceId(open);
    // What its own tabs last asked for, and the notice they gave it — none for a query asked for without one.
    const [asked, setAsked] = useState<{ sourceId: string; text: string | undefined } | undefined>(undefined);
    const writeOpen = useCallback<OpenQueryWrite>((next, notice) => {
        setAsked({ sourceId: querySourceId(next), text: notice });
        openAnother(next);
    }, [openAnother]);
    // What a tab asked for is that opening's alone: once another query opens it is forgotten, so the same query opened
    // again later — by its host — arrives with the builder's own words, never an old tab's.
    useEffect(() => {
        setAsked((was) => (was !== undefined && was.sourceId !== sourceId ? undefined : was));
    }, [sourceId]);
    // The notice the open query arrives with: its own tab's when one of them asked for it, else — its host opened it —
    // the builder's own words.
    const arrival = useMemo((): QueryArrival | undefined => {
        if (asked !== undefined && asked.sourceId === sourceId) return asked.text === undefined ? undefined : { sourceId, text: asked.text };
        if (open.type === "saved") return { sourceId, text: m.opened({ name: open.value }) };
        return { sourceId, text: open.value.from.type === "some" ? m.opened({ name: open.value.from.value.name }) : m.startedOn({ name: open.value.source }) };
    }, [asked, sourceId, open, m]);
    const session = useQuerySession({ handle, record, root, open, writeOpen, storageKey: `${storageKey}.query`, words });
    const views = useMemo(() => shownViews(QUERY_VIEWS, value.views), [value.views]);
    const resultViews = useMemo(() => shownViews(RESULT_VIEWS, value.resultViews), [value.resultViews]);

    if (!result.ok) {
        const message = result.error instanceof Error ? result.error.message : String(result.error);
        return <BannerView status="error" title={m.savedUnreadable({ message })} />;
    }
    if (typeof root === "string") return <BannerView status="error" title={root} />;
    if (session.entries === undefined || record === undefined) {
        const name = open.type === "saved" ? open.value : "";
        return <EmptyStateView icon={{ prefix: "fas", name: "magnifying-glass" }} title={m.queryGone({ name })} description={m.queryGoneHint()} />;
    }
    return (
        <QueryBuilderView session={session} entries={session.entries} record={record} root={root} open={open}
            writeOpen={writeOpen} arrival={arrival} words={words} storageKey={storageKey} recentKey={keys.recent} views={views} resultViews={resultViews} />
    );
}, (prev, next) => payloadEquivalent(prev.value, next.value) && prev.storageKey === next.storageKey);

/**
 * A builder in a query library's frame (east-workspace#1897): the lead of its
 * toolbar's row, the query's actions, and what stands in for the record it
 * does not read whole.
 */
export interface QueryBuilderInPlace {
    /** Back to library, and the rule after it: the first of the toolbar's row. */
    readonly back: readonly ToolbarItem[];
    /** View · Edit, after it; `undefined` where there is nothing to view — a query never saved, or a reader's. */
    readonly viewEdit: ToolbarItem | undefined;
    /** The query's actions, in the toolbar's More, which then always stands at the row's end; `undefined` for a query never saved, and for a reader. */
    readonly actions: LibraryActions | undefined;
    /** Whether it saves: a reader's new query has nowhere to save, so no Save… and no Save in its history. */
    readonly saves: boolean;
    /** The tags suggested as one is typed in the save popover: the rail's. */
    readonly knownTags: readonly string[];
    /** The saved queries this viewer's recent runs are of, read by key: what a recent run of a saved query opens. None of them is listed. */
    readonly recent: SavedQueries;
}

/** Props of {@link QueryBuilderView}. */
export interface QueryBuilderViewProps {
    /** The open query's session. */
    readonly session: QuerySessionState;
    /** The query's entries as the drafts stand. */
    readonly entries: readonly QueryEntry[];
    /** The saved queries it holds: the record whole, or — in a library's frame — the open query's entry alone, read by key. */
    readonly record: SavedQueries;
    /** In a query library's frame: its toolbar's lead, the query's actions, and what stands in for the record it does not read whole. */
    readonly inPlace?: QueryBuilderInPlace | undefined;
    /** The root. */
    readonly root: QueryRoot;
    /** The open query. */
    readonly open: QueryOpen;
    /** Asks for another query — the builder's own opens, a host's is the host's to change — with the notice it arrives with. */
    readonly writeOpen: OpenQueryWrite;
    /** The notice the open query arrives with. */
    readonly arrival: QueryArrival | undefined;
    /** The words. */
    readonly words: QueryWords;
    /** The structural storage key. */
    readonly storageKey: string;
    /** This viewer's recent runs' storage key. */
    readonly recentKey: string;
    /** The query's views this builder offers. */
    readonly views: readonly QueryView[];
    /** The result's views this builder offers. */
    readonly resultViews: readonly ResultView[];
}

/**
 * The builder over a query it can edit: the toolbar, the pane, the results
 * and the status line — see the module docs.
 *
 * @param props - The open query's session, what the builder holds of the saved queries, the root, and — in a library's frame — its lead ({@link QueryBuilderViewProps})
 * @returns The builder
 */
export function QueryBuilderView({ session: state, entries, record, inPlace, root, open, writeOpen, arrival, words, storageKey, recentKey, views, resultViews }: QueryBuilderViewProps) {
    const ps = usePartStyles(words);
    const { styles } = ps;
    const seg = useSlotRecipe({ key: "seg" })() as Styles;
    const editingWords = useQueryEditingWords();
    const m = words.messages;
    const { session, sourceId, naming, setNaming, base, commitNew } = state;
    // Whether it holds the record whole — the tag's — or, in a library's frame, the open query's entry alone.
    const whole = inPlace === undefined;
    const saves = inPlace?.saves !== false;
    // A reader's new query has nowhere to save: its history's Save — the shortcut's too — does nothing.
    const sessionAction = state.onAction;
    const onAction = useCallback((action: HistoryAction) => {
        if (action === "apply" && !saves) return;
        sessionAction(action);
    }, [sessionAction, saves]);
    const workspace = useE3ConfigOptional()?.workspace;
    const [element, setElement] = useState<HTMLDivElement | null>(null);
    const bounds = useCallback(() => element, [element]);
    // A phone's frame: the builder's own width, as the frame's is (`Query Builder Phone Spec.md`).
    const widthRef = useRef<HTMLDivElement | null>(null);
    const width = useContainerWidth(widthRef);
    const phone = width > 0 && width <= NARROW_FRAME;

    // ── The pane: its open tab and its collapse, the builder's to drive ──
    const [tab, setTab] = useState<QueryTab>("query");
    const [focus, setFocus] = useState<QueryFocus | undefined>(undefined);
    const { state: pane, setState: setPane } = usePersistedState<{ collapsed: boolean }>(`${storageKey}.pane.collapsed`, { collapsed: false }, keptRead.record({ collapsed: keptRead.boolean }));
    const shown = useRef(sourceId);
    useEffect(() => {
        // Opening or starting a query opens the Query tab.
        if (shown.current === sourceId) return;
        shown.current = sourceId;
        setTab("query");
        setFocus(undefined);
    }, [sourceId]);
    const onTabChange = useCallback((key: string) => {
        if (key === "query" || key === "datasets" || key === "library") setTab(key);
    }, []);
    const onCollapsedChange = useCallback((collapsed: boolean) => setPane({ collapsed }), [setPane]);
    const onShowQuery = useCallback(() => {
        setTab("query");
        setPane({ collapsed: false });
    }, [setPane]);

    // ── Runs and summaries: one-shot calls, and a run's split call (#941), its explain (#1132) and its output (#1113) ──
    const call = useQueryCall();
    const split = useQuerySplitCall();
    const explain = useQuerySplitExplain();
    const collection = useQueryCollection();
    const status = useQuerySourceStatus();
    const planOptions = useQueryPlanOptions();
    const seams = useMemo(() => ({ call, split, explain, collection, status, options: planOptions }), [call, split, explain, collection, status, planOptions]);
    // Each run that answers is one of this viewer's recent queries: the query's own program checked — a visual
    // run sends the counting program, which is not the query — its name and what it read. A run holds no tags: they
    // are a saved query's, given as it is saved.
    const { recent, remember } = useRecentQueries(recentKey);
    const wasSaved = base?.saved !== undefined;
    const onRan = useCallback((result: QueryResult, plan: RunPlan) => {
        const own = checkJq(plan.canonical, root.type, { root: true }).program;
        if (own === null) return;
        const read = result.inputs.map(input => ({ name: input.name, path: input.path }));
        remember({
            name: plan.name, description: plan.description, tags: noTags(), program: own,
            root: read, sources: queryEast().sources(read), saved_at: new Date(),
            // A run of a saved query is forgotten with it, when it is deleted.
        }, wasSaved);
    }, [remember, root, wasSaved]);
    const { state: lastRunState, run: start } = useQueryRun(root, seams, onRan);
    // A query never run has nothing to read on a phone, whatever the query before it gave (QP15, 5b).
    const ranQuery = useRef<string | undefined>(undefined);
    const neverRun = phone && ranQuery.current !== sourceId;
    const run = useMemo((): typeof lastRunState => (neverRun ? { status: "idle" } : lastRunState), [neverRun, lastRunState]);
    const summaries = useQuerySummaries(root, call);
    // The saved queries offered to start from: the record's, where the builder holds it whole.
    const saved = useMemo(() => (whole ? savedOffers(record, root) : NO_OFFERS), [whole, record, root]);
    const onOpenSaved = useCallback((name: string) => writeOpen(variant("saved", name)), [writeOpen]);

    // ── Opening and starting queries from the Datasets and Library tabs (#939) ──
    // The query opened arrives with its notice, shown when it opens.
    const arrive = useCallback((next: QueryOpen, text: string) => writeOpen(next, text), [writeOpen]);
    const onStart = useCallback((name: string) => arrive(newQuery(name), m.startedOn({ name })), [arrive, m]);
    const onOpenFromLibrary = useCallback((name: string) => arrive(variant("saved", name), m.openedFromLibrary({ name })), [arrive, m]);
    const onOpenRun = useCallback((run: SavedQuery) => {
        const { header, query } = entriesQuery(savedEntries(run, root.type));
        const source = header.jq.type === "none" ? query.source : run.root[0]?.name ?? root.entries[0]?.name ?? "";
        arrive(newQuery(source, run), m.openedFromLibrary({ name: run.name }));
    }, [arrive, root, m]);
    // A fresh run of the steps counts their shape lines: fresh while the steps print as the program it ran.
    const steps = useMemo(() => {
        const { header, query } = entriesQuery(entries);
        return canonicalProgram(queryProgram(header, query, root.type));
    }, [entries, root]);
    const counts = run.status === "done" && run.output?.counts !== undefined && run.plan.canonical === steps ? run.output.counts : undefined;

    // ── Editing the open query ──────────────────────────────────────────
    const editor = useQueryEditor({
        entries, current: state.current, gesture: state.gesture, version: state.version, root, views, words, summaries, saved, onOpenSaved, onShowQuery,
        bounds, sourceId, counts, arrival,
    });
    const { leaveJq } = editor;
    // A run takes the jq as typed: left first, one gesture.
    const onRun = useCallback(() => {
        leaveJq();
        ranQuery.current = sourceId;
        start(planRun(editor, root));
    }, [leaveJq, start, editor, root, sourceId]);
    // Run in the Query view closes it onto the fresh result; with an issue it stays, the issue's clause open (QP29).
    const onRunFromView = useCallback(() => {
        const issue = session.readiness.type === "ready" ? session.issues[0] : session.readiness.value[0];
        if (issue !== undefined) {
            setFocus({ entry: issue.entry, slot: issue.field.type === "some" ? issue.field.value : undefined });
            return;
        }
        onRun();
        setPane({ collapsed: true });
    }, [session, onRun, setPane]);
    // Starting a query opens its Query view; opening a saved one lands on its result (QP38).
    useEffect(() => {
        if (!phone) return undefined;
        const toResult = open.type === "saved" || open.value.from.type === "some";
        let live = true;
        // After the frame closes a pane that starts to overlay, which it tells through a microtask.
        queueMicrotask(() => {
            if (!live) return;
            if (!toResult) setTab("query");
            setPane({ collapsed: toResult });
        });
        return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a phone's frame, and each query opened.
    }, [phone, sourceId]);
    // Opening a saved query runs it, and so does opening a recent run as a new query; starting a new one does not.
    const ranFor = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (ranFor.current === sourceId) return;
        ranFor.current = sourceId;
        if (open.type === "saved" || open.value.from.type === "some") onRun();
    }, [sourceId, open, onRun]);

    // What the open query reads, for the Datasets tab: its source and what it looks up, or, as jq, what it reads.
    const reads = useMemo((): ReadonlyMap<string, SourceRole> => {
        const roles = new Map<string, SourceRole>();
        const { header, query } = editor;
        if (header.jq.type === "some") {
            for (const name of checkJq(header.jq.value, root.type, { root: true }).reads) roles.set(name, "source");
            return roles;
        }
        roles.set(query.source, "source");
        for (const step of query.steps) {
            if (step.type === "lookup" && step.value.dataset.type === "some" && !roles.has(step.value.dataset.value)) roles.set(step.value.dataset.value, "lookedUp");
        }
        return roles;
    }, [editor, root]);

    // ── The result: fresh or stale, how it shows, and its downloads ─────
    const now = useMemo(() => canonicalProgram(editor.program), [editor.program]);
    const output = run.status === "done" ? run.output : undefined;
    const stale = run.status === "done" && run.plan.canonical !== now;
    const picked = output === undefined ? undefined : pickedView(output);
    const [chosen, setChosen] = useState<{ n: number; view: ResultView } | undefined>(undefined);
    const [noted, setNoted] = useState<{ n: number; text: string } | undefined>(undefined);
    const n = run.status === "idle" ? 0 : run.n;
    // The run the rows a phone keeps under a failed one are from (QP14).
    const lastRun = useRef<number | undefined>(undefined);
    const lastRunAt = useRef<Date | undefined>(undefined);
    const lastCount = useRef<string | undefined>(undefined);
    const lastView = useRef<ResultView | undefined>(undefined);
    if (run.status === "idle") {
        lastRun.current = undefined; lastRunAt.current = undefined; lastCount.current = undefined; lastView.current = undefined;
    } else if (run.status === "done" && run.output !== undefined) {
        lastRun.current = run.n; lastRunAt.current = run.at; lastCount.current = resultFooter(run, words).count;
    }
    // The view chosen and the note last until the next run.
    const asked = chosen !== undefined && chosen.n === n ? chosen.view : picked;
    const view = asked === undefined ? undefined : shownView(asked, resultViews);
    const note = noted !== undefined && noted.n === n ? noted.text : undefined;
    if (view !== undefined && output !== undefined) lastView.current = view;
    // A phone keeps the last result under a run that goes or gave none (QP14), and so its view and its count.
    const phoneView = output !== undefined ? view : lastView.current;
    const onView = useCallback((next: ResultView) => setChosen({ n, view: next }), [n]);
    const onDismissNote = useCallback(() => setNoted(undefined), []);
    const onDownload = useCallback((format: DownloadFormat) => {
        if (run.status !== "done" || run.output === undefined) return;
        const text = downloadResult(run, format, editor.header.name, words);
        if (text !== undefined) setNoted({ n, text });
    }, [run, n, editor.header.name, words]);

    // ── The history item, and the keys ──────────────────────────────────
    const onIssue = useCallback((issue: EditIssue) => {
        onShowQuery();
        setFocus({ entry: issue.entry, slot: issue.field.type === "some" ? issue.field.value : undefined });
    }, [onShowQuery]);
    useEffect(() => {
        if (focus === undefined || element === null) return;
        for (const card of element.querySelectorAll<HTMLElement>("[data-step-id]")) {
            if (card.getAttribute("data-step-id") === focus.entry) card.scrollIntoView?.({ block: "nearest" });
        }
    }, [focus, element]);
    // ⌘/Ctrl ⏎ runs, anywhere in the builder — a field too. It is taken as the key comes down to its target, ahead of
    // a field that takes every ⏎ for its own: the save popover's tags box, which would add the tag typed. A field that
    // leaves a key already taken, as that one does, then does nothing with it.
    const onRunKey = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (!(event.metaKey || event.ctrlKey) || event.key !== "Enter" || event.defaultPrevented) return;
        event.preventDefault();
        onRun();
    }, [onRun]);
    const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (event.defaultPrevented) return;
        // ⌘/Ctrl / opens the Datasets tab, the pane expanded.
        if ((event.metaKey || event.ctrlKey) && event.key === "/") {
            event.preventDefault();
            setTab("datasets");
            setPane({ collapsed: false });
            return;
        }
        // A field typed into keeps its own undo.
        if (typedInto(event.target)) return;
        const action = historyShortcut(event);
        if (action === undefined) return;
        event.preventDefault();
        onAction(action);
    }, [onAction, setPane]);

    // ── Saving ──────────────────────────────────────────────────────────
    // The names the other saved queries hold: the record's, where the builder holds it whole. In a library's frame it
    // holds no other query's name, and the commit refuses one another holds, in the same words.
    const taken = useMemo((): ReadonlySet<string> => {
        if (!whole) return NONE_TAKEN;
        const names = new Set<string>();
        for (const name of record.keys()) {
            if (base?.saved === undefined || !nameEqual(name, base.saved.name)) names.add(name);
        }
        return names;
    }, [whole, record, base]);
    const generated = useMemo(() => (editor.checked === undefined ? "" : describeQuery(editor.query, editor.checked, words)),
        [editor.query, editor.checked, words]);
    // The tags the saved queries hold, in East's order: what the save popover suggests as a tag is typed. In a library's
    // frame, the rail's.
    const railTags = inPlace?.knownTags;
    const knownTags = useMemo(() => {
        if (railTags !== undefined) return railTags;
        const known = new SortedSet<string>([], nameCompare);
        for (const query of record.values()) for (const tag of query.tags) known.add(tag);
        return [...known];
    }, [railTags, record]);
    // ── The save state: Saved for a moment after a save, then quiet ─────
    const [fresh, setFresh] = useState(false);
    const [savedAt, setSavedAt] = useState<Date | undefined>(undefined);
    const freshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const markSaved = useCallback(() => {
        setFresh(true);
        setSavedAt(new Date());
        clearTimeout(freshTimer.current);
        freshTimer.current = setTimeout(() => setFresh(false), SAVED_MS);
    }, []);
    useEffect(() => () => clearTimeout(freshTimer.current), []);
    useEffect(() => {
        let was = session.status;
        const unsubscribe = session.subscribe(() => {
            if (was === "reconciling" && session.status === "idle") markSaved();
            was = session.status;
        });
        return unsubscribe;
    }, [session, markSaved]);

    const { current, gesture } = state;
    const onSave = useCallback(async (name: string, description: option<string>, tags: SavedQuery["tags"]): Promise<string | undefined> => {
        // The jq as typed first, then the name, the description and the tags: one gesture each, on the drafts as they stand.
        leaveJq();
        const now = current();
        if (now === undefined) return undefined;
        const { header, query } = entriesQuery(now);
        // The tags as a save keeps them, so the query holds what its record will.
        const next = queryEntries({ ...header, name, description, tags: queryEast().tags(tags) }, query.steps);
        gesture(next, "typed", m.nameGesture());
        // Nothing changed on an already-saved query closes the popover; a new query never saved yet still commits
        // as it stands (e.g. saved under its default untitled name with no edits yet).
        if (session.pending === 0) {
            if (base?.saved !== undefined) return undefined;
            if (session.readiness.type !== "ready" || session.locked) return refusalOf(session, editingWords);
            const why = await commitNew(next);
            if (why === undefined) markSaved();
            return why;
        }
        // Drafts that cannot be saved say why, and keep it open.
        if (!session.canApply) return refusalOf(session, editingWords);
        await session.apply();
        switch (session.status) {
            case "rejected": case "conflict": case "notSaved": case "unknown": return refusalOf(session, editingWords);
            default: return undefined;
        }
    }, [leaveJq, current, gesture, session, base, commitNew, markSaved, editingWords, m]);
    const trigger = useMemo(() => <Button size="sm" variant="outline" data-query-save-open="">{m.saveAs()}</Button>, [m]);
    const phoneTrigger = useMemo(() => <Button size="md" variant="outline" css={styles.phoneSave} data-query-save-open="">{m.saveAs()}</Button>, [m, styles]);
    const savePopover = (
        <QuerySavePopover open={naming} onOpenChange={setNaming} trigger={trigger} tags={editor.header.tags} knownTags={knownTags}
            name={editor.header.name} taken={taken} description={editor.header.description} generated={generated} onSave={onSave} />
    );
    // Save… folded into the toolbar's ⋯ chip (#1229): the popover hangs from the chip.
    const saveFrom = (anchor: ReactNode) => (
        <QuerySavePopover open={naming} onOpenChange={setNaming} anchor={anchor} tags={editor.header.tags} knownTags={knownTags}
            name={editor.header.name} taken={taken} description={editor.header.description} generated={generated} onSave={onSave} />
    );
    const saveState: QuerySaveLine["state"] = base?.saved === undefined ? "new" : session.pending > 0 ? "unsaved" : "saved";
    const save: QuerySaveLine = { state: saveState, fresh: fresh && saveState === "saved", word: m.saveState({ state: saveState }) };

    // ── The layout: the builder frame (#1125) ───────────────────────────
    const history = historyToolbarItem({ session, words: editingWords, editing: false, onIssue, onAction, saves });
    // In a library's frame the row leads with Back to library and View · Edit — a phone's too.
    const lead = useMemo((): readonly ToolbarItem[] => (inPlace === undefined ? [] : [...inPlace.back, ...(inPlace.viewEdit === undefined ? [] : [inPlace.viewEdit])]), [inPlace]);
    const toolbar = phone ? [...lead, ...phoneQueryToolbar({
        history, state: run, view: phoneView, keptCount: lastCount.current, onView, views: resultViews, onDownload, onRun, name: editor.header.name, width, words,
    })] : queryToolbarItems({
        lead,
        history,
        copyText: () => editor.program,
        save: saves ? savePopover : undefined,
        saveFrom,
        onSaveAs: () => setNaming(true),
        saving: naming,
        actions: inPlace?.actions,
        running: run.status === "running",
        onRun,
        words,
        styles,
    });
    const openedNotice = phone && arrival !== undefined && (open.type === "saved" || open.value.from.type === "some")
        ? editor.notices.find((notice) => notice.text === arrival.text) : undefined;
    // A phone's one notice over the strip (QP16): the newest of a download's, a save's and the query opened's.
    const controls = resultToolbarItems({
        view: output === undefined ? undefined : view, downloadable: output?.paged === undefined, picked, onView, views: resultViews, onDownload, words, styles, seg,
    });
    const tabs = (["query", "datasets", "library"] as const).map((key) => ({
        key,
        label: m.tab({ tab: key }),
        body: key === "query"
            ? phone
                ? <QueryPhoneView editor={editor} ps={ps} workspace={workspace} focus={focus?.entry} elsewhere={openedNotice} save={save}
                    description={editor.header.description.type === "some" ? editor.header.description.value : generated} running={run.status === "running"} onRun={onRunFromView} drafted={session.pending > 0} onOpenLibrary={() => setTab("library")}
                    saveButton={!saves ? undefined : <QuerySavePopover phone pending={session.pending} open={naming} onOpenChange={setNaming} trigger={phoneTrigger}
                        tags={editor.header.tags} knownTags={knownTags}
                        name={editor.header.name} taken={taken} description={editor.header.description} generated={generated} onSave={onSave} />} />
                : <QueryTabPanel editor={editor} ps={ps} workspace={workspace} focus={focus?.entry} />
            : (
                <Box css={styles.tab} data-query-tab={key} data-library-phone={phone ? "query" : undefined}>
                    {key === "datasets"
                        // Each tab's library has an id of its own, under the builder's keys.
                        ? <DatasetsTab root={root} reads={reads} onStart={onStart} id={`${recentKey}.datasets`} words={words} storageKey={`${storageKey}.datasets`} />
                        // In a library's frame it lists Recent alone: the saved queries are one Back away.
                        : <LibraryTab record={inPlace === undefined ? record : inPlace.recent} listSaved={whole} recent={recent} root={root} open={open}
                            onOpenSaved={onOpenFromLibrary} onOpenRun={onOpenRun}
                            id={`${recentKey}.library`} ps={ps} storageKey={`${storageKey}.library`} phoneWidth={phone ? width : undefined} />}
                    {phone && <Box css={styles.phoneTabHint} data-query-tab-hint="">{key === "datasets" ? m.tapDataset() : m.tapQuery()}</Box>}
                </Box>
            ),
    }));
    // The pane: its open tab and its collapse, the builder's to drive.
    const liveBand = !phone ? undefined
        : note !== undefined ? <QueryLiveBand text={note} saved={false} onDismiss={onDismissNote} words={words} />
        : savedAt !== undefined ? <QueryLiveBand text={m.savedNotice({ name: editor.header.name, time: words.formatters.time(savedAt) })} saved onDismiss={() => setSavedAt(undefined)} words={words} />
        : openedNotice !== undefined ? <QueryLiveBand text={openedNotice.text} saved={false} onDismiss={() => editor.dismiss(openedNotice.id)} words={words} />
        : undefined;
    const queryPane: BuilderFrameDock = {
        phoneTabs: [
            { key: "query", label: m.tab({ tab: "query" }), icon: "diagram-project", detail: editor.query.steps.length === 0 ? undefined : words.formatters.number(editor.query.steps.length) },
            { key: "datasets", label: m.tab({ tab: "datasets" }), icon: "database", detail: words.formatters.number(root.entries.length) },
            { key: "library", label: m.tab({ tab: "library" }), icon: "layer-group", detail: words.formatters.number((whole ? record.size : 0) + recent.length) },
        ],
        label: m.pane(),
        icon: "diagram-project",
        badge: words.formatters.number(editor.query.steps.length),
        // One width whichever view the Query tab shows: the pane never jumps as Visual · jq switches.
        size: "min(480px, 52%)",
        tabs,
        tab,
        onTabChange,
        collapsed: pane.collapsed,
        onCollapsedChange,
    };
    const popover = editor.popover;
    const shownRun = lastRun.current;
    // The steps' own words for what the checker refused, as a phone's Not run says it (5d).
    const firstProblem = useMemo(() => {
        const found: string[] = [];
        const walk = (lines: Card["lines"]) => { for (const line of lines) {
            for (const problem of line.problems) if (problem.severity === "error") found.push(problem.text);
            walk(line.lines ?? []);
        } };
        for (const card of editor.cards) walk(card.lines);
        return found[0] === undefined ? undefined : { n: found.length, text: found[0] };
    }, [editor.cards]);
    const phoneStrips = useMemo(() => (phone ? <ResultStrips state={run} stale={stale} note={note} onDismissNote={onDismissNote} onRunAgain={onRun} words={words} phone
        onShowProblem={onShowQuery} shownRun={shownRun} shownAt={lastRunAt.current} problem={firstProblem} /> : undefined), [phone, run, stale, note, onDismissNote, onRun, words, onShowQuery, shownRun, firstProblem]);
    // A picker's view on a phone (QP34): what it is for; Add a step's Quick add's five first, each row its name alone.
    const phoneContext = useMemo(() => {
        if (popover === undefined) return undefined;
        const ref = popover.slot.ref;
        if (ref.kind === "add-step") {
            return ref.at === undefined || ref.at >= editor.cards.length ? m.atEnd() : m.beforeStep({ n: words.formatters.bare(ref.at + 1) });
        }
        const card = editor.cards.find((c) => c.stepId === ref.stepId);
        if (card === undefined) return undefined;
        const step = words.formatters.bare(card.index + 1);
        if (ref.condId === undefined) return m.stepContext({ n: step });
        const conds: string[] = [];
        const walk = (lines: Card["lines"]) => { for (const line of lines) {
            for (const part of line.parts) if (part.t === "slot" && part.slot.condId !== undefined && !conds.includes(part.slot.condId)) conds.push(part.slot.condId);
            walk(line.lines ?? []);
        } };
        walk(card.lines);
        return m.conditionContext({ n: step, c: words.formatters.bare(conds.indexOf(ref.condId) + 1) });
    }, [popover, editor.cards, m, words]);
    // The open slot's picker as a phone shows it (QP34): a field's filter names the fields; Add a step lists Quick add's five
    // first, each step its name alone, with no "…" after it — one that doesn't fit its reason — over the note on the steps
    // that don't fit, and opens on the same step in that order.
    const shownPopover = useMemo((): SlotPopover | undefined => {
        if (!phone || popover === undefined) return popover;
        const kind = popover.slot.ref.kind;
        if (kind === "field") return { ...popover, placeholder: m.filterSlot({ what: "fields" }) };
        if (kind !== "add-step") return popover;
        const quick = new Set(editor.quick.map((option) => option.icon));
        const isQuick = (item: SlotItem) => item.icon !== undefined && quick.has(item.icon);
        const at = [...popover.items.keys()];
        const order = [...at.filter((i) => isQuick(popover.items[i]!)), ...at.filter((i) => !isQuick(popover.items[i]!))];
        const items = order.map((i): SlotItem => {
            const item = popover.items[i]!;
            const { detail: _detail, ...named } = item;
            return { ...(item.disabled === true ? item : named), label: item.label.replace(/…$/, ""), group: isQuick(item) ? m.quickAddGroup() : m.moreStepsGroup() };
        });
        return { ...popover, items, initialActive: order.indexOf(popover.initialActive), current: order.indexOf(popover.current), hint: m.stepFitNote() };
    }, [phone, popover, editor.quick, m]);
    return (
        <Box ref={setElement} css={styles.root} data-query-builder="" data-query-open={sourceId} data-query-naming={naming ? "" : undefined}
            data-query-focus={focus === undefined ? undefined : focus.entry} onKeyDownCapture={onRunKey} onKeyDown={onKeyDown}>
            <BuilderFrame
                ref={widthRef}
                storageKey={`${storageKey}.frame`}
                toolbar={toolbar}
                banners={<>
                    {/* The session's: a query saved elsewhere under these edits, which its Discard takes; a Save refused. */}
                    <SessionBanners session={session} words={editingWords} onAction={onAction} />
                    {!phone && <ResultStrips state={run} stale={stale} note={note} onDismissNote={onDismissNote} onRunAgain={onRun} words={words} />}
                </>}
                start={queryPane}
                phoneViews
                footer={phone ? <>{run.status === "running" && <LoadingLine value={{ kind: "loading", text: m.readingShort(), short: m.readingShort() }} shown form="short" />}{liveBand}</> : <QueryStatusLine check={editor.check} gives={editor.gives} save={save} name={editor.header.name} />}
            >
                <QueryResults state={run} stale={stale} view={(phone ? phoneView : view) ?? resultViews[0]!} words={words} storageKey={storageKey} controls={controls} phone={phone}
                    strips={phoneStrips} />
            </BuilderFrame>
            {shownPopover !== undefined && element !== null && (
                <SlotAutocomplete key={shownPopover.generation} popover={shownPopover} bounds={element}
                    view={phone ? element.querySelector<HTMLElement>('[data-frame-slot="overlay"]') : undefined} backLabel={m.backToStep()}
                    context={phone ? phoneContext : undefined} search={!phone || shownPopover.slot.ref.kind !== "add-step"} />
            )}
        </Box>
    );
}

implementUIComponent(QueryBuilderComponent, EastChakraQueryBuilder);
