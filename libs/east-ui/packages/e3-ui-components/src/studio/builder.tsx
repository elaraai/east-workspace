/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraStudioBuilder` — the renderer of the `StudioBuilder` extension
 * declared in `@elaraai/e3-ui` (#1000): the builder, built in the browser from
 * its interface — the pages record bound with its patch, the listed
 * components and sources, the project, the page it shows and who to tell of
 * another, and the publish preview's words.
 *
 * - **The canvas** is the snap grid's editing canvas over the open page's
 *   placements: every gesture a draft of the page's editing session, Apply one
 *   patch through the record's patch write (`saveCells`). Its one toolbar
 *   holds the page's status, the canvas's own items, Save as template, Preview
 *   and Publish…; its selection bar names the selected placement. A row short
 *   of room (#1229), once the canvas's own items have folded, folds Save as
 *   template, Preview and Publish… into one ⋯ chip, whose menu holds the three
 *   — Save as template… and Publish… opening their popovers from the chip — then the status.
 * - **The palette** ({@link useStudioPalette}) is the pane before it: a
 *   visual dropped from it is placed empty, over the source the page's visuals
 *   read most (#1672, BLD-2), at the sizes the drop gives it — but a KPI or a
 *   text block dropped into a column takes its content's height, and a list or
 *   a deck dropped at the page's side is 320 px wide (#1962, L13). A page's
 *   rows and columns are groups among its placements, which the canvas makes
 *   as a drop asks; a group is selected from the inspector's Within row, never
 *   by a click on the canvas. **The inspector** is the pane after it, two tabs: Configure
 *   ({@link StudioConfigure}), what the selected placement holds, edited — the
 *   tab a visual or a text block opens on as it is selected, and the one the
 *   canvas's Edit and a visual's Edit visual open (EDT-1) — and Layout
 *   ({@link StudioInspector}). The inspector's edits are requests the canvas
 *   takes as one gesture each; a visual's menu's Duplicate is the canvas's
 *   copy. Both panes are pane descriptions the canvas's builder frame draws
 *   (#1125), `auto`: pinned beside the canvas on a desktop, over it on a
 *   narrow screen.
 * - **The page's starting filters** ({@link useStartingFilters}, #1673) —
 *   what every reader of the page starts with — stand on a rail of their own
 *   over the canvas's grid, captioned, in the band the canvas draws there; the
 *   canvas narrows by them. They are the page's draft's, edited in a session of
 *   their own under the canvas's one history, kept per page: each edit of them
 *   and of the placements is one step of it, which Undo and Redo walk in the
 *   order they were made, and Save sends each its own patch (`saveFilters`,
 *   `saveCells`).
 * - **Preview in-place** ({@link StudioPreview}) takes the canvas's place
 *   while it shows, inside the same light `BuilderFrame` the editor and
 *   library use (no dark bar, no bottom rail), with `Desktop · Tablet · Mobile`,
 *   `Exit preview`, and `Publish…`. **Publish…** ({@link StudioPublishPopover})
 *   opens an anchored `SliceEditPopover` (`sliceEdit` slot recipe, `size="lg"`,
 *   full-frame `FramePhoneView` on a phone) directly from the editor's or
 *   preview's `Publish…` button — or from `⋯` when folded — showing the page's
 *   standing, version transition, change list, `Save as draft` when unsaved,
 *   and `Publish vN`. The canvas
 *   stays mounted while previewing, so its drafts stay its own, and it applies
 *   them when Publish asks before committing. The preview is the page as its
 *   readers see it — the rail of their filters over its grid, its clicks
 *   running — the reader's filters this browser holds of it, as the published
 *   page narrows by them, else its starting filters as drafted; an edit of the
 *   starting filters forgets the reader's, so the preview starts on them. The
 *   canvas is the page as designed, which no reader's filter narrows, and the
 *   builder's toolbar holds no filter rail (ruled 19 November 2026).
 *
 * What each part shows is e3-ui's East, compiled once ({@link studioEast}).
 * The page open in the builder is its host's when it gives one — the builder
 * shows it, and tells the host when its palette's Pages tab asks for another
 * — else the builder's own, kept under its storage key ({@link useOpen},
 * #1668); the selection, the drafts the canvas draws and the preview's state
 * are the builder's own. The builder fills its host and draws no border
 * around itself.
 *
 * The builder is a view over one entry of the pages record
 * ({@link StudioBuilderView}, east-workspace#1892): the page it shows, the
 * project's pages its clicks may open, and what it writes through
 * ({@link StudioBuilderSource}). `<Studio.Builder>` gives it the record read
 * whole, as before; a page library that shows the builder in its own frame
 * (#1893) gives it the one entry it read by key, and writes that never read
 * the record. There ({@link StudioBuilderInPlace}) its toolbar leads with Back
 * to library, the page's status and View · Edit — Edit counting its unsaved
 * changes — its More always stands at the row's end, holding the page's
 * actions with Save as template, Preview and Publish over them once the row
 * folds those in, and its palette lists no pages: the library is one Back
 * away.
 *
 * In a phone's frame (`Studio Mobile Spec.md`) the canvas is its phone form, which
 * the snap grid draws by itself; the builder gives it the page's head, Add a
 * component and what a card or the inspector's Move starts placing. A tap on a
 * card or a page closes the pane's view; opening a pane ends placing. Its first
 * row is {@link StudioPhoneBar}. Preview opens the in-place phone preview, and
 * Publish… opens the full-frame publish view via `BuilderFrame`'s phone overlay slot.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Button as ChakraButton, Menu as ChakraMenu } from "@chakra-ui/react";
import { faDiagramNext, faEllipsis, faLink } from "@fortawesome/free-solid-svg-icons";
import {
    ArrayType, StringType, decodeBeast2For, encodeBeast2For, equalFor, isValueOf, none, printFor, some, toEastTypeValue, variant, type PatchPath, type ValueTypeOf,
} from "@elaraai/east";
import { Editing, EditingDraftFieldType, SnapGrid } from "@elaraai/east-ui/internal";
import {
    PalettePageType, Studio, StudioBuilderComponent, StudioCellType, StudioContentType, StudioEntryType, StudioKeyType, builderKeys, studioEditors, studioFiltersKey, studioSelectionsKey,
} from "@elaraai/e3-ui/internal";
import {
    BannerView,
    ChipMenu,
    EmptyStateView,
    NARROW_FRAME,
    SNAP_GRID_HOST_RANK,
    SnapGridEditor,
    StateRuntime,
    Toolbar,
    implementUIComponent,
    useContainerWidth,
    useFormatters,
    useKeptHistory,
    usePersistedState,
    useTrackedEvaluation,
    type BuilderFrameDock,
    type EditIssue,
    type SnapGridEditorCell,
    type SnapGridEditorEditing,
    type SnapGridEditorHandle,
    type SnapGridEditorValue,
    type SnapGridEntryRef,
    type SnapGridJoined,
    type SnapGridPlacing,
    type ToolbarItem,
} from "@elaraai/east-ui-components";
import { keptRead, useSlotStyles, type KeptReader } from "@elaraai/east-ui-components/internal";

import { VisualAnswersProvider } from "../query/visual/answers.js";
import { startingOf, type PageFilter, type StartingFilter } from "../query/visual/filters.js";
import { useUnsavedChanges, type LibraryActions } from "../shared/library-frame.js";
import { openCodec, useOpen } from "../shared/open.js";
import { writeRefusal } from "../shared/write-words.js";
import { StudioConfigure } from "./configure.js";
import { useConfigureFolds } from "./configure-sections.js";
import { sourcesRead, useStudioFilterItems } from "./filter-rail.js";
import { StudioInspector } from "./inspector.js";
import { useStudioMessages } from "./messages.js";
import { StudioLayout, StudioPlacement, useListedByKey } from "./page.js";
import { entryOf } from "./page-entry.js";
import { StudioAlertsProvider } from "./alert-context.js";
import { clickFields } from "../query/visual/links.js";
import { useLinking } from "./linking.js";
import { PageClicksProvider } from "./page-clicks.js";
import { PageFiltersProvider, forgetPageFilters } from "./page-filters.js";
import { pageStanding, pageStatusItem } from "./page-status.js";
import { useStartingFilters, type StartingFilterLabels, type StartingFiltersBatch } from "./starting-filters.js";
import { componentLeastHeights, leastSize, visualName } from "./visual/values.js";
import { useStudioPalette, visualCards, type PlacedCard } from "./palette.js";
import { StudioPhoneBar } from "./phone.js";
import { StudioPreview, StudioPublishPopover } from "./publish.js";
import { StudioSaveTemplate } from "./save-template.js";
import { studioEast, type StudioEast } from "./studio-east.js";

/** The renderer's payload, decoded. */
type StudioBuilderValue = ValueTypeOf<typeof StudioBuilderComponent.schema>;
/** A page's key. */
type StudioKey = ValueTypeOf<typeof StudioKeyType>;
/** One placement. */
type Cell = ValueTypeOf<typeof StudioCellType>;
/** What a placement holds. */
type Content = ValueTypeOf<typeof StudioContentType>;
/** A visual. */
type Visual = Extract<Content, { type: "visual" }>["value"];
/** One entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;
/** The canvas's selection, and a change asked of it. */
type UiState = ValueTypeOf<typeof SnapGrid.Types.UiState>;
/** An Apply asked of the canvas, and its answer. */
type ApplyState = ValueTypeOf<typeof SnapGrid.Types.ApplyState>;
/** A change the inspector asks of the canvas. */
type Request = ValueTypeOf<typeof SnapGrid.Types.Request>;
/** Where a dropped card lands: its key, its group, that group's direction, whether at the page's side, and the drop's sizes. */
type Place = ValueTypeOf<typeof SnapGrid.Types.Place>;
/** Where a group the canvas makes stands: its key, its group, its direction and its sizes. */
type GroupPlace = ValueTypeOf<typeof SnapGrid.Types.GroupPlace>;

const CellsType = ArrayType(StudioCellType);
const encodeCells = encodeBeast2For(CellsType);
const decodeCells = decodeBeast2For(CellsType);
const encodeCell = encodeBeast2For(StudioCellType);
const encodeContent = encodeBeast2For(StudioContentType);

/** A visual's content written whole: one gesture the canvas takes on its placement. */
function visualRequest(key: string, visual: Visual): Request {
    return { key, change: variant("field", { name: "content", value: encodeContent(variant("visual", visual)) }) };
}
const decodeBatch = decodeBeast2For(Editing.Types.ChangeSet(StudioCellType));
/** The canvas's entries — a page's placements — and their drafts, as its editing session types them. */
const CELL_TYPE = toEastTypeValue(StudioCellType);
const CELL_DRAFT_TYPE = toEastTypeValue(EditingDraftFieldType(StudioCellType));
const keyEqual = equalFor(StudioKeyType);
const stringEqual = equalFor(StringType);
const sizeEqual = equalFor(SnapGrid.Types.Size);
const printKey = printFor(StudioKeyType);
/** How the builder's own open page is kept, and one page told from another. */
const OPEN_PAGE = openCodec(StudioKeyType);
const NOTHING_SELECTED: UiState = { selected: none, request: none };

/**
 * The fold order of the builder's own toolbar items (#1229), after every step
 * of the canvas's own ({@link SNAP_GRID_HOST_RANK}) and before the history
 * item's: Save as template, Preview and Publish fold into the ⋯ chip in one
 * step, then the page's status goes.
 */
const RANK_MORE = SNAP_GRID_HOST_RANK;
const RANK_STATUS = SNAP_GRID_HOST_RANK + 10;
/** The fold of Save as template, Preview and Publish into the ⋯ chip: one bundle, applied together. */
const MORE_BUNDLE = "studio.more";
/** A list's or a deck's width, dropped at the page's side (#1962, L13): px. */
const SIDE_WIDTH = 320n;

/** A project's page, as the palette lists it — e3-ui's `palettePages`. */
type PalettePage = ValueTypeOf<typeof PalettePageType>;
/** A batch of the canvas's edits to a page's placements: what its Apply sends. */
type CellsBatch = Parameters<StudioEast["save"]>[2];

/**
 * What a builder is over (east-workspace#1892): one entry of the pages
 * record, the project's pages, and what it writes the record through — given
 * by whoever reads the record, whole or by key.
 */
export interface StudioBuilderSource {
    /** The page it shows. */
    readonly open: StudioKey;
    /** The page's entry, as it was last read; `undefined` while the record holds none under its key. */
    readonly entry: Entry | undefined;
    /** The project's pages, in key order — what the palette's Pages tab lists, and what a visual's click may open. */
    readonly projectPages: readonly PalettePage[];
    /** Whether the palette lists the project's pages: in a library's frame they are one Back away, and it lists none. */
    readonly pagesTab: boolean;
    /** Opens another page: the palette's Pages tab, and a click in the preview. */
    readonly openAnother: (page: StudioKey) => void;
    /** Another page's entry, where it is held: what a click that opens it in the preview starts its reader with. */
    readonly entryOf: (page: StudioKey) => Entry | undefined;
    /** The canvas's Apply: a batch of the page's placements, one patch through the record's patch write. */
    readonly saveCells: (batch: CellsBatch) => ReturnType<StudioEast["save"]>;
    /** The starting filters' Apply: a batch of them, one patch on them alone. */
    readonly saveFilters: (batch: StartingFiltersBatch) => ReturnType<StudioEast["saveFilters"]>;
    /**
     * Publishes the page — one commit — and resolves to what refused it. It is handed the entry as the builder holds it
     * once its drafts are applied: what a writer that reads the entry by key publishes from, since its own read lands
     * after the Apply it follows.
     */
    readonly publish: (held: Entry) => Promise<ReturnType<StudioEast["publishRefusal"]>>;
    /** Save as template: the names it knows the project holds, and the save under a name — one commit, resolving to what refused it. */
    readonly template: {
        readonly taken: Set<string>;
        readonly save: (name: string) => Promise<ReturnType<StudioEast["nameWriteRefusal"]>>;
    };
    /** Why the record could not be read; `undefined` while it reads. */
    readonly error: string | undefined;
}

/**
 * A page's actions in a menu (east-workspace#1895) — Duplicate…, Delete… —
 * as whoever holds the page gives them to the menu that shows them: a card's
 * More, and a frame's toolbar's. The shape every library's entry gives its
 * menu ({@link LibraryActions}).
 */
export type StudioPageActions = LibraryActions;

/** A builder in a page library's frame (east-workspace#1893): the lead of its toolbar's row, and the page's actions. */
export interface StudioBuilderInPlace {
    /** Back to library, and the rule after it: the first of the toolbar's row. */
    readonly back: readonly ToolbarItem[];
    /** View · Edit, given the builder's unsaved changes, after the page's status; `undefined` where there is nothing to view — a template. */
    readonly viewEdit: ((unsaved: number) => ToolbarItem) | undefined;
    /** The page's actions: the toolbar's More then always stands at the row's end. */
    readonly actions: StudioPageActions;
    /** Present when the open page was deleted in another tab while this tab still holds unsaved edits (#1963). */
    readonly deleted?: {
        readonly onRecreate: (draft: { readonly title: string; readonly cells: readonly Cell[]; readonly filters: readonly StartingFilter[] }) => Promise<string | undefined>;
        readonly onDiscard: () => void;
    } | undefined;
}

/** What a builder is given beside the page it is over: its payload's parts, but the record. */
export type StudioBuilderParts = Pick<StudioBuilderValue, "components" | "sources" | "project" | "id" | "alerts">;

/**
 * Where a builder keeps a page's history — its placements' and its starting filters' drafts — under its storage key:
 * what counts the page's unsaved changes while the builder is not drawn (east-workspace#1893).
 *
 * @param storageKey - The builder's storage key
 * @param page - The page
 * @returns The key its history is kept under
 */
export function builderHistoryKey(storageKey: string, page: StudioKey): string {
    return `${storageKey}.history.${printKey(page)}`;
}

/** Props of {@link StudioBuilderView}. */
export interface StudioBuilderViewProps {
    /** What the surface lists, the project, the publish preview's words and the alerts record. */
    value: StudioBuilderParts;
    /** The page it is over, and what it writes through. */
    source: StudioBuilderSource;
    /** In a page library's frame: its toolbar's lead, and the page's actions. */
    inPlace?: StudioBuilderInPlace | undefined;
    /** The structural storage key. */
    storageKey: string;
}

/** Props of {@link EastChakraStudioBuilder}. */
export interface EastChakraStudioBuilderProps {
    /** The payload, decoded. */
    value: StudioBuilderValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * Renders `<Studio.Builder>`: the builder over the pages record read whole —
 * the page its host gives it, else its own — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The builder
 */
export const EastChakraStudioBuilder = memo(function EastChakraStudioBuilder({ value, storageKey }: EastChakraStudioBuilderProps) {
    const east = studioEast();
    const m = useStudioMessages();
    const { pages: handle, project } = value;

    // The record, read where the builder renders, and again when it moves.
    const read = useCallback(() => handle.read(), [handle]);
    const { result } = useTrackedEvaluation(read);
    const pages = result.ok ? result.value : undefined;

    // The page open in the builder: its host's, else its own — the project's first until one is opened.
    const first = useMemo((): StudioKey => {
        if (pages !== undefined) {
            for (const [key, entry] of pages) {
                if (stringEqual(key.project, project) && entry.kind.type === "page") return key;
            }
        }
        return { project, page: "" };
    }, [pages, project]);
    // The page it kept from before stands while the record holds it in this project.
    const stands = useCallback((kept: StudioKey) => pages !== undefined && stringEqual(kept.project, project) && pages.has(kept), [pages, project]);
    const [open, openAnother] = useOpen({
        codec: OPEN_PAGE, storageKey: `${storageKey}.page`, given: value.page, first, stands,
        onOpen: value.onOpen.type === "some" ? value.onOpen.value : undefined,
    });
    const entry: Entry | undefined = pages === undefined ? undefined : entryOf(pages, open);
    const projectPages = useMemo(() => (pages === undefined ? [] : east.palettePages(pages, project)), [east, pages, project]);
    // The names the open page's project holds: a template saved under one is refused before its write.
    const taken = useMemo(() => {
        const names = new Set<string>();
        if (pages !== undefined) {
            for (const [key] of pages) {
                if (stringEqual(key.project, open.project)) names.add(key.page);
            }
        }
        return names;
    }, [pages, open.project]);
    const error = result.ok ? undefined : result.error instanceof Error ? result.error.message : String(result.error);
    const source = useMemo((): StudioBuilderSource => ({
        open, entry, projectPages, pagesTab: true, openAnother,
        entryOf: (page) => (pages === undefined ? undefined : entryOf(pages, page)),
        // Each Apply: the batch, one patch on the page through the record's patch write.
        saveCells: (batch) => east.save(handle, open, batch),
        saveFilters: (batch) => east.saveFilters(handle, open, batch),
        // The publish, from the record as it stands when it commits — what an Apply just before it left.
        publish: async () => {
            const now = handle.read();
            const outcome = await handle.commit.patch("", east.publish(now, open));
            return writeRefusal(outcome, m, east.publishRefusal, m.publishUnknown());
        },
        template: {
            taken,
            // The open page, as last saved, as a template under a name — one commit.
            save: async (name) => {
                const now = handle.read();
                const outcome = await handle.commit.patch("", east.saveTemplate(now, open, { project: open.project, page: name }, name));
                return writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, name));
            },
        },
        error,
    }), [open, entry, projectPages, openAnother, pages, east, handle, taken, error, m]);
    return <StudioBuilderView value={value} source={source} storageKey={storageKey} />;
});

/** Persisted desktop pane collapsed state across reloads (#1963). */
interface KeptPanes {
    readonly start: boolean;
    readonly end: boolean;
}
const DEFAULT_PANES: KeptPanes = { start: false, end: false };
const readKeptPanes: KeptReader<KeptPanes> = keptRead.record<KeptPanes>({
    start: keptRead.boolean,
    end: keptRead.boolean,
});

/**
 * Renders the builder over one entry of the pages record — see the module
 * docs.
 *
 * @param props - What the surface lists, the page it is over and what it writes through, its frame's lead where a library shows it, and its storage key
 * @returns The builder
 */
export function StudioBuilderView({ value, source, inPlace, storageKey }: StudioBuilderViewProps) {
    const styles = useSlotStyles("studioBuilder");
    const filterStyles = useSlotStyles("studioFilters");
    const m = useStudioMessages();
    const words = useFormatters();
    const east = studioEast();
    const { components, sources, project } = value;
    const { open, entry, openAnother } = source;
    const id = value.id.type === "some" ? value.id.value : undefined;
    // Each listed source's name, by its key: what a visual's source is called.
    const sourceNames = useMemo(() => east.sourceNames(sources), [east, sources]);
    // Each listed component's name, by its key: what a placement of it is called in words.
    const componentNames = useMemo(() => east.componentNames(components), [east, components]);
    // Each listed component's declared least height: what the canvas and the phone's preview lay a placement of it out at.
    const leastHeights = useMemo(() => componentLeastHeights(components), [components]);
    const keys = useMemo(() => builderKeys(id), [id]);
    const openName = printKey(open);

    // The selection, the Apply a publish asks of the canvas, the placements
    // the canvas draws, and whether Preview or the Publish… popover shows.
    const [ui, setUi] = useState<UiState>(NOTHING_SELECTED);
    const [applying, setApplying] = useState<ApplyState>(variant("idle", null));
    const [drafted, setDrafted] = useState<{ page: string; cells: readonly Cell[] } | undefined>(undefined);
    const [previewing, setPreviewing] = useState(false);
    const [publishing, setPublishing] = useState(false);
    // A phone's frame: the builder's own width, what is being placed, and its panes' views.
    const widthRef = useRef<HTMLDivElement | null>(null);
    const width = useContainerWidth(widthRef);
    const phone = width > 0 && width <= NARROW_FRAME;
    const [placing, setPlacing] = useState<SnapGridPlacing | undefined>(undefined);
    const { state: keptPanes, setState: setKeptPanes } = usePersistedState<KeptPanes>(`${storageKey}.panes`, DEFAULT_PANES, readKeptPanes);
    const [phoneCollapsed, setPhoneCollapsed] = useState<KeptPanes>({ start: true, end: true });
    const collapsed = phone ? phoneCollapsed : keptPanes;
    const setCollapsed = useCallback((update: (was: KeptPanes) => KeptPanes) => {
        if (phone) setPhoneCollapsed(update);
        else setKeptPanes(update);
    }, [phone, setKeptPanes]);
    // The inspector's open tab: Configure, what the placement holds, or Layout (#1672).
    const [inspectorTab, setInspectorTab] = useState<"configure" | "layout">("configure");
    // Save as template's popover, opened from the ⋯ chip's menu (#1229).
    const [naming, setNaming] = useState(false);
    // A page opened from anywhere — the palette, the host — opens with nothing selected, nothing being placed, and in a
    // phone's frame its palette's view closed. A page asked for moves nothing until it opens: a host that holds the page
    // may open it later, or not at all.
    const shown = useRef(openName);
    useEffect(() => {
        if (shown.current === openName) return;
        shown.current = openName;
        setUi(NOTHING_SELECTED);
        setPlacing(undefined);
        setPublishing(false);
        if (phone) setCollapsed((was) => (was.start ? was : { ...was, start: true }));
    }, [openName, phone, setCollapsed]);

    // The open page's placements as saved, and as the canvas draws them (its
    // drafts in place).
    const saved = useMemo((): readonly Cell[] => (entry === undefined ? [] : entry.draft.cells), [entry]);
    const cells = drafted !== undefined && drafted.page === openName ? drafted.cells : saved;
    // The open page's title: its layout's, which every write of an entry keeps the entry's own title at (`studioEntry`).
    // So what the preview names the page by is what its publish lists it under.
    const title = entry === undefined ? "" : entry.draft.title;

    // ── The page's starting filters (#1673) ─────────────────────────────
    // What every reader of the page starts with, as its draft saved them, and as the builder draws them: one history over
    // them and the canvas's placements, kept per page — each edit of either one step of it, and Save each one's own patch.
    const savedFilters = useMemo((): readonly StartingFilter[] => (entry === undefined ? [] : entry.draft.filters), [entry]);
    const history = useKeptHistory<SnapGridEntryRef>(builderHistoryKey(storageKey, open));
    const startingLabels = useMemo((): StartingFilterLabels => ({
        add: m.addStartingFilter(), change: m.changeStartingFilter(), remove: m.removeStartingFilter(), clear: m.clearStartingFilters(),
    }), [m]);
    // Their Apply: the batch, one patch on the open page's filters alone through the record's patch write.
    const saveFilters = source.saveFilters;
    const applyFilters = useCallback((batch: StartingFiltersBatch) => saveFilters(batch), [saveFilters]);
    // An edit of what every reader starts with starts this browser's reading of the page afresh: the reader's filters it
    // holds of the page — what the Preview, as the published page, narrows by — are forgotten, so the Preview shows them.
    const readersAfresh = useCallback(() => forgetPageFilters(open), [open]);
    const starting = useStartingFilters({
        page: openName, saved: savedFilters, apply: applyFilters, history, storageKey, labels: startingLabels, onEdit: readersAfresh,
    });
    const joined = useMemo((): SnapGridJoined => ({
        history, sessions: [{ key: starting.key, session: starting.session, name: m.startingFilters() }],
    }), [history, starting.key, starting.session, m]);
    // The changes that wait unsaved — the placements' and the starting filters' — which Edit counts in a library's frame.
    const unsaved = useUnsavedChanges(history);
    // Their rail over the canvas's grid, captioned, over the sources the page's visuals read; none for a page whose visuals
    // read no source the surface can filter.
    const placed = useMemo(() => east.placements([...cells]), [east, cells]);
    const readSources = useMemo(() => sourcesRead(placed), [placed]);
    const startingItems = useStudioFilterItems(starting.filters, sources, readSources, m.startingFilters());
    const startingRail = startingItems.length === 0 ? undefined : (
        <Box css={filterStyles.starting} data-studio-starting-filters="">
            <Box as="span" css={filterStyles.caption} title={m.startingFiltersHint()} data-studio-starting-caption="">{m.startingFilters()}</Box>
            <Box css={filterStyles.bar}><Toolbar items={startingItems} /></Box>
        </Box>
    );
    // Open the in-place preview: snapshot the page's reader filters/selections so anything changed in Preview is restored on exit (#1963).
    const previewSnapshot = useRef<{ readonly key: StudioKey; readonly filters: Uint8Array | undefined; readonly selections: Uint8Array | undefined } | undefined>(undefined);
    const restorePreview = useCallback(() => {
        const snap = previewSnapshot.current;
        if (snap === undefined) return;
        previewSnapshot.current = undefined;
        const store = StateRuntime.getStore();
        store.write(studioFiltersKey(snap.key), snap.filters);
        store.write(studioSelectionsKey(snap.key), snap.selections);
    }, []);
    useEffect(() => restorePreview, [restorePreview]);
    const showPreview = useCallback(() => {
        if (previewSnapshot.current === undefined) {
            const store = StateRuntime.getStore();
            previewSnapshot.current = {
                key: open,
                filters: store.read(studioFiltersKey(open)),
                selections: store.read(studioSelectionsKey(open)),
            };
        }
        setPublishing(false);
        setPreviewing(true);
    }, [open]);
    const exitPreview = useCallback(() => {
        restorePreview();
        setPreviewing(false);
    }, [restorePreview]);
    // What a reader of a page starts with in the preview: the open page's starting filters as drafted, another's as saved.
    const entryAt = source.entryOf;
    const previewStartsWith = useCallback((page: StudioKey): readonly PageFilter[] => {
        if (keyEqual(page, open)) return startingOf(starting.drafted);
        const found = entryAt(page);
        return found === undefined ? [] : startingOf(found.draft.filters);
    }, [open, starting.drafted, entryAt]);
    // The placements the canvas draws, as a dropped visual reads them for its source.
    const cellsRef = useRef(cells);
    useLayoutEffect(() => {
        cellsRef.current = cells;
    }, [cells]);
    // The palette's visuals: each kind's, while a source is listed for them to read, and the text block (BLD-1).
    const listedComponents = useMemo(() => components.filter((c) => !c.deprecated), [components]);
    const visuals = useMemo(() => visualCards(studioEditors, sources.length, listedComponents, m.textCard()), [sources.length, listedComponents, m]);

    // ── The canvas ────────────────────────────────────────────────────────
    const tiles = useMemo(() => east.canvasTiles(components), [east, components]);
    // The tile of what a placement holds: e3-ui's East — none for a component the surface does not list.
    const tileOf = useCallback((content: Content) => {
        const tile = east.contentTile(content, tiles, sourceNames);
        return tile.type === "some" ? tile.value : undefined;
    }, [east, tiles, sourceNames]);
    // The open page's placements, each named as its tile is: what the Configure tab's Follows block picks a leader from (#1673).
    const configurePlacements = useMemo(() => east.placements([...cells]).map((cell) => {
        // A visual's name is its tile's eyebrow's: its own title, else one made from its wells (TIL-1).
        const visual = cell.content.type === "visual" ? cell.content.value : undefined;
        const source = visual === undefined ? undefined : sources.find((listed) => stringEqual(listed.key, visual.source));
        const made = visual === undefined || source === undefined ? undefined : visualName(visual.view, source, m);
        return {
            cell,
            name: cell.title.type === "some" ? cell.title.value : made ?? tileOf(cell.content)?.name ?? east.contentWords(cell.content, sourceNames, componentNames),
        };
    }), [cells, sources, tileOf, east, sourceNames, componentNames, m]);
    // Linking on the canvas (LNK-6, LNK-7): a link's edits are requests on its placements — multi-request links share a
    // single join key so one Undo reverses both the leader click switch and the follower link/visual (#1963).
    const asked = useRef<Request[]>([]);
    const linkSeq = useRef(0);
    const [requestJoin, setRequestJoin] = useState<string | undefined>(undefined);
    /** Asks the canvas for changes, a gesture each, in order: the first now, each next as the one before is taken. */
    const ask = useCallback((requests: readonly Request[]) => {
        const [first, ...rest] = requests;
        if (first === undefined) return;
        asked.current = rest;
        setRequestJoin(rest.length > 0 ? `link-${++linkSeq.current}` : undefined);
        setUi({ selected: some(first.key), request: some(first) });
    }, []);
    const onLinked = useCallback((edits: readonly { readonly key: string; readonly visual: Visual }[]) => {
        ask(edits.map(({ key, visual }) => visualRequest(key, visual)));
    }, [ask]);
    const linking = useLinking({ placements: configurePlacements, sources, onLinked });
    // Add a linked visual (LNK-8): a new column chart below its leader, on the leader's source, already
    // following it on the first field its clicks tell — the leader's click switched to select first, where it was not.
    const addLinked = useCallback((leaderKey: string) => {
        const cell = cells.find((held) => held.key === leaderKey);
        const leader = cell !== undefined && cell.content.type === "visual" ? cell.content.value : undefined;
        const from = leader === undefined ? undefined : clickFields(leader.view)[0];
        const chart = visuals.find((card) => card.kind !== undefined && stringEqual(card.kind.type, "column"));
        if (leader === undefined || from === undefined || chart === undefined || chart.kind === undefined) return;
        const content = Studio.visual.of(leader.source, east.emptyView(chart.kind), { follow: { leader: leaderKey, from, to: from, empty: variant("all", null) } });
        // Its key and its group are the canvas's to set: a fresh key from this one, below its leader.
        const entry = encodeCell({ key: "linked", parent: none, width: variant("share", 100), height: variant("share", 100), title: none, content });
        ask([
            ...(leader.click.type === "select" ? [] : [visualRequest(leaderKey, { ...leader, click: variant("select", null) })]),
            { key: leaderKey, change: variant("add", entry) },
        ]);
    }, [cells, visuals, east, ask]);
    // Each tile's placement — kept as the canvas's cells are drawn, so a
    // dropped card's tile finds what it holds, and its title, at once.
    const placedOf = useRef(new Map<string, Cell>());
    const cellsView = useCallback((drawn: readonly Cell[]): SnapGridEditorCell[] => {
        // How many placements sit directly in each group: what a group's tile says of it.
        const inGroup = new Map<string, number>();
        for (const cell of drawn) {
            if (cell.parent.type === "some") inGroup.set(cell.parent.value, (inGroup.get(cell.parent.value) ?? 0) + 1);
        }
        return drawn.map((cell): SnapGridEditorCell => {
            placedOf.current.set(cell.key, cell);
            const sizes = { key: cell.key, parent: cell.parent, width: cell.width, height: cell.height };
            // A group (#1962): its tile frameless, named Row or Column — or its title — and how many it lays out, which way.
            if (cell.content.type === "group") {
                const across = cell.content.value.type === "across";
                const n = inGroup.get(cell.key) ?? 0;
                return {
                    ...sizes, direction: some(cell.content.value), minWidth: none, minHeight: none, frame: false,
                    label: cell.title.type === "some" ? cell.title : some(across ? m.groupRow() : m.groupColumn()),
                    icon: none, meta: some(m.groupMeta({ n, count: words.number(n), across })),
                };
            }
            const tile = tileOf(cell.content);
            // No smaller than every part of what it holds needs: a component's by whether it is given a height, and what it declares.
            const least = leastSize(cell.content, cell.height, leastHeights);
            return {
                ...sizes,
                direction: none,
                minWidth: least === undefined ? none : some(least.w),
                minHeight: least === undefined ? none : some(least.h),
                // A frameless component and a text block render bare; a component
                // the surface does not list is its placeholder, in a tile.
                frame: tile === undefined ? true : tile.frame,
                label: cell.title.type === "some" ? cell.title : tile === undefined ? none : some(tile.name),
                icon: tile === undefined ? none : some(tile.icon),
                // What its code reads, never its key; a component the surface does not list is known by its key alone.
                meta: tile !== undefined ? (tile.meta.length === 0 ? none : some(tile.meta)) : cell.content.type === "component" ? some(cell.content.value) : none,
            };
        });
    }, [tileOf, m, words, leastHeights]);
    const snapshot = useMemo(() => encodeCells([...saved]), [saved]);
    const saveCells = source.saveCells;
    const editing = useMemo((): SnapGridEditorEditing => ({
        sourceId: `studio.page:${openName}`,
        entryType: CELL_TYPE,
        idField: some("key"),
        draftType: CELL_DRAFT_TYPE,
        children: none,
        keyType: none,
        snapshot: some(snapshot),
        readEntry: (entryId: string) => {
            const cell = saved.find((c) => c.key === entryId);
            return cell === undefined ? none : some(encodeCell(cell));
        },
        onPatch: none,
        // Apply: the batch, one patch on the page through the record's patch write.
        onApply: some(variant("async", (bytes: Uint8Array) => saveCells(decodeBatch(bytes)))),
        // A page's Save is the builder's own, over one entry of the pages record: it has no draft form.
        toDraft: none,
        fields: { key: "key", parent: "parent", width: "width", height: "height" },
        derive: (bytes: Uint8Array) => cellsView(decodeCells(bytes)),
        // A card dropped from the palette: a component's placement; a visual's, empty, over the source the page's visuals
        // read most (BLD-2); a text block. Each at the sizes the drop gives it (L13) — but a KPI or a text block dropped into
        // a column takes its content's height, and a list or a deck dropped at the page's side is 320 px wide.
        create: some((card: { library: string; key: string }, at: Place) => {
            const placement = (content: Content) => {
                const kind = content.type === "visual" ? content.value.view.type : content.type;
                const column = at.direction.type === "down";
                const side = at.edge && at.direction.type === "across";
                return encodeCell({
                    key: at.key, parent: at.parent,
                    width: side && (kind === "list" || kind === "deck") ? variant("fixed", SIDE_WIDTH) : at.width,
                    height: column && (kind === "kpi" || kind === "text") ? variant("content", null) : at.height,
                    title: none, content,
                });
            };
            const component = components.find((c) => c.key === card.key);
            if (component !== undefined) return placement(variant("component", component.key));
            const visual = visuals.find((v) => v.key === card.key);
            if (visual === undefined) throw new Error(`No component "${card.key}" is listed`);
            if (visual.kind === undefined) return placement(Studio.visual.text(m.newText()));
            const source = east.mostUsedSource([...cellsRef.current], sources);
            if (source.type === "none") throw new Error("No source is listed for a visual to read");
            return placement(Studio.visual.of(source.value, east.emptyView(visual.kind)));
        }),
        // A row or a column a drop makes (#1962): a group among the page's placements, laying out the way the drop asks.
        group: some((at: GroupPlace) => encodeCell({
            key: at.key, parent: at.parent, width: at.width, height: at.height, title: none, content: variant("group", at.direction),
        })),
        ready: none,
        // The rows the canvas draws, for the palette's counts, the inspector and the preview.
        onDrafted: some((bytes: Uint8Array) => {
            setDrafted({ page: openName, cells: decodeCells(bytes) });
            return null;
        }),
    }), [openName, snapshot, saved, east, saveCells, cellsView, components, visuals, sources, m]);
    const uiBind = useMemo(() => ({
        read: () => ui,
        write: (next: UiState) => {
            // While a leader is picked, a tile's click is the pick's, never the canvas's selection — and neither Esc,
            // which leaves the mode, nor a click on the canvas itself lets the visual being linked go.
            if (linking.active && next.request.type === "none") {
                if (next.selected.type === "some") linking.pick(next.selected.value);
                return null;
            }
            // A gesture taken: the next a link asked for, if one waits.
            const waiting = next.request.type === "none" ? asked.current.shift() : undefined;
            if (waiting === undefined && next.request.type === "none" && asked.current.length === 0) setRequestJoin(undefined);
            setUi(waiting === undefined ? next : { selected: some(waiting.key), request: some(waiting) });
            return null;
        },
        has: () => true,
    }), [ui, linking]);
    const applyBind = useMemo(() => ({
        read: () => applying,
        write: (next: ApplyState) => { setApplying(next); return null; },
        has: () => true,
    }), [applying]);
    const canvas = useMemo((): SnapGridEditorValue => ({
        cells: cellsView(saved),
        variant: none,
        width: some("1440px"),
        height: some("fill"),
        maxHeight: none,
        zoom: none,
        guides: true,
        editing: some(editing),
        ui: some(uiBind),
        view: none,
        apply: some(applyBind),
        id: none,
        sources: [keys.components],
        canDrop: none,
        widths: [
            { label: m.device({ device: "desktop" }), icon: some("desktop"), width: "1440px" },
            { label: m.device({ device: "tablet" }), icon: some("tablet-screen-button"), width: "1024px" },
            // A phone's: the canvas lays the page out as a phone shows it, stacked.
            { label: m.device({ device: "mobile" }), icon: some("mobile-screen"), width: "390px" },
        ],
        toolbar: { start: [], end: [] },
        panes: { start: none, end: none },
        surface: some(variant("shell", null)),
    }), [saved, cellsView, editing, uiBind, applyBind, keys.components, m]);

    // A placement opened for editing — the canvas's Edit, a visual's Edit visual: selected, its Configure tab shown (EDT-1).
    const [pickMissingTick, setPickMissingTick] = useState(0);
    const editPlacement = useCallback((key: string) => {
        setUi({ selected: some(key), request: none });
        setInspectorTab("configure");
        setCollapsed((was) => (was.end ? { ...was, end: false } : was));
    }, [setCollapsed]);
    // "Pick another field" on a missing-field tile: selects the tile, opens Configure, and opens the missing pill's field chooser (#1963).
    const pickMissingField = useCallback((key: string) => {
        editPlacement(key);
        setPickMissingTick((n) => n + 1);
    }, [editPlacement]);
    // A visual's Link: it is selected, and the canvas picks the visual it should follow (LNK-6).
    const startLinking = linking.start;
    const linkPlacement = useCallback((key: string) => {
        setUi({ selected: some(key), request: none });
        startLinking(key);
    }, [startLinking]);
    // What the builder does to a selected visual stands on its tile's frame beside Edit, Duplicate and Remove — never in the
    // menu its tile has on a page too (#1673): Link on the canvas, and Add a linked visual where its clicks tell a field,
    // the one thing a follower can follow.
    const tileActions = useCallback((key: string) => {
        const placed = placedOf.current.get(key);
        if (placed === undefined || placed.content.type !== "visual") return [];
        const followable = clickFields(placed.content.value.view).length > 0;
        return [
            { key: "link", label: m.linkOnCanvas(), icon: faLink, onClick: () => linkPlacement(key) },
            ...(followable ? [{ key: "add-linked", label: m.addLinked(), icon: faDiagramNext, onClick: () => addLinked(key) }] : []),
        ];
    }, [m, linkPlacement, addLinked]);

    // Each tile's content: what its placement holds — its component's own UI, its text, its visual — or its placeholder.
    const listedByKey = useListedByKey(components);
    const renderContent = useCallback((cell: SnapGridEditorCell) => {
        const placed = placedOf.current.get(cell.key);
        if (placed === undefined) return null;
        // A visual's tile is named by its placement's own title, else by its wells — as the page draws it — and a field its
        // source lacks is picked again in its Configure tab.
        return (
            <StudioPlacement content={placed.content} listed={listedByKey} sources={sourceNames} storageKey={`${storageKey}.canvas.${cell.key}`}
                title={placed.title.type === "some" ? placed.title.value : undefined} placement={cell.key} pick={linking.stateOf(cell.key)}
                onEdit={() => pickMissingField(cell.key)} />
        );
    }, [listedByKey, sourceNames, storageKey, pickMissingField, linking]);

    // ── The publish summary & payload (shared by Publish… popover and Preview) ──
    const summary = useMemo(() => {
        if (entry === undefined) return undefined;
        // A template is not published: it is given no published version, whatever its entry holds.
        const raw = east.publishSummary(components, sourceNames, entry.kind.type === "template" ? none : entry.live,
            { title, cells: [...cells], filters: [...starting.drafted] }, { title, cells: [...saved], filters: [...savedFilters] },
            entry.kind.type === "template");
        // Prefer each visual's displayed auto-title (e.g. "Revenue by month") over generic "Column chart · Orders" (#1963).
        const liveCells = entry.kind.type === "page" && entry.live.type === "some" ? entry.live.value.page.cells : [];
        const displayNames = new Map<string, string>();
        for (const cell of [...liveCells, ...cells]) {
            if (cell.title.type === "some") {
                displayNames.set(cell.key, cell.title.value);
            } else if (cell.content.type === "visual") {
                const src = sources.find((listed) => stringEqual(listed.key, cell.content.type === "visual" ? cell.content.value.source : ""));
                const made = src === undefined ? undefined : visualName(cell.content.value.view, src, m);
                if (made !== undefined) displayNames.set(cell.key, made);
            }
        }
        return {
            ...raw,
            changes: raw.changes.map((row) => {
                if (row.change.type === "filters") return row;
                const display = displayNames.get(row.change.value.cell);
                return display === undefined ? row : { ...row, name: display };
            }),
        };
    }, [east, components, sourceNames, sources, m, entry, title, cells, saved, starting.drafted, savedFilters]);
    const publish = source.publish;
    const preview = useMemo(() => (summary === undefined ? undefined : {
        project: open.project,
        title,
        summary,
        apply: applying,
        // The canvas applies its drafts, and answers under the id.
        onApply: (ask: string) => { setApplying(variant("asked", ask)); return null; },
        // The publish — one commit — of the page as the builder holds it once an Apply just before it has landed: its
        // entry, its draft the placements and the starting filters the canvas draws.
        onPublish: () => (entry === undefined ? Promise.resolve(east.publishRefusal(variant("invalid", { message: m.noPageOpen() })))
            : publish({ ...entry, draft: { title, cells: [...cells], filters: [...starting.drafted] } })),
        onExit: some(() => { exitPreview(); return null; }),
    }), [summary, open, title, applying, publish, entry, cells, starting.drafted, east, m, exitPreview]);

    // ── The toolbar: the page's status, Save as template, Preview and Publish… ──
    const status = useMemo(() => (entry === undefined ? undefined : pageStanding(entry, east, sourceNames, componentNames, m)),
        [entry, east, sourceNames, componentNames, m]);
    const template = source.template;
    const saveTemplate = useMemo(() => ({
        title,
        enabled: entry !== undefined && entry.kind.type === "page",
        taken: template.taken,
        // The open page, as last saved, as a template under a name — one commit.
        onSave: template.save,
    }), [title, entry, template]);
    // Folded, the three are one ⋯ chip: its menu holds them, and Save as
    // template… and Publish… hang their popovers from the chip ONLY while
    // folded (unfolded, each button owns its own popover). In a library's
    // frame the chip always stands, holding the page's actions: folded, the
    // three stand over them, after a rule.
    const actions = inPlace?.actions;
    const canvasPublishing = !previewing && publishing;
    const publishButton = <ChakraButton variant="outline" size="sm" data-studio-open-publish="">{m.publishItem()}</ChakraButton>;
    const more = (folded: boolean) => {
        const chip = (
            <ChipMenu label={m.more()} icon={faEllipsis} data="data-studio-more" onSelect={(picked) => {
                if (picked === "save-template") setNaming(true);
                else if (picked === "preview") showPreview();
                else if (picked === "publish") setPublishing(true);
                else actions?.onSelect(picked);
            }}>
                {folded && (
                    <>
                        <ChakraMenu.Item value="save-template" disabled={!saveTemplate.enabled}
                            {...(saveTemplate.enabled ? {} : { title: m.templateOpen() })}>{m.saveAsTemplateItem()}</ChakraMenu.Item>
                        <ChakraMenu.Item value="preview">{m.preview()}</ChakraMenu.Item>
                        <ChakraMenu.Item value="publish">{m.publishItem()}</ChakraMenu.Item>
                    </>
                )}
                {folded && actions !== undefined && <ChakraMenu.Separator />}
                {actions?.items}
            </ChipMenu>
        );
        const hung = actions === undefined ? chip : actions.hang(chip);
        if (!folded) return hung;
        const withTemplate = <StudioSaveTemplate value={saveTemplate} unsaved={unsaved > 0} open={naming} onOpenChange={setNaming} anchor={hung} />;
        return preview === undefined ? withTemplate : <StudioPublishPopover value={preview} open={canvasPublishing} onOpenChange={setPublishing} anchor={withTemplate} />;
    };
    // No filter rail in the toolbar: a reader's filters are the Preview's, over the page, and the page's starting filters
    // stand on their own rail over the canvas's grid (ruled 19 November 2026).
    // In a library's frame the row leads with Back to library, then the page's status and View · Edit.
    const back = inPlace?.back;
    const viewEdit = inPlace?.viewEdit?.(unsaved);
    const lead = useMemo(
        (): ReadonlyArray<ToolbarItem | false | undefined> => [...(back ?? []), status !== undefined && pageStatusItem(status, RANK_STATUS), viewEdit],
        [back, status, viewEdit],
    );
    const toolbar = phone ? {
        start: [...(back ?? []), viewEdit],
        end: [{
            key: "studio.phone", forms: [null], phone: {
                grow: true,
                form: <StudioPhoneBar status={status} saveTemplate={saveTemplate} unsaved={unsaved > 0} project={open.project}
                    onPreview={showPreview} publish={preview} publishing={canvasPublishing} onPublishingChange={setPublishing} />,
            },
        } satisfies ToolbarItem],
    } : {
        start: lead,
        end: [
            {
                key: "save-template", side: "end", rank: RANK_MORE, bundle: MORE_BUNDLE,
                forms: [<StudioSaveTemplate value={saveTemplate} unsaved={unsaved > 0} />, null],
            } satisfies ToolbarItem,
            // As tall as every control in the row (`sm`, 28px, ruled 23 Oct 2026).
            {
                key: "preview", side: "end", rank: RANK_MORE, bundle: MORE_BUNDLE,
                forms: [<ChakraButton variant="outline" size="sm" data-studio-preview="" onClick={showPreview}>{m.preview()}</ChakraButton>, null],
            } satisfies ToolbarItem,
            {
                key: "publish", side: "end", rank: RANK_MORE, bundle: MORE_BUNDLE, held: canvasPublishing,
                forms: [
                    preview === undefined ? publishButton : <StudioPublishPopover value={preview} open={canvasPublishing} onOpenChange={setPublishing} trigger={publishButton} />,
                    null,
                ],
            } satisfies ToolbarItem,
            {
                key: "more", side: "end", rank: RANK_MORE, bundle: MORE_BUNDLE, held: naming || canvasPublishing || actions?.open === true,
                forms: [actions === undefined ? null : more(false), more(true)],
            } satisfies ToolbarItem,
        ],
    };

    // ── The palette, before the canvas ───────────────────────────────────
    const listed = listedComponents;
    const cards = useMemo(() => east.paletteCards(listed, [...cells], phone ? none : ui.selected), [east, listed, cells, ui.selected, phone]);
    const projectPages = source.projectPages;
    // A card's click selects its component's first placement on the page.
    const selectFirst = useCallback((component: string) => {
        const placement = cells.find((c) => c.content.type === "component" && c.content.value === component);
        if (placement !== undefined) setUi({ selected: some(placement.key), request: none });
    }, [cells]);
    // A page's click asks for it: the builder's own opens, a host's is the host's to change. What follows a page opening —
    // nothing selected, the phone's view closed — follows once it has, above; the page already open has nothing to wait
    // for, so a phone's tap on it closes the view at once.
    const openPage = useCallback((page: string) => {
        if (keyEqual(open, { project, page })) {
            if (phone) setCollapsed((was) => (was.start ? was : { ...was, start: true }));
            return;
        }
        openAnother({ project, page });
    }, [openAnother, open, project, phone, setCollapsed]);
    // A card's tap on a phone: the view closes and placing starts (ST22).
    const onPage = useMemo(() => new Set(cells.flatMap((c) => (c.content.type === "component" ? [c.content.value] : []))), [cells]);
    const palettePhone = useMemo(() => (!phone ? undefined : {
        onPage,
        onPlace: (card: PlacedCard) => {
            setUi(NOTHING_SELECTED);
            setPlacing({ kind: "add", card: { library: keys.components, key: card.key }, label: card.label });
            setCollapsed((was) => ({ ...was, start: true }));
        },
    }), [phone, onPage, keys.components, setCollapsed]);
    const paletteIds = useMemo(() => ({ components: keys.components, pages: keys.pages }), [keys.components, keys.pages]);
    const editorRef = useRef<SnapGridEditorHandle>(null);
    const placeCard = useCallback((card: PlacedCard) => {
        editorRef.current?.place({ library: keys.components, key: card.key, label: card.label });
    }, [keys.components]);
    const palette = useStudioPalette({
        visuals, components: listed, cards, pages: projectPages, pagesTab: source.pagesTab, open: stringEqual(open.project, project) ? open.page : "", ids: paletteIds,
        onSelect: selectFirst, onOpen: openPage, onPlace: placeCard, storageKey, phone: palettePhone,
    });

    // ── The inspector, after it ──────────────────────────────────────────
    const selection = useMemo(() => east.inspectorSelection(components, sourceNames, [...cells], ui.selected),
        [east, components, sourceNames, cells, ui.selected]);
    // An edit — of the layout, or of what it holds — is a request on the selection: the canvas takes it as one gesture.
    const onRequest = useCallback((request: Request) => {
        setUi({ selected: some(request.key), request: some(request) });
        return null;
    }, []);
    // A group the Layout tab's Within row names is selected from there (#1962): the canvas selects it, nothing asked of it.
    const onSelect = useCallback((key: string) => {
        setUi({ selected: some(key), request: none });
        return null;
    }, []);
    const inspector = useMemo(() => ({ selection, sources, editors: [...studioEditors], onRequest, onSelect }), [selection, sources, onRequest, onSelect]);
    const selected = selection.type === "some" ? selection.value : undefined;
    // A visual or a text block selected anew opens the Configure tab (EDT-1); a component, or a group, leaves the tab as it was.
    const shownSelection = useRef<string | undefined>(undefined);
    useEffect(() => {
        const key = selected?.key;
        if (key === shownSelection.current) return;
        shownSelection.current = key;
        if (selected !== undefined && selected.cell.content.type !== "component" && selected.cell.content.type !== "group") setInspectorTab("configure");
    }, [selected]);
    // What the selected placement holds as the page is saved — what the Configure tab tints its changes against — and the
    // project's pages, which a click may open.
    const savedContent = useMemo(() => saved.find((c) => c.key === selected?.key)?.content, [saved, selected?.key]);
    const configurePages = useMemo(() => projectPages.map((page) => ({ key: { project, page: page.page }, title: page.title })), [projectPages, project]);
    // A visual's wells, and the Fields list they take fields from: their own drags, apart from the canvas's.
    const wellsDnd = useMemo(() => ({ wells: `${keys.components}.wells`, fields: `${keys.components}.fields` }), [keys.components]);
    // For a phone's inspector (ST24): whether the selected placement's width or height is drafted, and what Move does.
    const inspectorPhone = useMemo(() => {
        if (!phone) return undefined;
        const key = selected?.key;
        const cell = key === undefined ? undefined : cells.find((c) => stringEqual(c.key, key));
        const was = key === undefined ? undefined : saved.find((c) => stringEqual(c.key, key));
        return {
            dirtyWidth: was !== undefined && cell !== undefined && !sizeEqual(was.width, cell.width),
            dirtyHeight: was !== undefined && cell !== undefined && !sizeEqual(was.height, cell.height),
            onMove: (moved: string) => {
                setPlacing({ kind: "move", key: moved });
                setCollapsed((c) => ({ ...c, end: true }));
            },
        };
    }, [phone, cells, saved, selected?.key, setCollapsed]);
    // The Configure tab's sections the author opened or closed (#1961, #1963): persisted across reloads and kept across selections.
    const configureFolds = useConfigureFolds(`${storageKey}.folds`);
    // Two tabs, 320px wide as the spec's builder draws it — Configure and Layout (#1672); its rail names the selected placement, in the brand
    // while there is one.
    const inspectorTabs = [
        {
            key: "configure", label: m.configure(),
            body: <StudioConfigure value={inspector} saved={savedContent} pages={configurePages} placements={configurePlacements} dnd={wellsDnd}
                phone={inspectorPhone} onLink={linkPlacement} folds={configureFolds} pickMissing={pickMissingTick} />,
        },
        { key: "layout", label: m.layout(), body: <StudioInspector value={inspector} phone={inspectorPhone} /> },
    ];
    const onInspectorTab = useCallback((key: string) => setInspectorTab(key === "layout" ? "layout" : "configure"), []);
    const inspectorPane = useMemo((): BuilderFrameDock => (inspectorPhone !== undefined ? {
        label: m.inspector(),
        icon: "sliders",
        tabs: inspectorTabs,
        tab: inspectorTab,
        onTabChange: onInspectorTab,
    } : {
        label: m.inspector(),
        icon: "sliders",
        active: selected !== undefined,
        detail: selected === undefined ? m.nothingSelected() : selected.name,
        size: "320px",
        tabs: inspectorTabs,
        tab: inspectorTab,
        onTabChange: onInspectorTab,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tabs' bodies are made again with what they read.
    }), [m, selected, inspector, inspectorPhone, inspectorTab, savedContent, configurePages, wellsDnd, storageKey, onInspectorTab, configureFolds, pickMissingTick]);
    // The panes' collapse is the builder's, so a card's tap can close its view; every width's goes through here.
    const panePaletteCollapse = (next: boolean) => {
        setCollapsed((was) => (was.start === next ? was : { ...was, start: next }));
        if (!next && phone) setPlacing(undefined);
    };
    const paneInspectorCollapse = (next: boolean) => {
        setCollapsed((was) => (was.end === next ? was : { ...was, end: next }));
        if (!next && phone) setPlacing(undefined);
    };

    // Human-readable conflict values for Studio tiles so conflict cards never dump raw AST structs (#1963).
    const conflictValue = useCallback((_issue: EditIssue, _at: PatchPath, held: unknown): string | undefined => {
        if (isValueOf(held, StudioContentType)) {
            const content = held as Content;
            if (content.type === "visual") {
                const visual = content.value;
                const src = sources.find((listed) => stringEqual(listed.key, visual.source));
                const label = (src === undefined ? undefined : visualName(visual.view, src, m)) ?? east.contentWords(content, sourceNames, componentNames);
                const extras: string[] = [];
                if (visual.where.type === "some") extras.push("filtered");
                if (visual.follow.type === "some") extras.push("following");
                return extras.length === 0 ? label : `${label} (${extras.join(", ")})`;
            }
            if (content.type === "text") {
                const head = content.value.heading.type === "some" ? content.value.heading.value.trim() : "";
                return head === "" ? m.textCard() : `${m.textCard()}: ${head}`;
            }
            if (content.type === "component") return componentNames.get(content.value) ?? content.value;
            if (content.type === "group") return content.value.type === "across" ? m.groupRow() : m.groupColumn();
        }
        if (isValueOf(held, SnapGrid.Types.Size)) {
            const sz = held as ValueTypeOf<typeof SnapGrid.Types.Size>;
            switch (sz.type) {
                case "share": return m.percent({ percent: words.number(Math.round(sz.value)) });
                case "fixed": return m.px({ px: words.number(sz.value) });
                case "content": return m.sizeContent();
                case "fill": return m.sizeFill();
            }
        }
        return undefined;
    }, [sources, m, east, sourceNames, componentNames, words]);

    // Recovery banner when the page was deleted in another tab while unsaved edits exist here (#1963).
    const deleted = inPlace?.deleted;
    const [recreating, setRecreating] = useState(false);
    const [deletedError, setDeletedError] = useState<string | undefined>(undefined);
    const deletedBanner = deleted === undefined ? null : (
        <BannerView
            status="error"
            title={m.pageDeletedElsewhere({ title })}
            description={deletedError ?? m.pageDeletedElsewhereHint()}
            actions={(
                <>
                    <ChakraButton
                        type="button"
                        variant="solid"
                        size="xs"
                        loading={recreating}
                        data-studio-deleted-save=""
                        onClick={async () => {
                            setRecreating(true);
                            setDeletedError(undefined);
                            try {
                                const refused = await deleted.onRecreate({ title, cells: [...cells], filters: [...starting.drafted] });
                                if (refused === undefined) history.discard();
                                else setDeletedError(refused);
                            } finally {
                                setRecreating(false);
                            }
                        }}
                    >
                        {m.saveAsNewPage()}
                    </ChakraButton>
                    <ChakraButton
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={recreating}
                        data-studio-deleted-discard=""
                        onClick={() => {
                            history.discard();
                            deleted.onDiscard();
                        }}
                    >
                        {m.discardEdits()}
                    </ChakraButton>
                </>
            )}
        />
    );

    if (source.error !== undefined) return <BannerView status="error" title={source.error} />;
    if (entry === undefined) {
        return (
            <EmptyStateView icon={{ prefix: "fas", name: "file-circle-question" }}
                title={m.noPageOpen()} description={m.noPageOpenHint({ project, page: open.page })} />
        );
    }
    // The alerts record, given (#1674): the canvas's visuals and the preview's carry a bell; the published page checks them.
    const alerts = value.alerts.type === "some" ? value.alerts.value : undefined;
    return (
        <Box ref={widthRef} css={styles.root} data-studio-builder="">
            {/* The canvas's visuals ask their programs over the sources the surface lists (#1670); the preview
                beside it asks through the same answers, so what the canvas has answered it draws at once. */}
            <VisualAnswersProvider sources={sources}>
                <StudioAlertsProvider handle={alerts} page={open}>
                {/* The canvas is the page as designed: its starting filters narrow it, as every reader starts — no reader's
                    filter does (ruled 19 November 2026) — and a click edits: a visual's own click does not run, and one that
                    follows another reads what the preview's reader selected (#1673). */}
                <PageFiltersProvider value={starting.filters}>
                <PageClicksProvider page={open} cells={placed} live={false}>
                <Box css={styles.canvas} hidden={previewing} data-studio-canvas="" data-linking={linking.active ? "" : undefined}>
                    <SnapGridEditor
                        editorRef={editorRef}
                        value={canvas}
                        storageKey={`${storageKey}.canvas`}
                        toolbar={toolbar}
                        joined={joined}
                        head={startingRail}
                        banners={deletedBanner !== null || linking.surface !== null ? <>{deletedBanner}{linking.surface}</> : undefined}
                        tileActions={tileActions}
                        requestJoin={requestJoin}
                        conflictValue={conflictValue}
                        renderContent={renderContent}
                        onEdit={editPlacement}
                        panes={{
                            start: { ...palette, collapsed: collapsed.start, onCollapsedChange: panePaletteCollapse },
                            end: { ...inspectorPane, collapsed: collapsed.end, onCollapsedChange: paneInspectorCollapse },
                        }}
                        phone={{
                            eyebrow: open.project, title, placing, onPlacing: setPlacing,
                            onAdd: () => { setPlacing(undefined); setCollapsed((was) => ({ ...was, start: false })); },
                        }}
                    />
                </Box>
                </PageClicksProvider>
                </PageFiltersProvider>
                {/* The in-place preview runs the page as its readers see it (BLD-4) inside the same light BuilderFrame:
                    its clicks select, filter and open — a page a click opens is the builder's to show, as its Pages tab
                    opens one — each page starting on its starting filters. */}
                {previewing && preview !== undefined && (
                    <Box css={styles.canvas} data-studio-publish="">
                        <StudioPreview value={preview} storageKey={storageKey} lead={lead} actions={actions}
                            page={<StudioLayout cells={cells} components={components} sources={sources} page={open} storageKey={`${storageKey}.preview`} onOpen={openAnother}
                                startsWith={previewStartsWith} alerts={alerts === undefined ? undefined : { handle: alerts }} />}
                            phone={!phone ? undefined : {
                                width,
                                tiles: cells.map((cell) => ({
                                    key: cell.key, parent: cell.parent, width: cell.width, height: cell.height,
                                    direction: cell.content.type === "group" ? some(cell.content.value) : none,
                                    least: leastSize(cell.content, cell.height, leastHeights),
                                    name: cell.title.type === "some" ? cell.title.value : tileOf(cell.content)?.name ?? east.contentWords(cell.content, sourceNames, componentNames),
                                })),
                            }} />
                    </Box>
                )}
                </StudioAlertsProvider>
            </VisualAnswersProvider>
        </Box>
    );
}

implementUIComponent(StudioBuilderComponent, EastChakraStudioBuilder);
