/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A saved query's actions (east-workspace#1898) — what an author does to a
 * query from one menu, More: the same on its card in the query library, in
 * the frame that shows its result, and in the builder there.
 *
 * - **Duplicate…** names a copy in the builder's own save popover
 *   ({@link QuerySavePopover}), hung from More: its name offered as `<name>
 *   copy`, its description and its tags. One commit, which inserts the copy
 *   and reads nothing; a name another query holds is refused there, as Save…
 *   refuses it. Once made, its host opens the copy in the builder.
 * - **Delete…** stands last, after a rule, and asks first, in a popover hung
 *   from More — never a dialog: what cannot be undone, the query named, and
 *   what goes with it. Confirmed, it is one commit that removes the query as
 *   it was read, so a delete that meets a newer save is refused in the popover
 *   and deletes nothing. Its runs leave this viewer's Recent with it, and the
 *   changes that waited unsaved in the builder are discarded.
 *
 * Every write is a patch built from the saved query its surface read: none
 * reads the saved queries record.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Menu as ChakraMenu } from "@chakra-ui/react";
import { SortedMap, StringType, compareFor, equalFor, none, variant, type option } from "@elaraai/east";
import { changeCount } from "@elaraai/east-ui-components/internal";
import { ConfirmPopover, ConfirmSentence, type LibraryActions, type LibraryNotice } from "../shared/library-frame.js";
import { writeRefusal } from "../shared/write-words.js";
import { queryAbout } from "./about.js";
import { useRecentQueries } from "./hooks.js";
import type { QueryWords } from "./model/words.js";
import type { QueryRoot } from "./one-shot.js";
import type { QueryOpen } from "./open-query.js";
import { queryEast } from "./query-east.js";
import { QuerySavePopover } from "./save-popover.js";
import type { QueriesWrite, SavedQueries, SavedQuery } from "./session.js";
import { useQuerySession } from "./use-query-session.js";

const nameCompare = compareFor(StringType);
const textEqual = equalFor(StringType);

/** The menu's values: none of them a value of the builder's own menu. */
const DUPLICATE = "query-duplicate";
const DELETE = "query-delete";

/** No name is taken before the commit: the surface holds no other query's name, and the commit refuses one another holds. */
const NONE_TAKEN: ReadonlySet<string> = new Set();
/** The saved queries a copy is inserted among, as its patch reads them: none — it reads nothing, and a name held is the commit's to refuse. */
const NO_QUERIES: SavedQueries = new SortedMap<string, SavedQuery>([], nameCompare);
/** A session read only to count its drafts opens no other query. */
const opensNothing = (): void => {};

/** The changes that wait unsaved in the builder of a saved query: how many, and what discards them. */
export interface QueryDrafts {
    /** How many changes wait, as a person counts them. */
    readonly count: number;
    /** Discards them. */
    readonly discard: () => void;
}

/**
 * The changes that wait unsaved in the builder of a saved query, read where
 * the builder is not drawn — its result's frame, a card's delete: the query's
 * own editing session, as the builder keeps it under its storage key.
 *
 * @param saved - The saved query, as its surface read it
 * @param queries - The saved queries record's write; the session's Save is never run here
 * @param root - The root
 * @param editKey - The builder's storage key in the library's frame
 * @param words - The words
 * @returns The count, and what discards them
 */
export function useQueryDrafts(saved: SavedQuery, queries: QueriesWrite, root: QueryRoot, editKey: string, words: QueryWords): QueryDrafts {
    const open = useMemo((): QueryOpen => variant("saved", saved.name), [saved.name]);
    const record = useMemo((): SavedQueries => new SortedMap<string, SavedQuery>([[saved.name, saved]], nameCompare), [saved]);
    const { session, version } = useQuerySession({ handle: queries, record, root, open, writeOpen: opensNothing, storageKey: querySessionKey(editKey), words });
    return useMemo(() => ({ count: changeCount(session), discard: () => session.discard() }),
        // The session's version moves with its drafts, not its identity.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [session, version]);
}

/**
 * Where a builder keeps its queries' sessions, under its storage key: what
 * reads a query's drafts while the builder is not drawn.
 *
 * @param storageKey - The builder's storage key
 * @returns The sessions' view
 */
export function querySessionKey(storageKey: string): string {
    return `${storageKey}.query`;
}

/** What {@link useQueryActions} is given. */
export interface QueryActionsOptions {
    /** The saved query the actions are of, as its surface read it; `undefined` while there is none — a query never saved — and it has no actions. */
    readonly saved: SavedQuery | undefined;
    /** The saved queries record's write. */
    readonly queries: QueriesWrite;
    /** The root: what the copy's generated description, and a session read for its drafts, are worked out over. */
    readonly root: QueryRoot;
    /** The words. */
    readonly words: QueryWords;
    /** The tags the copy's popover suggests as one is typed. Keep it stable. */
    readonly knownTags: readonly string[];
    /** The builder's drafts of the query, where whoever holds the actions holds its session; `undefined`, the delete's question reads them itself once it opens. */
    readonly drafts: QueryDrafts | undefined;
    /** The builder's storage key in the library's frame: where its drafts are read from. */
    readonly editKey: string;
    /** This viewer's recent runs' key: the query's runs leave them with it. */
    readonly recentKey: string;
    /** Told a copy was made, with its name: its host opens it in the builder. */
    readonly onDuplicated: (name: string) => void;
    /** Told the query was deleted, with what to say of it: its host shows the library, and the notice. */
    readonly onDeleted: (notice: LibraryNotice) => void;
}

/** The drafts a delete's question found, held while it is open: what goes with the query once it is deleted. */
type Found = MutableRefObject<QueryDrafts | undefined>;

/** What a delete's question says goes with the query, its drafts those its host holds. */
function DeleteWords({ drafts, found, words }: { drafts: QueryDrafts; found: Found; words: QueryWords }) {
    const { messages: m, formatters: f } = words;
    useEffect(() => {
        found.current = drafts;
        return () => { found.current = undefined; };
    }, [found, drafts]);
    return (
        <>
            <ConfirmSentence>{m.deleteGoes()}</ConfirmSentence>
            {drafts.count > 0 && <ConfirmSentence>{m.deleteUnsaved({ n: drafts.count, count: f.number(drafts.count) })}</ConfirmSentence>}
        </>
    );
}

/** The same, its drafts read from the query's own session once the question has opened. */
function ReadDeleteWords({ saved, queries, root, editKey, found, words }: Pick<QueryActionsOptions, "queries" | "root" | "editKey" | "words"> & { saved: SavedQuery; found: Found }) {
    return <DeleteWords drafts={useQueryDrafts(saved, queries, root, editKey, words)} found={found} words={words} />;
}

/**
 * A saved query's actions, for the menu that shows them — see the module
 * docs.
 *
 * @param options - The query, the record's write, the root, and who is told ({@link QueryActionsOptions})
 * @returns The menu's items, its picks, its popovers hung from the menu's chip, and whether one is open; `undefined` for a query never saved
 */
export function useQueryActions({ saved, queries, root, words, knownTags, drafts, editKey, recentKey, onDuplicated, onDeleted }: QueryActionsOptions): LibraryActions | undefined {
    const m = words.messages;
    const east = queryEast();
    const [asking, setAsking] = useState<"duplicate" | "delete" | undefined>(undefined);
    // What is asked is asked of this query: the builder that holds it may come to another, and the question closes.
    const of = saved?.name ?? "";
    const [askedOf, setAskedOf] = useState(of);
    if (!textEqual(of, askedOf)) {
        setAskedOf(of);
        setAsking(undefined);
    }
    const { forget } = useRecentQueries(recentKey);

    const items = useMemo(() => (
        <>
            <ChakraMenu.Item value={DUPLICATE}>{m.duplicateItem()}</ChakraMenu.Item>
            <ChakraMenu.Separator />
            <ChakraMenu.Item value={DELETE} data-destructive="">{m.deleteItem()}</ChakraMenu.Item>
        </>
    ), [m]);
    const onSelect = useCallback((value: string) => {
        if (textEqual(value, DUPLICATE)) setAsking("duplicate");
        else if (textEqual(value, DELETE)) setAsking("delete");
    }, []);

    // The sentence generated from the copied query's steps: what its copy's description shows while it has none of its own.
    const generated = useMemo(() => (saved === undefined ? "" : queryAbout({ ...saved, description: none }, root, words).description ?? ""), [saved, root, words]);
    // A copy: the query under another name, its description and its tags as the popover holds them, saved now. One commit,
    // which reads nothing and inserts it; a name another query holds is a conflict.
    const onCopy = useCallback(async (name: string, description: option<string>, tags: SavedQuery["tags"]): Promise<string | undefined> => {
        if (saved === undefined) return undefined;
        const copy: SavedQuery = { ...saved, name, description, tags: east.tags(tags), saved_at: new Date() };
        const outcome = await queries.commit.patch("", east.save(NO_QUERIES, none, copy));
        if (outcome.type === "conflict") return m.queryNameHeld({ name });
        const refused = writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, name));
        if (refused.type === "some") return refused.value;
        onDuplicated(name);
        return undefined;
    }, [saved, east, queries, m, onDuplicated]);

    // The delete: the query removed as it was read — a newer save refuses it, and nothing is deleted — then its runs from
    // this viewer's Recent, and the changes that waited unsaved in the builder.
    const found: Found = useRef<QueryDrafts | undefined>(undefined);
    const onDelete = useCallback(async (): Promise<string | undefined> => {
        if (saved === undefined) return undefined;
        const name = saved.name;
        // Held before the delete commits: the question closes, and lets them go, as soon as its query is seen to be gone.
        const drafted = found.current;
        const outcome = await queries.commit.patch("", east.delete(name, saved));
        if (outcome.type === "conflict") return m.deleteConflict({ name });
        const refused = writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, name), m.deleteUnknown());
        if (refused.type === "some") return refused.value;
        drafted?.discard();
        forget(name);
        onDeleted({ status: "success", text: m.deleted({ name }) });
        return undefined;
    }, [saved, queries, east, m, forget, onDeleted]);

    const hang = useCallback((chip: ReactNode): ReactNode => {
        if (saved === undefined) return chip;
        return (
            <QuerySavePopover open={asking === "duplicate"} onOpenChange={(next) => setAsking(next ? "duplicate" : undefined)}
                head={m.duplicate()} confirm={m.duplicate()} of={saved.name} name={m.copyNameFor({ name: saved.name })} taken={NONE_TAKEN}
                description={saved.description} generated={generated} tags={saved.tags} knownTags={knownTags} onSave={onCopy} anchor={
                    <ConfirmPopover open={asking === "delete"} onOpenChange={(next) => setAsking(next ? "delete" : undefined)} anchor={chip}
                        head={m.cannotUndo()} title={m.deleteAsk({ name: saved.name })} cancel={m.cancel()} confirm={m.deleteVerb()} noAnswer={m.writeNoAnswer()} onConfirm={onDelete}>
                        {drafts === undefined
                            ? <ReadDeleteWords saved={saved} queries={queries} root={root} editKey={editKey} found={found} words={words} />
                            : <DeleteWords drafts={drafts} found={found} words={words} />}
                    </ConfirmPopover>
                } />
        );
    }, [saved, asking, m, generated, knownTags, onCopy, onDelete, drafts, queries, root, editKey, words]);

    const actions = useMemo((): LibraryActions => ({ items, onSelect, hang, open: asking !== undefined }), [items, onSelect, hang, asking]);
    return saved === undefined ? undefined : actions;
}
