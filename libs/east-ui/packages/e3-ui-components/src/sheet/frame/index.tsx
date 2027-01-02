/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraSheet` — the renderer of the `Sheet` extension declared in
 * `@elaraai/e3-ui` (#1216, `Sheet Builder Spec.md` §7, §8, SB18–SB24): the
 * one Sheet, laid out in `BuilderFrame` wherever it is used. There is no
 * other Sheet: no layout without the frame, and no toolbar but its one.
 *
 * The payload's `sheet` is the grid's root whole, and `SheetProvider` builds
 * its one shared state from it — the store, the editing session, the lens
 * and the selection. The frame places the sheet's parts in its regions:
 *
 * - **the toolbar** — the sheet's items (`useSheetToolbarItems`) on the
 *   frame's one folding row, in §7.1's order: the view tabs, the key search,
 *   the rail over the sheet's `Slice.bindRecords` (#1345), the scope badge,
 *   and the history item, which leaves its error to the banners. ⌘F in the
 *   grid reaches the key search in it — its box, or, folded to its icon, the
 *   box in its popover (#1221). The app's own items (`toolbarItems`,
 *   east-workspace#1844) stand among them — a start item leading the row,
 *   which has no title, an end item before the Elara eye and the history —
 *   drawn and folded by the builders' shared part
 *   (`../../shared/toolbar-items.tsx`). A sheet with none of them — read
 *   only, with no slice, no key search and no item of the app's — has no
 *   toolbar;
 * - **the banners** — the session's (`SessionBanners`): an Apply's conflict,
 *   naming its rows and who changed the record last; a refusal, with its
 *   reason; an unknown outcome and a failed confirmation read, each with
 *   Retry; the out-of-date notice, with Discard — then each source the
 *   library follows whose narrowing could not be read, with Retry — and last,
 *   an `entry` the record does not hold;
 * - **the library**, the start pane, when the sheet is given one — its tabs
 *   the ones `library` lists, and no pane when it lists none (#1186, SB59);
 *   the Rows tab follows each templates list's source of the rail, and an
 *   author's tab the source it names, each counting what it shows (#1345) —
 *   and **the inspector**, the end pane, when the sheet is given one —
 *   Details for what is selected, its every field through the pane's form or
 *   the author's own Details, and the batch's Issues (#1188) — whose form, at
 *   touch size, is a phone's cell editor in the grid's bottom container
 *   (`Mobile Sheet Spec.md` SH10): `BuilderFrame`'s
 *   panes, whose open tab and collapsed state persist under the sheet's
 *   `name`. The library's Columns tab hides columns from the grid, per viewer,
 *   under the sheet's `name` too (SB36); a sheet whose library lists no
 *   Columns tab hides none;
 * - **main** — the grid, filling the room the panes leave and scrolling its
 *   own rows, the strip docked under it;
 * - **the footer** — the sheet's, and over a record its last save, from the
 *   record's commits, which the inspector also says with who made it; over
 *   the slice's `rows` source, the rows a Save took out of the narrowing; and
 *   over a paged source the shared loading line, saying what is read (#1398).
 *
 * A paged source's cold load is the frame's skeleton, its rows at the sheet's
 * pitch and its footer live; after it, a read in flight — a window, a
 * narrowing's rows — covers nothing, and main, the grid, is busy (#1398, CL5).
 *
 * ⌘Z undoes and ⇧⌘Z or ⌘Y redoes from anywhere in the frame — a pane, the
 * toolbar — as the history item does (#1185, SB26): the grid answers its own,
 * and a field being typed into keeps its own undo.
 *
 * The sheet takes drops (#1187, SB38–SB40, SB44, SB45, SB61) on its own
 * surface (`sheetKeys(name).surface`): the Rows tab's templates, and the
 * cards of every author's tab that declares a `drop` — each card's cells the
 * patch it sets — while its rows' grips move rows, lines and groups.
 *
 * The sheet fills its parent and draws no border.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useMemo, useRef, type KeyboardEvent, type RefObject } from "react";
import { Box, Button } from "@chakra-ui/react";
import { StringType, equalFor, equivalentFor, none, some, type ValueTypeOf } from "@elaraai/east";
import { SheetComponent, SheetPayloadType, sheetKeys } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, NARROW_FRAME, SessionBanners, getSomeorUndefined, historyShortcut, implementUIComponent, takeKey, typedInto, useContainerWidth, useDataStable,
    usePersistedState, useTrackedEvaluation, type EditIssue,
} from "@elaraai/east-ui-components";
import { LoadingReveal, keptRead } from "@elaraai/east-ui-components/internal";
import { FollowSources, type FollowedSources } from "../../shared/schedule/follow-sources.js";
import { sourcePart, type KeyVisibilityWords } from "../../shared/schedule/visibility.js";
import { sameDay } from "../../shared/schedule/window.js";
import { useAppToolbar } from "../../shared/toolbar-items.js";
import type { SheetDropCard, SheetDropHost, SheetDropTemplate } from "../drop.js";
import { SheetFooter } from "../Footer.js";
import { useSheetKeys } from "../key-order.js";
import {
    SheetGrid, SheetProvider, SheetRoot, useSheetFooter, useSheetHistory, useSheetLegend, useSheetLoading, useSheetOptimise, useSheetToolbarItems, useSheetToolbarRef, type SheetHost,
} from "../index.js";
import { todayUtc } from "../parse/date.js";
import { authorOf } from "../../shared/records/author.js";
import { SheetVocabularyProvider } from "../messages.js";
import { issueText, useSheetWords, type SheetWords } from "../words.js";
import { sheetCellEditor, useSheetInspector, type SheetLastCommit } from "./inspector.js";
import { tabLibrary, templateCardKey, templatesLibrary, useSheetLibrary } from "./library.js";
import { followedNouns, followedSources } from "./sources.js";

/** The renderer's payload, decoded. */
export type SheetValue = ValueTypeOf<typeof SheetPayloadType>;

/** The names the sheet keeps its viewer's state under. */
type SheetKeys = ReturnType<typeof sheetKeys>;

/** The payload's equivalence: its data, and its functions by their IR and what they capture. */
const payloadEquivalent = equivalentFor(SheetPayloadType);
/** Whether two sets of the app's words are one. */
const vocabularyEqual = equalFor(SheetPayloadType.fields.vocabulary);
const stringEqual = equalFor(StringType);
/** Whether two payloads start with one colouring. */
const sameChoice = equalFor(SheetPayloadType.fields.initialColor);

/** No column hidden: what a viewer who has hidden none keeps. */
const NONE_HIDDEN: readonly string[] = [];

/** No column hidden, as the grid reads it. */
const NO_COLUMN_HIDDEN: ReadonlySet<string> = new Set();

/**
 * What the sheet takes dropped (#1187): on its surface, the Rows tab's
 * templates — each seeded as `newRow`'s or `newGroup`'s seed with its fields
 * over them — and the cards of every author's tab that declares a `drop`,
 * each card's cells the patch it sets.
 *
 * @param value - The payload
 * @param keys - The sheet's keys
 * @returns The sheet's drop host
 */
function dropHostOf(value: SheetValue, keys: SheetKeys): SheetDropHost {
    const listsRows = value.library.some((tab) => tab.type === "rows");
    // By each card's key: two lists' templates may share a key in their records (#1345).
    const templates = new Map(value.templates.map((t): [string, SheetDropTemplate] => [templateCardKey(t), {
        name: t.name,
        kind: t.seed.type,
        seeds: t.seed.type === "row" ? { newRow: some(t.seed.value) } : { newGroup: some(t.seed.value) },
    }]));
    const tabs = new Map(value.library.flatMap((tab) => (tab.type === "tab" && tab.value.drop.type === "some"
        ? [[tabLibrary(keys, tab.value), {
            lands: tab.value.drop.value.type,
            cards: new Map(tab.value.cards.map((card): [string, SheetDropCard] => [card.key, { label: card.label, sets: card.sets }])),
        }] as const]
        : [])));
    return { surface: keys.surface, templates: listsRows ? { library: templatesLibrary(keys), byKey: templates } : undefined, tabs };
}

/**
 * The columns a viewer hides, as storage holds them: a list of keys, or
 * anything else a store held by mistake, which hides none.
 *
 * @param stored - What storage holds
 * @returns The keys hidden
 */
function hiddenOf(stored: unknown): ReadonlySet<string> {
    return new Set(Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : []);
}

/** Props of {@link EastChakraSheet}. */
export interface EastChakraSheetProps {
    /** The payload, decoded. */
    value: SheetValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * The record's last commit (SB22, SB51): its newest commit's time, as the
 * day's time when it was today and in full otherwise, and who made it — what
 * a Sheet's footer and inspector say, and a Record's (#1531).
 *
 * @param history - The payload's `history`: over a record, its commits, newest first; `none` over `data`
 * @param words - The sheet's words
 * @returns The last commit, or `undefined` over `data`, while the commits are unread, or when there are none
 */
export function useLastCommit(history: SheetValue["history"], words: SheetWords): SheetLastCommit | undefined {
    const commits = getSomeorUndefined(history);
    // Read where the sheet renders, and again when the record moves.
    const read = useCallback(() => (commits === undefined ? none : commits()), [commits]);
    const { result } = useTrackedEvaluation(read);
    const last = result.ok && result.value.type === "some" ? result.value.value[0] : undefined;
    // Its time when it was made today: its day by East's ordering (#1650), never by the words the formatter prints of it.
    const when = last === undefined ? undefined : sameDay(last.at, todayUtc()) ? words.time(last.at) : words.dateTime(last.at);
    // The person who made it; the platform's own commits — the deploy's (`system:deploy`) — and a write that named no
    // one name no one.
    const by = last === undefined ? undefined : authorOf(last.actor) ?? "";
    // Held by its words: a render that reads the same commit hands the inspector the same one.
    return useMemo(() => (when === undefined || by === undefined ? undefined : { when, by }), [when, by]);
}

/**
 * Renders the Sheet — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The sheet, in its frame
 */
export function EastChakraSheet({ value, storageKey }: EastChakraSheetProps) {
    // The app's words (#1516), over whatever table a host gives it: everything below reads them.
    const vocabulary = useDataStable(value.vocabulary, vocabularyEqual);
    return <SheetVocabularyProvider vocabulary={vocabulary}><SheetPayloadFrame value={value} storageKey={storageKey} /></SheetVocabularyProvider>;
}

/** The sheet, inside the app's words. */
const SheetPayloadFrame = memo(function SheetPayloadFrame({ value, storageKey }: EastChakraSheetProps) {
    const name = getSomeorUndefined(value.name);
    const keys = useMemo(() => sheetKeys(name), [name]);
    // The columns this viewer hides (SB36), kept under the sheet's name: the
    // grid leaves them out, and the library's Columns tab shows and hides them.
    // A sheet without that tab hides none — nothing on it could show them
    // again, and another sheet under the same name may have hidden them.
    const { state: stored, setState: store } = usePersistedState<readonly string[]>(keys.columns, NONE_HIDDEN, keptRead.texts);
    const listsColumns = value.library.some((tab) => tab.type === "columns");
    const hidden = useMemo(() => (listsColumns ? hiddenOf(stored) : NO_COLUMN_HIDDEN), [listsColumns, stored]);
    const onToggleColumn = useCallback((key: string) => {
        store((was) => {
            const off = [...hiddenOf(was)];
            return off.some((k) => stringEqual(k, key)) ? off.filter((k) => !stringEqual(k, key)) : [...off, key];
        });
    }, [store]);
    // What the sheet takes dropped: its templates and its author's cards, on its own surface (#1187).
    const drop = useMemo(() => dropHostOf(value, keys), [value, keys]);
    // What the rail counts each source the library follows in (#1345).
    const words = useSheetWords();
    const nouns = useMemo(() => followedNouns(value, words), [value, words]);
    // The app's optimiser (#1409): its binding, which the Elara eye calls by name.
    const optimise = value.optimise.type === "some" ? value.optimise.value : undefined;
    // A phone's cell editor (`Mobile Sheet Spec.md` SH10, R9): the inspector's form at touch size, in the bottom container.
    const cellEditor = useMemo(() => sheetCellEditor(value, words, hidden), [value, words, hidden]);
    // The grid is a phone's as the frame is, 560 wide or less — never as main is, which a pane's rail beside it leaves
    // narrower than the frame. Until the frame is laid out, the grid's own width decides.
    const frameRef = useRef<HTMLDivElement | null>(null);
    const frameWidth = useContainerWidth(frameRef);
    const phone = frameWidth > 0 ? frameWidth <= NARROW_FRAME : undefined;
    // The inspector's forms: the bounds a row's numbers are held to (#1585).
    const forms = getSomeorUndefined(value.inspector)?.forms;
    // What the frame hands the parts: the columns the viewer hid, the drops the sheet takes, the sources' nouns, the
    // optimiser, a phone's cell editor, whether the grid is a phone's, the inspector's forms, whether its Autosave
    // begins on, whether its toolbar holds Search Records (#1889), the colouring it starts with, and whether its colours are the
    // app's alone (east-workspace#2172).
    const autosave = value.autosave;
    const searchRecords = value.searchRecords;
    const initialColor = useDataStable(value.initialColor, sameChoice);
    const colorReadOnly = value.colorReadOnly;
    const host = useMemo((): SheetHost => ({ hidden, drop, nouns, optimise, cellEditor, phone, forms, autosave, searchRecords, initialColor, colorReadOnly }),
        [hidden, drop, nouns, optimise, cellEditor, phone, forms, autosave, searchRecords, initialColor, colorReadOnly]);
    return (
        <SheetProvider value={value.sheet} storageKey={storageKey} host={host}>
            <SheetFrame value={value} keys={keys} hidden={hidden} onToggleColumn={onToggleColumn} nouns={nouns} frameRef={frameRef} />
        </SheetProvider>
    );
}, (prev, next) => payloadEquivalent(prev.value, next.value) && prev.storageKey === next.storageKey);

/** Props of {@link SheetFrame}. */
interface SheetFrameProps {
    /** The payload, decoded. */
    value: SheetValue;
    /** The names the sheet keeps its viewer's state under. */
    keys: SheetKeys;
    /** The columns this viewer hides. */
    hidden: ReadonlySet<string>;
    /** Hides a column, or shows it again. */
    onToggleColumn: (key: string) => void;
    /** What the rail counts each source the library follows in. */
    nouns: ReadonlyMap<string, string>;
    /** The frame's root: what the frame's width, and so whether the grid is a phone's, is measured on. */
    frameRef: RefObject<HTMLDivElement | null>;
}

/**
 * The frame, once each source its library follows is read (#1345): what the
 * Rows tab and an author's tab show of their sources, and the banners of the
 * ones that could not be read.
 */
function SheetFrame(props: SheetFrameProps) {
    const { m } = useSheetWords();
    const { value, nouns } = props;
    const chrome = getSomeorUndefined(value.sheet.slice);
    const sources = useMemo(() => followedSources(value), [value]);
    // What a source's failed narrowing says, in the sheet's words.
    const said = useCallback((name: string): KeyVisibilityWords => ({ changed: m.sourceChanged({ name }), failed: m.sourceFailed({ name }) }), [m]);
    return (
        <FollowSources chrome={chrome} narrowed={value.narrowed} sources={sources} nouns={nouns} said={said}>
            {(followed) => <SheetFrameBody {...props} followed={followed} />}
        </FollowSources>
    );
}

/** The frame, its regions holding the sheet's parts. */
function SheetFrameBody({ value, keys, hidden, onToggleColumn, frameRef, followed }: SheetFrameProps & { followed: FollowedSources }) {
    const words = useSheetWords();
    const { m } = words;
    const items = useSheetToolbarItems();
    const toolbarRef = useSheetToolbarRef();
    const footer = useSheetFooter();
    const legend = useSheetLegend();
    const loading = useSheetLoading();
    const { session, onAction } = useSheetHistory();
    const optimise = useSheetOptimise();
    const lastCommit = useLastCommit(value.history, words);
    const saved = lastCommit === undefined ? undefined : m.savedAt({ when: lastCommit.when });
    const library = useSheetLibrary({ value, keys, hidden, onToggleColumn, words, followed });
    const inspector = useSheetInspector({ value, keys, words, hidden, lastCommit });
    // A Save that takes rows out of the `rows` source's narrowing says so in the footer.
    const rowsPart = useMemo(() => sourcePart(getSomeorUndefined(value.sheet.slice), "rows"), [value.sheet.slice]);
    // An issue's place: its row's key, or on a grouped sheet its line in its group.
    const rowKeys = useSheetKeys(value.sheet.editing);
    const where = useCallback((issue: EditIssue) => {
        const entry = rowKeys.drawnOfText(issue.entry);
        return issue.entry === "" || issue.row.type === "none" ? entry
            : m.rowRef({ line: true, number: words.number(Number(issue.row.value) + 1), title: entry, noun: m.groupNoun() });
    }, [m, words, rowKeys]);
    const readIssue = useCallback((message: string) => issueText(message, words), [words]);
    // The history keys from anywhere in the frame (SB26): the grid's own it has answered already. Taken, they go no
    // further than the Sheet (#1398).
    const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (event.defaultPrevented || typedInto(event.target)) return;
        const action = historyShortcut(event);
        if (action === undefined) return;
        takeKey(event);
        onAction(action);
    }, [onAction]);
    const missing = getSomeorUndefined(value.missing);
    // The app's own items in their places (east-workspace#1844): a start item leads the row, which has no title, and an
    // end item stands before the eye and the history. The sheet's own items themselves while the app gives none.
    const withApp = useAppToolbar(items, value.toolbarItems, keys.frame);
    // A sheet with no control to show — read only, no slice, no key search, no item of the app's — draws no toolbar.
    const toolbar = withApp.some((item) => item !== undefined && item !== null && item !== false) ? withApp : undefined;
    const failed = [...followed.values()].filter((source) => source.error !== undefined);
    const banners = (
        <>
            {optimise.banner}
            <SessionBanners session={session} words={words} onAction={onAction} where={where} issueText={readIssue} />
            {failed.map((source) => (
                <Box key={source.name} data-sheet-banner="source">
                    <BannerView status="error" title={m.sourceUnavailable({ name: source.name })} description={source.error}
                        actions={<Button size="xs" variant="outline" onClick={source.retry}>{m.retry()}</Button>} />
                </Box>
            ))}
            {missing !== undefined && (
                <Box data-sheet-banner="missing">
                    <BannerView status="neutral" title={m.entryMissing({ key: missing })} />
                </Box>
            )}
        </>
    );
    // The sheet's one reveal clock (#1398, CL4): the footer's line and the runs' placeholders show once a read the view
    // waits for has passed the delay, and are held once shown — a flip renders them, never the frame.
    const waiting = footer.loading !== undefined && footer.loading.kind !== "failed";
    // The run's landing (#1409) is measured and drawn over the whole frame — the cells and the counts alike — on the
    // frame's own root: the sheet has no root of its own around its frame, and a wrapper there would be the box a host
    // sizes and measures the sheet through. The frame's width is measured on it too.
    const landingRef = optimise.landing.ref;
    const rootRef = useCallback((root: HTMLDivElement | null) => {
        landingRef.current = root;
        frameRef.current = root;
    }, [landingRef, frameRef]);
    return (
        <LoadingReveal waiting={waiting}>
            <BuilderFrame
                ref={rootRef}
                rootCss={optimise.landing.css}
                rootProps={optimise.landing.attributes}
                storageKey={keys.frame}
                toolbar={toolbar}
                toolbarRef={toolbarRef}
                banners={banners}
                start={library}
                end={inspector}
                // The colours' legend stands over the footer (east-workspace#2172).
                footer={<>{legend}<SheetFooter {...footer} saved={saved} recordSlice={rowsPart} /></>}
                // A paged source's cold load is the frame's skeleton at the rows' pitch, its footer live and saying what
                // is read; after it, a read the view waits for leaves everything live and the grid busy (#1398).
                loading={loading.cold}
                busy={loading.busy}
                loadingPitch={loading.pitch}
                liveFooter
                onKeyDown={onKeyDown}
            >
                <SheetRoot>
                    <SheetGrid />
                </SheetRoot>
            </BuilderFrame>
        </LoadingReveal>
    );
}

implementUIComponent(SheetComponent, EastChakraSheet);
