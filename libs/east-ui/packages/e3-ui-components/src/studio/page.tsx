/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraStudioPage` — the renderer of the `StudioPage` extension declared
 * in `@elaraai/e3-ui` (#993): one page's live or draft layout on the snap
 * grid, each placement its component's own UI, and what a page says when it
 * has nothing to draw — a page the record does not hold, or a live version
 * not yet published.
 *
 * {@link StudioLayout} draws a layout's placements — the page's, and the
 * builder's publish preview's — each by what it holds (#1669). A component's
 * placement renders its function, re-run when what it read changes; a
 * frameless component (`frame: "none"`) is bare; a placement whose component
 * the surface does not list is a placeholder naming its key, and one whose
 * key two listed components share is an error naming it. A group (#1962) lays
 * out the placements in it, across or down, and draws nothing of its own;
 * each tile is laid out no smaller than what it holds needs
 * (`leastSize`). A text block is its
 * heading over its paragraphs, bare. A visual is a tile that asks its
 * programs on e3 and draws its state (#1670); one whose source the surface
 * does not list says so. A reader of the page starts with its starting
 * filters, the layout's own, until they change them (#1673). Given an alerts
 * record (#1674), each visual carries a bell, a published page checks its
 * project's alerts (`alert-checks.tsx`), and a page opened for an alert draws
 * a banner naming it (`alert-bell.tsx`).
 *
 * @packageDocumentation
 */

import { memo, useCallback, useMemo, type ReactNode } from "react";
import { Box, useSlotRecipe } from "@chakra-ui/react";
import { equivalentFor, none, some, type ValueTypeOf } from "@elaraai/east";
import {
    StudioCellType, StudioComponentType, StudioContentType, StudioKeyType, StudioPageComponent, StudioSourceType, type StudioPagesType,
} from "@elaraai/e3-ui/internal";
import {
    BannerView,
    EastChakraComponent,
    EmptyStateView,
    SnapGridTiles,
    Toolbar,
    implementUIComponent,
    useTrackedEvaluation,
    type SnapGridLayoutCell,
} from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";
import { faDatabase, faPuzzlePiece } from "@fortawesome/free-solid-svg-icons";

import { VisualAnswersProvider } from "../query/visual/answers.js";
import { startingOf, type PageFilter } from "../query/visual/filters.js";
import { AlertOpenedBanner } from "./alert-bell.js";
import { StudioAlertChecks } from "./alert-checks.js";
import { StudioAlertsProvider, type AlertsHandle } from "./alert-context.js";
import { useStudioMessages } from "./messages.js";
import { sourcesRead, useStudioFilterItems } from "./filter-rail.js";
import { PageClicksProvider } from "./page-clicks.js";
import { entryOf, layoutOf } from "./page-entry.js";
import { PageFiltersProvider, usePageFiltersOf } from "./page-filters.js";
import { studioEast } from "./studio-east.js";
import { StudioText } from "./text.js";
import { StudioVisualTile } from "./visual-tile.js";
import { TileMessage } from "./visual/states.js";
import { componentLeastHeights, leastSize } from "./visual/values.js";

/** The renderer's payload, decoded. */
type StudioPageValue = ValueTypeOf<typeof StudioPageComponent.schema>;
/** A listed component. */
type Component = ValueTypeOf<typeof StudioComponentType>;
/** A listed source. */
type Source = ValueTypeOf<typeof StudioSourceType>;
/** What a placement holds. */
type Content = ValueTypeOf<typeof StudioContentType>;
/** One placement. */
type Cell = ValueTypeOf<typeof StudioCellType>;
/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;

const pageEqual = equivalentFor(StudioPageComponent.schema);
/** No filters: what a reader of a page with no starting filters starts with. */
const NO_FILTERS: readonly PageFilter[] = [];

/** Props of {@link StudioComponentView}. */
interface StudioComponentViewProps {
    /** The component. */
    component: Component;
    /** Where its UI keeps its state. */
    storageKey: string;
}

/**
 * A listed component's own UI: its function, re-run when what it read
 * changes; what it threw, when it throws.
 */
function StudioComponentView({ component, storageKey }: StudioComponentViewProps) {
    const render = useCallback(() => component.render(), [component]);
    const { result } = useTrackedEvaluation(render);
    if (!result.ok) {
        const message = result.error instanceof Error ? result.error.message : String(result.error);
        return <BannerView status="error" title={component.name} description={message} />;
    }
    return <EastChakraComponent value={result.value} storageKey={storageKey} />;
}

/**
 * The listed components under each key — more than one under a key is an
 * error its placements name.
 *
 * @param components - The components the surface lists
 * @returns The components, by key
 */
export function useListedByKey(components: readonly Component[]): ReadonlyMap<string, readonly Component[]> {
    return useMemo(() => {
        const byKey = new Map<string, Component[]>();
        for (const component of components) {
            const same = byKey.get(component.key);
            if (same === undefined) byKey.set(component.key, [component]);
            else same.push(component);
        }
        return byKey;
    }, [components]);
}

/** Props of {@link StudioPlacement}. */
export interface StudioPlacementProps {
    /** What it holds: a component's key, a visual or a text block — a group's holds nothing of its own to draw. */
    content: Content;
    /** The listed components, by key ({@link useListedByKey}). */
    listed: ReadonlyMap<string, readonly Component[]>;
    /** Each listed source's name, by its key — e3-ui's `sourceNames`, decoded. */
    sources: Map<string, string>;
    /** Where its component's UI keeps its state. */
    storageKey: string;
    /** What names it: its own title, which a visual's tile carries over its body (TIL-1); `undefined` for none. */
    title?: string | undefined;
    /** On the builder's canvas, opens a visual's Configure tab — where a field its source lacks is picked again (#1672); omitted on a page. */
    onEdit?: (() => void) | undefined;
    /** Its key: what a visual's selection is kept under, and what a visual that follows it names (#1673); `undefined` outside a layout. */
    placement?: string | undefined;
    /** While the builder's canvas picks a leader (#1673, LNK-6): whether a visual is the one being linked, or one that can lead. */
    pick?: "follower" | "leader" | undefined;
}

/**
 * One placement's content, by what it holds: its component's own UI — a
 * placeholder naming its component's key when the surface lists none under
 * it, an error naming the key when two listed components share it; a text
 * block's heading and paragraphs; a visual's tile, which asks its programs
 * under the {@link VisualAnswersProvider} around it, or that the surface lists
 * no source of its key. A group draws nothing: its placements are drawn in it.
 *
 * @param props - What it holds, the listed components and the listed sources' names
 * @returns The content; `null` for a group
 */
/** Draws a placement's explicit title in the shared tile eyebrow strip when set on a framed component or error tile (#1963). */
function TitledPlacement({ title, children }: { title: string | undefined; children: ReactNode }) {
    const styles = useSlotStyles("studioVisual");
    if (title === undefined || title.trim() === "") return <>{children}</>;
    return (
        <Box css={styles.tile} data-studio-titled="">
            <Box css={styles.head} data-studio-tile-head="">
                <Box as="span" css={styles.name} title={title} data-studio-tile-name="">{title}</Box>
            </Box>
            <Box css={styles.table}>{children}</Box>
        </Box>
    );
}

export function StudioPlacement({ content, listed: byKey, sources, storageKey, title, onEdit, placement, pick }: StudioPlacementProps) {
    const m = useStudioMessages();
    if (content.type === "group") return null;
    if (content.type === "text") return <StudioText text={content.value} />;
    if (content.type === "visual") {
        const visual = content.value;
        // A visual's message, as its tile says every message (`visual/states.tsx`).
        if (!sources.has(visual.source)) {
            return (
                <TitledPlacement title={title}>
                    <TileMessage state="no-source" icon={faDatabase} title={m.noSource({ key: visual.source })} hint={m.noSourceHint()} />
                </TitledPlacement>
            );
        }
        return <StudioVisualTile content={content} names={sources} storageKey={storageKey} title={title} onEdit={onEdit} placement={placement} pick={pick} />;
    }
    const key = content.value;
    const listed = byKey.get(key) ?? [];
    if (listed.length > 1) {
        return (
            <TitledPlacement title={title}>
                <BannerView status="error" title={m.twoComponents({ key })} description={m.twoComponentsHint()} />
            </TitledPlacement>
        );
    }
    const component = listed[0];
    if (component === undefined) {
        return (
            <TitledPlacement title={title}>
                <TileMessage state="no-component" icon={faPuzzlePiece} title={m.noComponent({ key })} hint={m.noComponentHint()} />
            </TitledPlacement>
        );
    }
    const view = <StudioComponentView component={component} storageKey={storageKey} />;
    return component.frame.type === "card" ? <TitledPlacement title={title}>{view}</TitledPlacement> : view;
}

/** Props of {@link StudioLayout}. */
export interface StudioLayoutProps {
    /** The layout's placements, in order. */
    cells: readonly Cell[];
    /** The components the surface lists. */
    components: readonly Component[];
    /** The sources the surface lists. */
    sources: readonly Source[];
    /** The page the layout is of, whose filters narrow its visuals. */
    page: Key;
    /** Where its placements' UIs keep their state. */
    storageKey: string;
    /** Told the key of the page a click on a visual opens (#1673), its filters already the clicked group; omitted, such a click opens nothing. */
    onOpen?: ((page: Key) => void) | undefined;
    /**
     * The filters a reader of a page starts with — its starting filters (#1673): this layout's page's, and those of a
     * page a click opens, which the click narrows from; none when omitted.
     */
    startsWith?: ((page: Key) => readonly PageFilter[]) | undefined;
    /**
     * The alerts record, bound (#1674): its visuals' bells, and the banner of an alert the page was opened for; and,
     * where it is given what to check them by — the pages record and the project — the check of the project's alerts.
     * Omitted, no visual shows a bell.
     */
    alerts?: {
        readonly handle: AlertsHandle;
        readonly check?: { readonly pages: ValueTypeOf<typeof StudioPagesType>; readonly project: string } | undefined;
    } | undefined;
}

/**
 * A layout's placements on the snap grid, each what it holds — a frameless
 * component and a text block bare; a visual, and a placement the surface
 * cannot draw, in a tile — laid out as its groups nest, across and down, each
 * tile no smaller than its least size. Under a narrow container the tiles
 * stack in reading order. Its visuals are narrowed by the reader's filters of its page — the
 * page's starting filters until the reader changes them — whose rail stands
 * over the grid, the two one box in whatever its host holds it in; and their
 * clicks run: they select, filter and open, as each visual says.
 *
 * @param props - The placements, the listed components, the listed sources, the page, who is told a click opens another, and what a page's reader starts with
 * @returns The grid
 */
export function StudioLayout({ cells, components, sources, page, storageKey, onOpen, startsWith, alerts }: StudioLayoutProps) {
    const east = studioEast();
    const filterStyles = useSlotRecipe({ key: "studioFilters" })();
    const listed = useListedByKey(components);
    const names = useMemo(() => east.sourceNames([...sources]), [east, sources]);
    // Whether a placement is framed is read by what it holds alone (e3-ui's East): a page makes no tile — no name, no
    // meta line of what a component reads — to draw its placements.
    const frames = useMemo(() => east.componentFrames([...components]), [east, components]);
    // Each listed component's declared least height: what a placement of it given a height is laid out no lower than.
    const heights = useMemo(() => componentLeastHeights(components), [components]);
    const tiles = useMemo(() => cells.map((cell): SnapGridLayoutCell & { cell: Cell } => {
        const least = leastSize(cell.content, cell.height, heights);
        return {
            key: cell.key,
            parent: cell.parent,
            width: cell.width,
            height: cell.height,
            // A group lays out its placements, the way its content says.
            direction: cell.content.type === "group" ? some(cell.content.value) : none,
            minWidth: least === undefined ? none : some(least.w),
            minHeight: least === undefined ? none : some(least.h),
            // A placement whose component the surface does not list is its placeholder, in a tile.
            frame: east.contentFramed(cell.content, frames),
            cell,
        };
    }), [east, cells, frames, heights]);
    // The placements that are not groups: what a click, a follow and an alert walk.
    const placed = useMemo(() => east.placements([...cells]), [east, cells]);
    // The reader's filters of the page — its starting filters until the reader changes them — over the sources its
    // visuals read: a row over the grid.
    const read = useMemo(() => sourcesRead(placed), [placed]);
    const starting = useMemo(() => startsWith?.(page) ?? NO_FILTERS, [startsWith, page]);
    const filters = usePageFiltersOf(page, starting);
    const filterItems = useStudioFilterItems(filters, sources, read);
    return (
        <VisualAnswersProvider sources={sources}>
            <StudioAlertsProvider handle={alerts?.handle} page={page}>
                {/* The project's alerts, checked from the page as its tiles' programs are asked (#1674): it draws nothing. */}
                {alerts?.check !== undefined && <StudioAlertChecks handle={alerts.handle} pages={alerts.check.pages} project={alerts.check.project} sources={sources} />}
                <PageFiltersProvider value={filters}>
                    <PageClicksProvider page={page} cells={placed} live onOpen={onOpen} startsWith={startsWith}>
                        {/* One box, the rail over the grid: no gap of its host's layout comes between them. */}
                        <Box css={filterStyles.page} data-studio-layout="">
                            {alerts !== undefined && <AlertOpenedBanner page={page} />}
                            {filterItems.length > 0 && <Box css={filterStyles.row} data-studio-filters=""><Toolbar items={filterItems} /></Box>}
                            <SnapGridTiles
                                cells={tiles}
                                content={(tile) => (
                                    <StudioPlacement content={tile.cell.content} listed={listed} sources={names} storageKey={`${storageKey}.${tile.key}`}
                                        title={tile.cell.title.type === "some" ? tile.cell.title.value : undefined} placement={tile.key} />
                                )}
                            />
                        </Box>
                    </PageClicksProvider>
                </PageFiltersProvider>
            </StudioAlertsProvider>
        </VisualAnswersProvider>
    );
}

/** Props of {@link EastChakraStudioPage}. */
export interface EastChakraStudioPageProps {
    /** The payload, decoded. */
    value: StudioPageValue;
    /** The structural storage key. */
    storageKey: string;
}

/**
 * Renders one page — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The page
 */
export const EastChakraStudioPage = memo(function EastChakraStudioPage({ value, storageKey }: EastChakraStudioPageProps) {
    const m = useStudioMessages();
    const key = value.page;
    // Who is told a click opens a page: the host's function, as the payload carries it.
    const told = value.onOpen.type === "some" ? value.onOpen.value : undefined;
    const onOpen = useMemo(() => (told === undefined ? undefined : (page: Key) => { told(page); }), [told]);
    // A reader of a page starts with the starting filters of the layout the page draws — this one's, and one a click opens.
    const pages = value.pages;
    const version = value.version.type;
    const startsWith = useMemo(() => (page: Key): readonly PageFilter[] => {
        const found = entryOf(pages, page);
        const drawn = found === undefined ? undefined : layoutOf(found, version);
        return drawn === undefined ? NO_FILTERS : startingOf(drawn.filters);
    }, [pages, version]);
    const entry = entryOf(pages, key);
    if (entry === undefined) {
        return (
            <EmptyStateView icon={{ prefix: "fas", name: "file-circle-question" }}
                title={m.noPage({ page: key.page })} description={m.noPageHint({ project: key.project })} />
        );
    }
    const layout = layoutOf(entry, version);
    if (layout === undefined) {
        return (
            <EmptyStateView icon={{ prefix: "fas", name: "file-circle-question" }}
                title={m.notPublished({ page: key.page })} description={m.notPublishedHint()} />
        );
    }
    // Given an alerts record, the published page checks its project's alerts; the draft only shows its bells.
    const alerts = value.alerts.type === "none" ? undefined
        : { handle: value.alerts.value, check: version === "live" ? { pages, project: key.project } : undefined };
    return <StudioLayout cells={layout.cells} components={value.components} sources={value.sources} page={key} storageKey={storageKey} onOpen={onOpen}
        startsWith={startsWith} alerts={alerts} />;
}, (prev, next) => pageEqual(prev.value, next.value) && prev.storageKey === next.storageKey);

implementUIComponent(StudioPageComponent, EastChakraStudioPage);
