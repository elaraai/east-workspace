/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The narrow layout (`Plan Spec v2.html` §10, #570) — below 480px of
 * CONTAINER width the Plan is a review tool, not a canvas. Two jobs survive
 * the trip: *where is it hot* (the GROUP grain as a strip list) and *what is
 * this thing doing* (one group's rows). Three tabs over ONE slice — Groups ·
 * Rows · Measures — share the cohort chips, window and resolution; filter
 * once, every tab narrows.
 *
 * The gutter decision, written into the spec: there is no gutter column to
 * negotiate on a phone. A row's gutter identity (label / id / sub / value /
 * status dot / meta) becomes the CARD HEAD and its plot — the same kind
 * renderer, unchanged (`KindPlot`) — the CARD BODY on the shared window. The
 * list has no gutter, so every card body and the slim shared ruler share one
 * inset and the bucket columns line up down the page.
 *
 * What does not change: the bar vocabulary, the slice semantics, the
 * now-line. The input model does: tap selects, a second
 * tap on a row that declares `expand` drills it in place (~148pt; its
 * neighbours keep their size — a vertical list needs no strip compression),
 * horizontal pan is two-finger so page scroll stays vertical. The horizon
 * brush does not mount: the window rides the slice's range in the frame's
 * toolbar and the pan, the resolution the toolbar's segment. A paged source
 * shows its resident prefix, and the frame's footer says so.
 *
 * The layout is the frame's main below 480px of it (#1193): its controls are
 * the frame's toolbar's — the slice's chips, the resolution, the diagnostics
 * and the history item, folded to the room a phone leaves — and its counts
 * the frame's footer's, so the list draws no chip row or footer of its own.
 *
 * Failures stay local here too (#811): a card whose row cannot be placed
 * shows its diagnostic, a card whose plot throws shows its own fallback, and
 * a window whose read failed is a card with the reason and a Retry at the top
 * of the list; the frame's toolbar carries the diagnostics chips.
 *
 * A paged source pages around the LIST (#812). There is no virtualizer here
 * to report a mounted range, so the cards report themselves: an
 * `IntersectionObserver` watches every row card, and the last one on screen
 * is the viewport the driver pages around — prefetching past it, keeping what
 * is on screen resident. Once a list shows every resident row, the canvas's
 * tail band stands after them in list form: scrolling it into view loads the
 * next window. Its `N more rows` counts the source, never what has loaded —
 * the rows read and not shown yet, and every one the source holds past them
 * (`…` while that is not known) — and a tap past the rows read asks for the
 * next window at once, its cards coming as it lands (#1398, ruled 27 Oct
 * 2026).
 *
 * The cards (`cards.tsx`), the ruler (`chrome.tsx`), the list demand
 * (`demand.ts`) and the row walks (`lists.ts`) live beside this shell (#815).
 *
 * The tabs are Chakra's `Tabs` (Zag, #819): a tablist with a roving tab stop,
 * the arrow keys between tabs, and a tabpanel per tab — the list is the
 * selected tab's panel.
 *
 * Events selected from outside the canvas — the overlaps chip's pair, a peer
 * the inspector's banner names (#1198) — ask for their row: the list opens
 * the row's group on the Rows tab, pages to it, and scrolls its card into
 * view, as the desktop canvas scrolls to the row. A row a search found is
 * selected too and stands in the list's middle.
 *
 * The list's cards, headers and lines are plain elements of their slots'
 * classes, made once a theme (`useSlotClass`, #1780), as the canvas's rows
 * are; its root is the tab strip's own, whose look it merges with.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type PointerEvent, type ReactNode } from "react";
import { Box, Tabs } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { type EastChakraComponent } from "@elaraai/east-ui-components";
import { NowLine } from "../../shared/time/now-line.js";
import { usePlanDispatch, usePlanGeometry, usePlanScale } from "../context.js";
import { usePlanSelector } from "../controller/react.js";
import type { PlanSnapshot } from "../controller/index.js";
import { usePlanEdit } from "../edit/store.js";
import { PlanSourceTag } from "../rows/element-source.js";
import { GridSeparators } from "../rows/RowShell.js";
import { HeatCells } from "../rows/HeatRow.js";
import { PlanPartBoundary } from "../rows/PartBoundary.js";
import { RowDiagnostic } from "../rows/RowDiagnostic.js";
import { LoadingFailedLine, LoadingRowBar, PlaceholderCard, PlaceholderShape, loadingLineText, useSlotClass, useSurfaceGestures } from "@elaraai/east-ui-components/internal";
import { bandElements } from "../use-plan-paging.js";
import {
    rowHeight, spansWindows,
    type PlanBand, type PlanDerived, type PlanRowIndex, type PlanRowValue, type PlanWindowFailure,
} from "../model.js";
import { appendAll } from "../reductions.js";
import { statusText } from "../a11y.js";
import { usePlanWords } from "../words.js";
import type { RowKey } from "../plan-state.js";
import type { PlanUiView } from "../root/view.js";
import type { PlanDraftMark } from "../use-plan-editing.js";
import type { RowOrigin } from "../../shared/lock.js";
import { newTwoFingerPan, twoFingerPan } from "./pan.js";
import { NarrowRowCard } from "./cards.js";
import { NarrowRuler } from "./chrome.js";
import { useListDemand, type PlanNarrowPaging } from "./demand.js";
import { allDataRows, dataRowsUnder, peakOf, summaryArm } from "./lists.js";

type Styles = Record<string, Record<string, unknown>>;
type UIValue = ComponentProps<typeof EastChakraComponent>["value"];

export type { PlanNarrowPaging } from "./demand.js";

/** The narrow breakpoint — the adaptive contract's compact class (#346). */
export const PLAN_NARROW_BELOW = 480;
/** Cards shown before the `N more …` load-more, per list. */
const PAGE_GROUPS = 6;
const PAGE_ROWS = 8;
/** A row card's height, px: what a paged source's tail draws its placeholder cards at (#1398) — a head line over a span plot. */
const PENDING_CARD_PX = 72;
/** A card body's inset from the list edge: 12px list padding + 1px card
 *  border + 12px body margin — the recipe's `narrowRuler` margin matches. */
const BODY_INSET_PX = 25;
/** The Rows-tab scope for root data rows that belong to no group. */
const OTHER_SCOPE = " other";
/** The list's pointers are fingers: a mouse over it is none, and pans nothing. */
const fingersOnly = (e: PointerEvent): boolean => e.pointerType === "touch";

type NarrowTab = "groups" | "rows" | "measures";

/** What a tab counts: a number; `pending` while it would count only what has landed (`…`, #1398, CL13); `notCounted`
 *  where the source's entries make no fixed number of what it lists. */
type TabCount = number | "pending" | "notCounted";

/** One run of row cards on the Rows tab — under a group header when the
 *  list is unscoped, bare when it is one group's rows. */
interface RowSection {
    key: string;
    header?: { scope: RowKey; label: string; meta: ReactNode | undefined; value: string | undefined; tone: string | undefined; origin: RowOrigin | undefined };
    rows: PlanRowValue[];
}

/** Whether a data row is a direct member of its group (or a top-level row): what a group's header and the Rows tab
 *  count, never a child row standing beneath a member (e.g., a Setup row beneath a press, #1710, #1813). */
function isRowMember(row: PlanRowValue, index: PlanRowIndex): boolean {
    if (row.parent.type === "none") return true;
    const parent = index.byKey.get(row.parent.value);
    return parent === undefined || parent.kind.type === "group";
}

/** How many leading cards of `rows` to show for a card budget of `limit`, keeping a member's contiguous descendant rows
 *  attached so a page cutoff never strands child rows past a `0 more` count (#1813). */
function sliceToWholeMembers(rows: readonly PlanRowValue[], limit: number, index: PlanRowIndex): number {
    let count = Math.min(limit, rows.length);
    while (count > 0 && count < rows.length && !isRowMember(rows[count]!, index)) count++;
    return count;
}

export interface PlanNarrowProps {
    styles: Styles;
    index: PlanRowIndex;
    derived: PlanDerived;
    /** The UI facts the cards read — the selection each list reads itself. */
    view: PlanUiView;
    dense: boolean;
    storageKey: string;
    /** The focused row's developer render / gutter body (the root resolvers
     *  called with the focus), or `null`. */
    expandBody: UIValue | null;
    expandGutterBody: UIValue | null;
    /** Whether the root declares `expandRender` at all. */
    canExpand: boolean;
    /** Whether the source is not yet exhausted (`PlanTransport.partial`) — a
     *  tab count of what has loaded is then `…`, and a top-level section's
     *  member count a placeholder (`spansWindows`, #822, #1398 CL13). */
    partial: boolean | undefined;
    /**
     * A paged source's own count, once a completed read says it (#1398, CL13):
     * what the Rows tab counts, as the rail counts the source — never the rows
     * read so far. `undefined` on an inline canvas, and while the count is not
     * known — or is a new narrowing's, the last narrowing's rows standing in.
     */
    pagedCount?: number | undefined;
    /**
     * What the Measures tab counts over a paged source (#1398, ruled 27 Oct 2026, "Exact where it can be"): the chart
     * rows the source makes — its count times what each of its entries makes across the paged blocks, where every entry
     * makes as many, beside the blocks no entry makes — or `"notCounted"`, where some block's entries make no fixed
     * number of them, which the tab says. Never what has loaded: `undefined` while the source has not counted itself, or
     * a new narrowing's rows are read, and on an inline canvas.
     */
    pagedMeasures?: number | "notCounted" | undefined;
    /**
     * Whether each entry of the source is a group (#1710), the rows beneath it its members: over a paged source its
     * count (`pagedCount`) is then the Groups tab's, as the rail counts it in the groups' word, and the Rows tab counts
     * the groups' members once every window is read, as each group's header counts its own — `not counted` until then, as
     * no read counts them.
     */
    entriesAreGroups?: boolean | undefined;
    /** A bounded frame — the list scrolls inside it. */
    fill: boolean;
    /** Windows whose read failed (#811) — a card each, with a Retry. */
    failures?: readonly PlanWindowFailure[] | undefined;
    /** Ask a failed window again. */
    onRetry?: ((w: number) => void) | undefined;
    /** A paged source's demand (#812) — absent on an inline canvas, which
     *  has nothing to demand. */
    paging?: PlanNarrowPaging | undefined;
    /** What the rail counts the rows in — `work orders`: what a failed window's line names them by (#1398). */
    noun: string;
    /** Each drafted row's mark, by row key (#880) — a card wears its row's. */
    marks: ReadonlyMap<RowKey, PlanDraftMark>;
    /** Whether a row's cells are unread (#1398, #1438) — its card washes under what it holds, as the canvas's row does. */
    unread?: ((row: PlanRowValue) => boolean) | undefined;
    /** Where the rows the cards draw go, in order, as they change (#1438, #1813): the canvas reads the rows' events and
     *  nested series for them while the list shows, where the desktop's rows read theirs for the rows laid out. */
    onShown?: ((rows: readonly PlanRowValue[]) => void) | undefined;
    /** Where the width the cards' columns share goes, as the list is laid out and as it changes (#1740): the plot the
     *  canvas weighs its window's period on while the list shows. */
    onPlot?: ((plot: number) => void) | undefined;
    /** Tell the paging driver whether to keep revealed group windows resident past its row budget (#1813): true on the
     *  Groups tab (and while inspecting a hall opened from it) over a group-entries source, false on the unscoped Rows
     *  tab and on unmount so normal eviction stays in force for flat or unscoped row lists. */
    onKeepGroups?: ((keep: boolean) => void) | undefined;
}

const selectSelected = (s: PlanSnapshot) => s.store.ui.selected;
const selectScroll = (s: PlanSnapshot) => s.scroll;

/**
 * A paged source's tail in list form (#812, #1398): placeholder cards at a row
 * card's height, saying nothing. The list's observer demands the next window
 * as they come into view; with no observer to say so, their showing does — the
 * reader has revealed every row there is.
 */
function PendingTail({ tail, watch, onLoadMore, styles }: {
    tail: PlanBand;
    watch: ((el: HTMLElement | null) => (() => void) | undefined) | undefined;
    onLoadMore: () => void;
    styles: Styles;
}) {
    const slot = useSlotClass();
    useEffect(() => {
        if (watch === undefined) onLoadMore();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- shown once at each place the run ends (its key)
    }, []);
    return (
        <div ref={watch} className={slot(styles.narrowPending)} data-plan-more="source" data-plan-elements={bandElements(tail)}
            aria-busy={tail.loading !== undefined ? "true" : undefined}>
            <PlaceholderCard height={PENDING_CARD_PX} index={tail.from} />
            <PlaceholderCard height={PENDING_CARD_PX} index={tail.from + 1} />
        </div>
    );
}

/** The narrow shell: tabs · ruler · card list. */
export function PlanNarrow({
    styles, index, derived, view, dense, storageKey,
    expandBody, expandGutterBody, canExpand, partial, pagedCount, pagedMeasures, entriesAreGroups, fill,
    failures, onRetry, paging, marks, noun, unread, onShown, onPlot, onKeepGroups,
}: PlanNarrowProps) {
    const scale = usePlanScale();
    const dispatch = usePlanDispatch();
    const geometry = usePlanGeometry();
    const words = usePlanWords();
    const slot = useSlotClass();
    // A member count as a group's meta (#820) — a short bar while it covers only the loaded windows: never a count
    // the read has not finished (#1398, CL13).
    const membersText = (count: number): string => words.m.groupMeta({ n: count, count: words.number(count) });
    const membersMeta = (count: number, over: boolean): ReactNode =>
        (over ? <PlaceholderShape kind="aggregate" index={count} /> : membersText(count));
    // Whether a group's derived count covers only the loaded windows: a
    // top-level section's, on a source not yet exhausted — every other
    // group's members ride in its own entry (#822).
    const countPartial = (row: PlanRowValue) => partial === true && spansWindows(row);
    // The selection is read HERE, not passed down: a tap re-renders the list,
    // and each card's memo lets through only the two whose selection moved.
    const selected = usePlanSelector(selectSelected);
    // Where a group's entry came from, where a load wrote it: its card and its header name the source (east-workspace#2079).
    const rowOrigin = usePlanEdit()?.rowOrigin;
    // Paged demand (#812): row cards and the load-more card enrol here.
    const watch = useListDemand(paging);

    const rootGroups = useMemo(() => index.roots.filter((r) => r.kind.type === "group"), [index]);
    const ungrouped = useMemo(() => index.roots.filter((r) => r.kind.type !== "group"), [index]);
    const chartRows = useMemo(() => allDataRows(index).filter((r) => r.kind.type === "chart"), [index]);
    const hasGroups = rootGroups.length > 0;
    const hasMeasures = chartRows.length > 0;

    // ── Groups: root group strips, hottest first ─────────────────────────
    const groupCards = useMemo(() => {
        const cards = rootGroups.map((row, i) => {
            const arm = summaryArm(row, derived);
            return { row, arm, peak: peakOf(arm), i };
        });
        cards.sort((a, b) => (b.peak - a.peak) || (a.i - b.i));
        return cards;
    }, [rootGroups, derived]);
    // Groups is the LANDING only when it is an index worth landing on — a
    // few strips that say where it is hot, or enough groups that a list of
    // them is the map. One or two strip-less groups are a detour: the reader
    // taps through a card that shows nothing to reach the rows.
    const groupsIndex = rootGroups.length >= 3 || groupCards.some((c) => c.arm !== undefined);

    const [tab, setTab] = useState<NarrowTab>(hasGroups && groupsIndex ? "groups" : "rows");
    const [scope, setScope] = useState<RowKey | null>(null);
    const [reveal, setReveal] = useState({ groups: PAGE_GROUPS, rows: PAGE_ROWS, measures: PAGE_ROWS });
    // A tab whose content vanished (a data change) falls back to Rows.
    const activeTab: NarrowTab = tab === "groups" && !hasGroups ? "rows"
        : tab === "measures" && !hasMeasures ? "rows"
            : tab;
    const openGroup = (key: RowKey) => { setScope(key); setTab("rows"); };
    const countsGroups = entriesAreGroups === true && paging !== undefined;
    // Keep revealed group windows resident while browsing Groups (or inspecting a hall opened from Groups) so earlier
    // halls are never evicted as more load; release on the unscoped Rows tab and on unmount so flat/unscoped row lists
    // still trim normally (#1813).
    const keepGroups = countsGroups && (activeTab === "groups" || scope !== null);
    useLayoutEffect(() => {
        onKeepGroups?.(keepGroups);
    }, [onKeepGroups, keepGroups]);
    useLayoutEffect(() => () => { onKeepGroups?.(false); }, [onKeepGroups]);

    // ── Rows: one group at a time, or the whole plan SECTIONED by group ──
    const scopeGroup = scope !== null && scope !== OTHER_SCOPE ? index.byKey.get(scope) : undefined;
    const sections = useMemo<RowSection[]>(() => {
        if (scope === OTHER_SCOPE) return [{ key: "other", rows: ungrouped.flatMap((r) => [r, ...dataRowsUnder(index, r.key)]) }];
        if (scope !== null && index.byKey.has(scope)) return [{ key: scope, rows: dataRowsUnder(index, scope) }];
        if (!hasGroups) return [{ key: "all", rows: allDataRows(index) }];
        // Unscoped: every root group is a section under its own header (a tap
        // scopes to it), so the grouping the desktop canvas shows as bands
        // survives the trip instead of flattening into one anonymous list.
        const out: RowSection[] = [];
        const other: PlanRowValue[] = [];
        for (const root of index.roots) {
            if (root.kind.type !== "group") {
                other.push(root);
                appendAll(other, dataRowsUnder(index, root.key));
                continue;
            }
            const members = derived.groupMembers.get(root.key);
            out.push({
                key: root.key,
                header: {
                    scope: root.key,
                    label: root.gutter.label,
                    meta: root.gutter.meta.type === "some" ? root.gutter.meta.value
                        : (members !== undefined && members > 0 ? membersMeta(members, countPartial(root)) : undefined),
                    value: root.gutter.value.type === "some" ? root.gutter.value.value : undefined,
                    tone: root.status.type === "some" ? root.status.value.type : undefined,
                    origin: rowOrigin?.(root),
                },
                rows: dataRowsUnder(index, root.key),
            });
        }
        if (other.length > 0) {
            out.push({
                key: "other",
                header: { scope: OTHER_SCOPE, label: words.m.otherRows(), meta: membersMeta(ungrouped.length, false), value: undefined, tone: undefined, origin: undefined },
                rows: other,
            });
        }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `membersMeta` reads only `words`, which is a dependency
    }, [scope, index, ungrouped, hasGroups, derived, partial, words, rowOrigin]);

    // Keep the last revealed row by key. Prefetch may prepend an earlier
    // window: a fixed count would then remove the card the reader jumped to,
    // defeating native scroll anchoring and paging back towards the start.
    const sectionRows = useMemo(() => sections.flatMap((section) => section.rows), [sections]);
    const pageEnd = useRef<{ scope: RowKey | null; key: RowKey | undefined; requested: number } | undefined>(undefined);
    const previous = pageEnd.current;
    const end = previous?.scope === scope ? sectionRows.findIndex((row) => row.key === previous.key) : -1;
    const rowLimit = Math.max(reveal.rows, end >= 0 ? end + 1 + Math.max(0, reveal.rows - previous!.requested) : 0);
    const shownCount = useMemo(() => sliceToWholeMembers(sectionRows, rowLimit, index), [sectionRows, rowLimit, index]);
    useLayoutEffect(() => {
        if (activeTab === "rows") pageEnd.current = {
            scope, key: sectionRows[shownCount - 1]?.key, requested: reveal.rows,
        };
    }, [activeTab, scope, sectionRows, shownCount, reveal.rows]);

    // The rows the cards draw (#1438): the group cards shown, one page of the Rows tab across its sections, or the
    // measures shown — whatever the desktop's folds, which a card does not follow.
    const groupsShown = useMemo(() => groupCards.slice(0, reveal.groups).map((card) => card.row), [groupCards, reveal.groups]);
    const rowsShown = useMemo(() => sectionRows.slice(0, shownCount), [sectionRows, shownCount]);
    const measuresShown = useMemo(() => chartRows.slice(0, reveal.measures), [chartRows, reveal.measures]);
    const shownRows = activeTab === "groups" ? groupsShown : activeTab === "rows" ? rowsShown : measuresShown;
    useLayoutEffect(() => { onShown?.(shownRows); }, [onShown, shownRows]);

    // ── A row asked for from outside the canvas (#1198) ───────────────────
    // Its group opened on the Rows tab, the list paged to it, and its card
    // scrolled into view once drawn. A request made before the list mounted
    // is the desktop canvas's, already served.
    const scroll = usePlanSelector(selectScroll);
    const requested = scroll.owner === "search" ? scroll.targetKey : scroll.owner === "nav" ? scroll.nav?.row : undefined;
    const request = requested === undefined ? undefined
        : `${scroll.owner}:${scroll.owner === "search" ? scroll.searchSeq : scroll.nav?.seq}`;
    const served = useRef(request);
    const scrollOwner = useRef(scroll.owner);
    scrollOwner.current = scroll.owner;
    const [revealing, setRevealing] = useState<RowKey | undefined>(undefined);
    // Reveal before the parent releases the paging jump after commit. Otherwise
    // the old cards report their viewport and pull residency back to that window.
    useLayoutEffect(() => {
        if (request === undefined || request === served.current || requested === undefined) return;
        const row = index.byKey.get(requested);
        if (row === undefined) return;
        served.current = request;
        let root = row;
        for (let up = row.parent; up.type === "some";) {
            const parent = index.byKey.get(up.value);
            if (parent === undefined) break;
            root = parent;
            up = parent.parent;
        }
        const scoped = row.kind.type === "group" ? row.key
            : root.key !== row.key && root.kind.type === "group" ? root.key : hasGroups ? OTHER_SCOPE : null;
        const list = scoped === null ? allDataRows(index)
            : scoped === OTHER_SCOPE ? ungrouped.flatMap((r) => [r, ...dataRowsUnder(index, r.key)])
                : dataRowsUnder(index, scoped);
        const at = row.kind.type === "group" ? 0 : list.findIndex((r) => r.key === row.key);
        if (at < 0) return;
        setTab("rows");
        setScope(scoped);
        setReveal((r) => ({ ...r, rows: Math.max(r.rows, (Math.floor(at / PAGE_ROWS) + 1) * PAGE_ROWS) }));
        setRevealing(row.key);
        // A search's row is what the viewer asked for: selected, so it is told from the cards around it, as the Sheet selects a row it finds.
        if (scroll.owner === "search" && row.kind.type !== "group") dispatch({ t: "row.select", key: row.key });
    }, [request, requested, index, ungrouped, hasGroups, scroll.owner, dispatch]);

    // ── Two-finger pan (§10) — one whole period per period width crossed ──
    const listRef = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        if (revealing === undefined) return;
        const card = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-plan-card], [data-plan-scope]") ?? [])]
            .find((el) => (el.getAttribute("data-plan-card") ?? el.getAttribute("data-plan-scope")) === revealing);
        // A search's row in the list's middle, never left at an edge among cards like it; an event's row only as far as it takes.
        card?.scrollIntoView({ block: scrollOwner.current === "search" ? "center" : "nearest" });
        setRevealing(undefined);
    }, [revealing]);
    // The list is a surface of the shared pointer core (`useSurfaceGestures`, east-ui-components' `src/pointer/`): which
    // fingers it holds, and when two of them pan, are that rule's — a finger whose lift is never heard is let go of as
    // the page's next first finger lands, so none is counted into a pan that never ends, nor against the two that pan.
    // It takes fingers alone, and captures none: a card's tap stays the card's, and one finger's scroll the page's.
    const [panning] = useState(newTwoFingerPan);
    const periodPx = () => {
        const w = listRef.current?.clientWidth ?? 0;
        return w > 0 ? (w - 2 * BODY_INSET_PX) / scale.n : 0;
    };
    // The width the cards' columns share (#1740), told as the list is laid out and as it changes — never held in state:
    // the canvas's window takes its period from it. Each tab mounts its own list, so the one shown is followed.
    useLayoutEffect(() => {
        const el = listRef.current;
        if (el === null || onPlot === undefined) return;
        const tell = () => onPlot(el.clientWidth - 2 * BODY_INSET_PX);
        tell();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(tell);
        observer.observe(el);
        return () => observer.disconnect();
    }, [activeTab, onPlot]);
    const listGestures = useSurfaceGestures(
        twoFingerPan(panning, periodPx, (periods) => dispatch({ t: "pan", buckets: periods })),
        { accepts: fingersOnly, capture: false });

    const nowLine = scale.nowFrac !== undefined ? <NowLine styles={styles} at={scale.nowFrac} data-plan-axisline /> : null;

    // One data row as a card — its facts computed here, its render memoized
    // (`NarrowRowCard`), so a list that grows re-renders only what it adds.
    const renderRowCard = (row: PlanRowValue, measures: boolean) => {
        const isChart = row.kind.type === "chart";
        // Measures stack at EXPANDED density (§10): force the chart's expanded
        // branch (it still honours a declared fixed / expandedHeight).
        const h = rowHeight({ row, depth: 0, collapsed: false }, dense,
            measures && isChart ? new Set([row.key]) : view.chartsExpanded, undefined, derived);
        const chartExpanded = row.kind.type === "chart" && (measures
            || row.kind.value.height.type === "expanded" || view.chartsExpanded.has(row.key));
        const drilled = view.focus !== null && view.focus.kind === "expand" && view.focus.key === row.key;
        return (
            <NarrowRowCard key={row.key} row={row} h={h} chartExpanded={chartExpanded}
                selected={selected === row.key}
                canDrill={canExpand && row.expand.type === "some"}
                drill={drilled && expandBody !== null ? { body: expandBody, gutter: expandGutterBody } : undefined}
                hasChildren={(index.children.get(row.key)?.length ?? 0) > 0}
                styles={styles} derived={derived} storageKey={storageKey}
                watch={watch} draft={marks.get(row.key)} unread={unread?.(row) === true} />
        );
    };

    const revealMore = (key: NarrowTab) =>
        setReveal((r) => ({ ...r, [key]: r[key] + (key === "groups" ? PAGE_GROUPS : PAGE_ROWS) }));
    const more = (key: NarrowTab, label: string, then?: () => void) => (
        <button type="button" className={slot(styles.narrowMore)} data-plan-more={key} onClick={() => { revealMore(key); then?.(); }}>
            {label}
        </button>
    );
    // A list that shows every resident row while the source holds more
    // (#812): the canvas's tail band in list form — placeholder cards at a
    // row card's height, their title and meta bars, saying nothing (#1398,
    // CL2, CL3). Scrolling them into view (the list's observer) demands the
    // next window; once it lands, the list's own next page offers its rows.
    // Keyed by where the unloaded run starts, so a landing that leaves them on
    // screen re-arms the observer instead of stranding the list.
    const loadMore = () => {
        const tail = paging?.tail;
        if (paging === undefined || tail === undefined) return null;
        return <PendingTail key={`source-${tail.from}`} tail={tail} watch={watch} onLoadMore={paging.onLoadMore} styles={styles} />;
    };

    let list: ReactNode;
    if (activeTab === "groups") {
        const shown = groupCards.slice(0, reveal.groups);
        const hidden = groupCards.slice(reveal.groups);
        const hiddenRs = hidden.reduce((n, c) => n + (derived.groupMembers.get(c.row.key) ?? 0), 0);
        list = (
            <>
                {shown.map(({ row, arm }) => {
                    const members = derived.groupMembers.get(row.key);
                    const meta = row.gutter.meta.type === "some"
                        ? row.gutter.meta.value
                        : (members !== undefined && members > 0 ? membersMeta(members, countPartial(row)) : undefined);
                    const value = row.gutter.value.type === "some" ? row.gutter.value.value : undefined;
                    const statusTone = row.status.type === "some" ? row.status.value.type : undefined;
                    // Its strip's cells are unread (#1398, CL2; #1764, #1828): the bar lies across its strip, as across a
                    // data card's body and the canvas's band — where its group declares a strip, drawn or still to land,
                    // so the card never grows as its strip arrives.
                    const waiting = unread?.(row) === true && row.kind.type === "group" && row.kind.value.summary.type !== "none"
                        && !derived.diagnostics.has(row.key);
                    return (
                        <div key={row.key} ref={watch} className={slot(styles.narrowCard)} data-plan-groupcard={row.key}
                            onClick={() => openGroup(row.key)}>
                            <div className={slot(styles.narrowCardHead)}>
                                <div className={slot(styles.narrowCardTitle)} data-group="">{row.gutter.label}</div>
                                {meta !== undefined && <span className={slot(styles.gutterMeta)}>{meta}</span>}
                                <PlanSourceTag origin={rowOrigin?.(row)} styles={styles} />
                                <div className={slot(styles.narrowCardEnd)}>
                                    {statusTone !== undefined && <span className={slot(styles.statusDot)} data-tone={statusTone}
                                        role="img" aria-label={statusText(statusTone, words)} />}
                                    {value !== undefined && <span className={slot(styles.gutterValue)}>{value}</span>}
                                </div>
                            </div>
                            {(arm !== undefined || waiting) && (
                                <div className={slot(styles.narrowCardBody)} style={{ height: `${geometry.narrowStrip}px` }} data-plan-cardbody="group"
                                    aria-busy={waiting ? true : undefined} data-plan-unread={waiting ? "" : undefined}>
                                    {waiting && <LoadingRowBar />}
                                    <GridSeparators styles={styles} height={geometry.narrowStrip} />
                                    {derived.diagnostics.has(row.key) ? (
                                        <RowDiagnostic diagnostic={derived.diagnostics.get(row.key)!} styles={styles} />
                                    ) : arm !== undefined && (
                                        <PlanPartBoundary part={{ kind: "group", label: row.gutter.label }} resetKey={arm} styles={styles}>
                                            <HeatCells rowKey={row.key} cells={arm} styles={styles} onCellClick={() => openGroup(row.key)} />
                                        </PlanPartBoundary>
                                    )}
                                    {nowLine}
                                </div>
                            )}
                        </div>
                    );
                })}
                {hidden.length > 0 ? more("groups", words.m.moreGroups({
                    n: hidden.length,
                    count: words.number(hidden.length),
                    members: hiddenRs > 0 ? membersText(hiddenRs) : undefined,
                }), () => { if (partial === true && reveal.groups + PAGE_GROUPS > groupCards.length) paging?.onLoadMore(); }) : loadMore()}
                {ungrouped.length > 0 && (
                    <div className={slot(styles.narrowCard)} data-plan-groupcard="other" onClick={() => openGroup(OTHER_SCOPE)}>
                        <div className={slot(styles.narrowCardHead)}>
                            <div className={slot(styles.narrowCardTitle)} data-group="">{words.m.otherRows()}</div>
                            <span className={slot(styles.gutterMeta)}>{membersMeta(ungrouped.length, false)}</span>
                        </div>
                    </div>
                )}
            </>
        );
    } else if (activeTab === "rows") {
        const total = sectionRows.length;
        const totalMembers = sectionRows.reduce((n, row) => n + (isRowMember(row, index) ? 1 : 0), 0);
        const shownMembers = rowsShown.reduce((n, row) => n + (isRowMember(row, index) ? 1 : 0), 0);
        const members = scopeGroup !== undefined ? derived.groupMembers.get(scopeGroup.key) : undefined;
        const scopeValue = scopeGroup !== undefined && scopeGroup.gutter.value.type === "some" ? scopeGroup.gutter.value.value : undefined;
        // ONE page across every section: a section prints its header once it
        // has a card to show, and the load-more counts remaining direct members
        // (matching each group's header and the Rows tab, never child rows beneath a member, #1813).
        let budget = shownCount;
        const body: ReactNode[] = [];
        for (const s of sections) {
            if (budget <= 0) break;
            const shown = s.rows.slice(0, budget);
            budget -= shown.length;
            if (s.header !== undefined && shown.length > 0) {
                const h = s.header;
                body.push(
                    <div key={`section-${s.key}`} className={slot(styles.narrowSection)} data-plan-section={s.key}
                        onClick={() => openGroup(h.scope)}>
                        <div className={slot(styles.narrowSectionTitle)}>{h.label}</div>
                        {h.meta !== undefined && <span className={slot(styles.gutterMeta)}>{h.meta}</span>}
                        <PlanSourceTag origin={h.origin} styles={styles} />
                        <div className={slot(styles.narrowCardEnd)}>
                            {h.tone !== undefined && <span className={slot(styles.statusDot)} data-tone={h.tone}
                                role="img" aria-label={statusText(h.tone, words)} />}
                            {h.value !== undefined && <span className={slot(styles.gutterValue)}>{h.value}</span>}
                            <span className={slot(styles.narrowSectionGo)} aria-hidden><FontAwesomeIcon icon={faChevronRight} /></span>
                        </div>
                    </div>,
                );
            }
            for (const row of shown) body.push(renderRowCard(row, false));
        }
        // What is left to show (#1398, ruled 27 Oct 2026, "Exact where it can be"; #1813). Over a paged source not read
        // whole it is never what has loaded: the members read and not shown yet, and every one the source holds past them,
        // its run not read after the rows (`beyond`) — where the list is the source's rows one after another, as the Rows
        // tab counts them; `…` while the source has not counted itself, and where the rows listed are a group's or the
        // groups' that run on past the windows read. Else the direct members not shown yet, which are all there are.
        const unreadLeft = paging !== undefined && partial === true
            && (scope === null || (scopeGroup !== undefined && countPartial(scopeGroup)));
        const beyond = paging?.beyond;
        const rest: number | "pending" = !unreadLeft ? totalMembers - shownMembers
            : scope === null && !hasGroups && beyond !== undefined ? Math.max(0, totalMembers - shownMembers) + beyond : "pending";
        // Past the rows read, the source's tail stands where the next of them go — its placeholder cards, asking for the
        // window past the run as they come into view — and a tap past them asks for it at once.
        const pastRead = unreadLeft && shownCount >= total;
        const moreRows = rest === "pending" || rest > 0
            ? more("rows", words.m.moreRows(rest === "pending" ? { n: 2, count: "…" } : { n: rest, count: words.number(rest) }),
                () => { if (unreadLeft && shownCount + PAGE_ROWS > total) paging?.onLoadMore(); })
            : null;
        list = (
            <>
                {(scopeGroup !== undefined || scope === OTHER_SCOPE) && (
                    <div className={slot(styles.narrowScope)} data-slot="narrowScope" data-plan-scope={scopeGroup?.key}>
                        {hasGroups && (
                            <button type="button" className={slot(styles.narrowBack)} data-plan-back=""
                                onClick={() => { setScope(null); setTab(groupsIndex ? "groups" : "rows"); }}>
                                {groupsIndex ? words.m.backToGroups() : words.m.backToAllRows()}
                            </button>
                        )}
                        <div className={slot(styles.narrowScopeTitle)}>{scopeGroup !== undefined ? scopeGroup.gutter.label : words.m.otherRows()}</div>
                        <PlanSourceTag origin={scopeGroup === undefined ? undefined : rowOrigin?.(scopeGroup)} styles={styles} />
                        <div className={slot(styles.narrowScopeMeta)}>
                            {[members !== undefined && members > 0 ? membersText(members) : undefined, scopeValue].filter(Boolean).join(" · ")}
                        </div>
                    </div>
                )}
                {/* "No rows" only once a completed read says so (#1398, CL13): never while the source holds more. */}
                {total === 0 && paging?.tail === undefined && <div className={slot(styles.narrowEmpty)}>{words.m.noRows()}</div>}
                {body}
                {unreadLeft ? <>{pastRead && loadMore()}{moreRows}</> : moreRows ?? loadMore()}
            </>
        );
    } else {
        const rest = chartRows.length - measuresShown.length;
        list = (
            <>
                {measuresShown.map((row) => renderRowCard(row, true))}
                {rest > 0 ? more("measures", words.m.moreMeasures({ n: rest, count: words.number(rest) })) : loadMore()}
            </>
        );
    }

    // The tab strip is `<Tabs>` itself, in its line variant — underline only,
    // no fill, the mono eyebrow grammar, the hairline baseline the active
    // underline overlaps — so the strip cannot drift from the spec by
    // re-declaring it, and brings Zag's keyboard and tabpanels (#819).
    // Counts ride each label as plain numerals (never a tinted pill). Over a paged source the Rows tab counts what the
    // source does, once its count is read — the rail's count, never the rows read so far — and a count that covers only
    // what has landed is `…` (#1398, CL13). Its Measures tab counts the chart rows the source makes where each of its
    // entries makes as many, and says they are not counted where that varies, as the Plan's event counts say theirs
    // (ruled 27 Oct 2026) — never what has loaded either. Where each of the source's entries is a group (#1710), its count
    // is the groups': the Groups tab says it, never the groups read so far, and the Rows tab — the members beneath them,
    // which no read counts — says theirs once every window is read, and that they are not counted until then. Their
    // members are counted as each group's own header counts them, so the tab is the headers added up: a row beneath a
    // member is a card of the list and no member.
    const rowCount = allDataRows(index).length;
    const loaded = (n: number): TabCount => (partial !== true ? n : "pending");
    const memberCount = rootGroups.reduce((n, group) => n + (derived.groupMembers.get(group.key) ?? 0), ungrouped.length);
    const tabs: Array<{ key: NarrowTab; label: string; count: TabCount }> = [
        ...(hasGroups ? [{ key: "groups" as const, label: words.m.tabGroups(), count: countsGroups ? pagedCount ?? loaded(rootGroups.length) : rootGroups.length }] : []),
        { key: "rows" as const, label: words.m.tabRows(), count: countsGroups ? (partial !== true ? memberCount : "notCounted") : pagedCount ?? loaded(rowCount) },
        ...(hasMeasures ? [{
            key: "measures" as const, label: words.m.tabMeasures(),
            count: paging === undefined ? loaded(chartRows.length) : pagedMeasures ?? "pending",
        }] : []),
    ];

    return (
        <Tabs.Root asChild value={activeTab} onValueChange={(d) => setTab(d.value as NarrowTab)}
            variant="line" size="md">
            <Box css={styles.narrowRoot} data-plan-narrow data-plan-fill={fill ? "" : undefined}>
                <Tabs.List css={styles.narrowTabs} data-slot="narrowTabs">
                    {tabs.map((t) => (
                        <Tabs.Trigger key={t.key} value={t.key} data-plan-tab={t.key}>
                            {t.label}
                            {/* "…" while it counts only what has landed: never a count the read has not finished (#1398, CL13);
                                words where the source's entries make no fixed number of what it counts. */}
                            <span className={slot(styles.narrowTabCount)} data-plan-tabcount={t.count}>
                                {typeof t.count === "number" ? words.m.tabCount({ n: t.count, count: words.number(t.count) })
                                    : t.count === "notCounted" ? words.m.tabNotCounted() : "…"}
                            </span>
                        </Tabs.Trigger>
                    ))}
                </Tabs.List>
                {/* One tabpanel per tab; the selected one IS the list. Only it
                    wears the list's styles: a recipe `display` outranks the
                    `hidden` Zag puts on the others. */}
                {tabs.map((t) => (t.key !== activeTab ? <Tabs.Content key={t.key} value={t.key} /> : (
                    <Tabs.Content key={t.key} value={t.key} ref={listRef} css={styles.narrowList} data-slot="narrowList" {...listGestures}>
                        <NarrowRuler styles={styles} />
                        {/* A window whose read failed (#811) — said once, as the canvas's run says it (#1398, CL11):
                            the reason and Retry, above whatever did land. */}
                        {(failures ?? []).map((f) => {
                            const range = { from: words.number(f.from + 1), to: words.number(f.to + 1) };
                            return (
                                <div key={`failed-${f.w}`} className={slot(styles.narrowCard)} data-plan-failed={f.w}>
                                    <div className={slot(styles.narrowCardHead)}>
                                        <LoadingFailedLine message={loadingLineText(words.m.lineFailed({ noun, ...range }))}
                                            retry={{ onRetry: () => onRetry?.(f.w), label: words.m.retry(), name: words.m.retryRange({ noun, ...range }) }} />
                                    </div>
                                </div>
                            );
                        })}
                        {list}
                    </Tabs.Content>
                )))}
            </Box>
        </Tabs.Root>
    );
}
