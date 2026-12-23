/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board's one toolbar (§7, A1): the date, the layout, the day's status,
 * the narrowing's one rail over its bookings, its lanes, its resources and its
 * requests, and each one's count, in both layouts (#1336, #1339) — the bookings'
 * day the board's own navigation, never a chip of the rail (#1372) — the
 * issues chip, Search Records over the bookings' keys (#1398), worded so — its box the first
 * thing the row folds, to its icon (ruled 25 Oct 2026) — the shared history
 * and Publish — each folding by its rank, the history last of the ladder, and
 * in the narrowest frame the date, the layout, Save and Publish reachable
 * through the combined View fold. Below the ladder the row's floor drops the
 * rail's caret, and then, with the app's optimiser, takes the Elara eye —
 * before the history item at every other width — into that View as its
 * entry, never out of the toolbar (ruled 27 Oct 2026, "Into the View menu").
 * The status, the issues and Publish keep their slots from cold load,
 * whatever the day's read (#1398, CL1): unread, the status and the issues are
 * placeholders, the issues slot empty at none, and Publish in its slot, off,
 * wherever it cannot publish.
 *
 * A board of panels (#2093, `panels-toolbar.tsx`) has the same row, each item
 * in its place: the period beside the layouts, made as the Calendar's and
 * folding into the View with them; the navigator stepping it; the rail counting
 * each booking kind and each slot; and the focus in the Table too.
 *
 * @packageDocumentation
 */

import { useState, type ReactElement } from "react";
import { Box, Button, Menu as ChakraMenu, chakra, useRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarDay, faChartGantt, faLink, faTable, faTriangleExclamation, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { SortedMap } from "@elaraai/east";
import {
    ChipMenu, OPTIMISE_RANK, historyToolbarItem, useKeySearchToolbarItem, type EditIssue, type HistoryAction, type KeySearchSource, type ToolbarItem,
} from "@elaraai/east-ui-components";
import { HOST_RANK, PlaceholderShape, coarseHitArea, useRecordSlicesToolbarItems } from "@elaraai/east-ui-components/internal";
import { useRailSources } from "../shared/schedule/reference.js";
import { SEARCH_BOX_RANK } from "../shared/schedule/search-rank.js";
import { Seg } from "../shared/schedule/segments.js";
import { TimeNavigator } from "../shared/time/navigation.js";
import type { AllocationCommands } from "./actions.js";
import type { AllocationEditing } from "./editing.js";
import type { AllocationWords } from "./messages.js";
import type { AllocationWindow } from "./window.js";
import { DAY, allocationWords, byWeek, type AllocationStyles, type AllocationValue, type AllocationView, type Day, type Issue, type Load, type ResourceRow } from "./model.js";
import { counted, other, type Nouns } from "./nouns.js";
import { PickerDot, PickerLegend, StatusWords } from "../shared/schedule/period-status.js";
import { notOnPageText, plural } from "../shared/schedule/words.js";
import type { HiddenWhy } from "../shared/schedule/hidden.js";
import type { Period } from "../shared/schedule/window.js";

/** Table, then Timeline, as the mock orders them. */
const LAYOUTS = [{ key: "table", label: "Table", icon: faTable }, { key: "timeline", label: "Timeline", icon: faChartGantt }] as const;

/** The periods, in the switch's order. */
const PERIODS = [{ key: "day", label: "Day" }, { key: "week", label: "Week" }, { key: "month", label: "Month" }] as const;

/** The eye's step into the View and the View's step that draws its entry (ruled 27 Oct 2026, "Into the View menu"): one bundle, applied together. */
const EYE_INTO_VIEW = "allocation.optimise";

/** The issues the chip, the Issues tab and the summary count: warning and danger, never neutral or info (A64). */
export function countedIssues(issues: readonly Issue[]): Issue[] {
    return issues.filter(i => i.tone.type === "warning" || i.tone.type === "danger");
}

/**
 * What the counted issues are, each kind's count (A63, A81): the refusals holding Save first (#1525), `1 not saved
 * yet`, then `2 overlaps`, `1 over max`, `1 short`; the app's, `N more`.
 */
export function issueParts(issues: readonly Issue[], refused = 0): string[] {
    const counted = countedIssues(issues);
    const n = (kind: Issue["kind"]["type"]) => counted.filter(i => i.kind.type === kind).length;
    const custom = counted.filter(i => i.kind.type === "custom");
    return [
        refused > 0 ? `${refused} not saved yet` : "",
        n("unlinked") > 0 ? `${n("unlinked")} not linked` : "",
        n("unallocated") > 0 ? `${n("unallocated")} partly allocated` : "",
        n("overlap") > 0 ? plural(n("overlap"), "overlap") : "",
        n("over") > 0 ? `${n("over")} over max` : "",
        n("under") > 0 ? `${n("under")} under min` : "",
        n("short") > 0 ? `${n("short")} short` : "",
        custom.length > 0 ? `${custom.length} more` : "",
    ].filter(p => p !== "");
}

/**
 * The issues the chip counts — warning and danger, never neutral or info
 * (A64), and the refusals holding Save (#1525) — and its words (A81): `2
 * overlaps · 1 over max · show them`, with `· warnings only, Save still works`
 * when every one is an under-min warning.
 */
export function issueSummary(issues: readonly Issue[], refused = 0): { count: number; label: string; tip: string; aria: string } {
    const counted = countedIssues(issues);
    const parts = issueParts(issues, refused);
    const count = counted.length + refused;
    const warningsOnly = refused === 0 && counted.length > 0 && counted.every(i => i.kind.type === "under");
    return {
        count, label: plural(count, "issue"),
        tip: `${parts.join(" · ")}${warningsOnly ? " · warnings only, Save still works" : ""} · show them`,
        aria: `${plural(count, "issue")}, show them`,
    };
}

interface ToolbarArgs extends AllocationWindow {
    /** Takes the board to another layout; its view's own layout where it is not given. */
    setLayout?: ((layout: AllocationView["layout"]) => void) | undefined;
    /** The period a board of panels shows, those it offers, and what picks one; none on a board of one day's. */
    period?: { readonly shown: Period; readonly offered: readonly Period[]; readonly pick: (period: Period) => void } | undefined;
    /**
     * What the rail counts each source in, by its name in the slice, and the booking kinds' sources, whose range is the
     * board's own navigation: a board of panels', which has several. The board's one kind and its slots where it is not given.
     */
    rail?: { readonly nouns: Readonly<Record<string, string>>; readonly kinds: readonly string[] } | undefined;
    /** What Search Records searches, in the plural, in running text; the board's bookings where it is not given. */
    searches?: string | undefined;
    value: AllocationValue;
    styles: AllocationStyles;
    commands: Pick<AllocationCommands, "canEdit" | "publish">;
    /** The editing; `undefined` for a read-only board. */
    editing: AllocationEditing | undefined;
    /** The board's words: its message table, the editing session's among them, and the app's formatters. */
    words: AllocationWords;
    /** The day's status chip's words (A3) — its period's, the day's or its week's (#1550): Not started, Draft, Published, or the app's own case; `undefined` without periods. */
    status: string | undefined;
    /** Whether the day's period is published: its chip's tone, whatever its words. */
    published: boolean;
    /**
     * Whether the day is not read yet (#1398, CL1): its status, its issues and Publish keep their slots, the status a
     * placeholder — never "Not started" before its row is read — and the issues one too, each unseen at its footprint
     * until the frame's reveal says so.
     */
    unread: boolean;
    /** Whether Publish is under way. */
    publishing: boolean;
    /** The open picker's days' statuses, by day — each day of a week its week's (#1550): their marks, and each week's. */
    picker: SortedMap<Date, Day["status"]>;
    issues: readonly Issue[];
    onIssues: () => void;
    /** How many refusals hold Save (#1525): the issues chip counts them with the counted issues. */
    refused: number;
    /** The history's warning button pressed: its first issue's booking shown and selected (#1525). */
    onIssue: (issue: EditIssue) => void;
    /** Where an issue of the history's is, in the board's words — its banners' — what the history item's conflicts name their items by. */
    where?: ((issue: EditIssue) => string) | undefined;
    /** A conflict's Go to: its item shown and selected. */
    onConflict?: ((issue: EditIssue) => void) | undefined;
    onAction: (action: HistoryAction) => void;
    onPickerWeeks: (weeks: readonly Date[]) => void;
    /**
     * The focus (A13): its resource, its load, and why the narrowing leaves its row out, as far as e3 has said — the
     * filters, or a page's scope that does not hold it (#1621); `undefined` while it is shown, or not yet known. A board of
     * panels' is its words (`focusText`), and shows in the Table too.
     */
    focus: { resource: ResourceRow; load: Load; hidden: HiddenWhy | undefined } | { readonly name: string; readonly meta: string } | undefined;
    onClearFocus: () => void;
    /** The board's nouns: what the narrowing's summary counts each source in, and what heads each source's fields, folded. */
    nouns: Nouns;
    /** Search Records over the bookings' keys (#1398); `undefined` without a source of the bookings to seek. */
    search?: KeySearchSource | undefined;
    /** The Elara eye (#1409): the run's toolbar item, listed immediately before the history item; `undefined` with no optimiser. */
    optimise?: ToolbarItem | undefined;
    /**
     * The eye's entry (ruled 27 Oct 2026, "Into the View menu"): what the View lists in the eye's place, beside the issues,
     * where the row's floor folds the eye into it; `undefined` with no eye.
     */
    optimiseEntry?: ReactElement | undefined;
    /** Whether a run of the optimiser is out (#1409, R2): the history item stays, its actions locked. */
    locked?: boolean | undefined;
    /** Whether the issues chip flashes (#1409): a run's result landed, and its highlight is on. */
    issuesFlash?: boolean | undefined;
}

/** The board's toolbar items: the shared Toolbar's, ranked around `HOST_RANK`. */
export function useAllocationToolbar(args: ToolbarArgs): ReadonlyArray<ToolbarItem | false | undefined> {
    const { value, view, setView, styles, commands, words, issues, editing } = args;
    const timeline = view.layout === "timeline";
    // The layouts this board offers: its switch, in every form, only where there is a choice to make.
    const layouts = LAYOUTS.filter(item => args.layouts.includes(item.key));
    const switches = layouts.length > 1;
    // And the periods a board of panels offers, its switch only where there is a choice to make.
    const period = args.period?.shown ?? "day";
    const periods = PERIODS.filter(item => args.period?.offered.includes(item.key) === true);
    const picksPeriod = periods.length > 1;
    // The narrowing: one rail over the bookings, the lanes, the resources and the requests, in both layouts, each source counted in the board's noun
    // under the slot the app names it by (#1336, #1339); the bookings' range is the board's own navigation, never a chip of the rail (#1372),
    // and the reference record the check reads narrows nothing, so the rail leaves its source out (#1551).
    const chrome = value.slice.type === "some" ? value.slice.value : undefined;
    const bookings = value.booking.kind;
    const counts = args.rail ?? { kinds: [bookings.key], nouns: { [bookings.key]: `${bookings.name.toLocaleLowerCase(words.locale)} events`, [value.booking.lanes]: other(args.nouns.lane),
        [value.booking.allocations]: other(args.nouns.resource), requests: other(args.nouns.request) } };
    const ranges = counts.kinds.flatMap(kind => {
        const range = chrome?.slice.parts.find(part => part.source === kind)?.slice.config.range;
        return range?.type === "some" ? [`${kind}.${range.value}`] : [];
    });
    const railSources = useRailSources(chrome?.slice);
    const rail = useRecordSlicesToolbarItems(railSources, {
        nouns: counts.nouns,
        ...(ranges.length > 0 ? { excludeFields: ranges } : {}),
        ...(chrome === undefined ? {} : { affordances: chrome.affordances.map(a => a.type) }),
        ...(chrome?.persist.type === "some" ? { persist: chrome.persist.value.type } : {}),
    });
    const chip = useRecipe({ key: "chip" });
    // Search Records (#1398): primary-key navigation over the bookings' record, at the row's end, its words saying so — `Search
    // bookings by key`. Its box is the first thing the row folds, to its icon, before the rail and the day's steps (ruled 25 Oct
    // 2026); at the row's last step it goes into the View, beside the date and the controls.
    const search = useKeySearchToolbarItem(args.search, { side: "end", rank: SEARCH_BOX_RANK, label: words.m.keySearch({ bookings: args.searches ?? other(value.labels.booking) }) });
    const summary = issueSummary(issues, args.refused);
    const status = args.publishing ? "Publishing" : args.status;
    const unread = args.unread;
    // Publish: only over periods, on a day that takes edits; its slot held wherever the board publishes and edits at all.
    const canPublish = value.periods.type === "some" && commands.canEdit() && !args.publishing;
    const heldPublish = value.periods.type === "some" && !value.settings.readOnly;
    // The history: wherever the day takes edits, and wherever a draft of another day waits to be saved. A day not read yet
    // keeps it as the last day read had it, so a read landing never shifts the toolbar nor folds it again (#1398, CL1).
    const history = editing?.history;
    const historyNow = history !== undefined && !value.settings.readOnly && (commands.canEdit() || args.locked === true || history.pending > 0 || history.status !== "idle");
    const [historyHeld, setHistoryHeld] = useState(historyNow);
    if (!unread && historyHeld !== historyNow) setHistoryHeld(historyNow);
    const showHistory = history !== undefined && (historyNow || (unread && historyHeld));
    const layout = args.setLayout ?? ((key: AllocationView["layout"]) => setView({ ...view, layout: key }));
    const layoutSeg = (name: string) => <Seg label="Layout" scope="allocation" name={name} items={layouts} active={view.layout} onPick={layout} />;
    const periodSeg = (name: string) => <Seg label="Period" scope="allocation" name={name} items={periods} active={period} onPick={next => args.period?.pick(next)} />;
    // The focus's words, and whether it shows: on a board of one day's while its links are drawn, on a board of panels in every layout.
    const given = args.focus;
    const focus = given === undefined || "meta" in given ? given : { name: given.resource.label, meta: loadMeta(given) };
    const focused = focus !== undefined && (timeline || (given !== undefined && "meta" in given));
    // The Elara eye (#1409) and its entry: at the row's floor the eye goes into the View, which lists it in its place
    // (ruled 27 Oct 2026, "Into the View menu"); an eye with no entry keeps to the row.
    const eye = args.optimise !== undefined && args.optimiseEntry !== undefined ? { item: args.optimise, entry: args.optimiseEntry } : undefined;
    // The narrowest frame's one popover: the layout, the focus, the issues and Publish beside the date (A1) — and, at the row's
    // floor, the eye's entry beside the issues. The focus's chip comes with them, so its Show all stays reachable on a phone,
    // where no Esc is (A13, A78).
    const controls = (withEye: boolean) => <Box css={styles.controls}>
        {search?.forms[0]}
        {switches && layoutSeg("compact-layout")}
        {picksPeriod && periodSeg("compact-period")}
        {focused && focusChip(false)}
        {value.inspector && summary.count > 0 && <Button size="xs" variant="ghost" onClick={args.onIssues}>{summary.label}</Button>}
        {withEye && eye?.entry}
        {heldPublish && <Button size="xs" variant="solid" disabled={!canPublish} loading={args.publishing} aria-label="Publish" aria-busy={args.publishing ? true : undefined}
            onClick={() => commands.publish()}>Publish</Button>}
    </Box>;
    const menu = <ChipMenu label="View" icon={faCalendarDay} onSelect={key => {
        const picked = periods.find(item => item.key === key);
        if (key === "table" || key === "timeline") layout(key);
        else if (picked !== undefined) args.period?.pick(picked.key);
        else if (key === "previous") args.step(-1); else if (key === "next") args.step(1);
        else if (key === "issues") args.onIssues(); else if (key === "publish" && canPublish) commands.publish();
    }}>
        {switches && <>{layouts.map(item => <ChakraMenu.Item key={item.key} value={item.key}>{item.label}</ChakraMenu.Item>)}<ChakraMenu.Separator /></>}
        {picksPeriod && <>{periods.map(item => <ChakraMenu.Item key={item.key} value={item.key}>{item.label}</ChakraMenu.Item>)}<ChakraMenu.Separator /></>}
        <ChakraMenu.Item value="previous">{`Previous ${period}`}</ChakraMenu.Item><ChakraMenu.Item value="next">{`Next ${period}`}</ChakraMenu.Item>
        {value.inspector && summary.count > 0 && <ChakraMenu.Item value="issues">{summary.label}</ChakraMenu.Item>}
        {heldPublish && <><ChakraMenu.Separator /><ChakraMenu.Item value="publish" disabled={!canPublish}>Publish</ChakraMenu.Item></>}
    </ChipMenu>;
    /** What a resource takes that day: `3 bookings · 31 m³`, `· hidden by Filters` when a choice narrows its row out, and `· not on this page` when the page's scope does not hold it (#1621) — no filter hides it. */
    function loadMeta({ load, hidden }: { load: Load; hidden: HiddenWhy | undefined }): string {
        const unit = value.booking.unit.type === "some" ? value.booking.unit.value : "";
        const why = hidden === "filters" ? " · hidden by Filters" : hidden === "page" ? ` · ${notOnPageText([])}` : "";
        return `${counted(Number(load.bookings), value.labels.booking)} · ${allocationWords().quantity(load.fill, unit)}${why}`;
    }
    // The focus chip (A13, A81): `K-203 · 3 bookings · 31 m³`; × or Esc clears it.
    function focusChip(compact: boolean) {
        if (focus === undefined) return null;
        return <chakra.span css={chip({ tone: "brand" })} title={`The focus: ${timeline ? "its links are drawn" : "what shares it is marked"} · Esc returns to all`} data-allocation-focus=""
            aria-label={`Focus ${focus.name}, ${focus.meta}`}>
            <span data-chip-icon=""><FontAwesomeIcon icon={faLink} /></span>
            {!compact && <><span>{focus.name}</span><span data-chip-meta="">{focus.meta}</span></>}
            <chakra.button type="button" css={styles.focusClear} aria-label="Show all" title="Show all · Esc" onClick={args.onClearFocus}><FontAwesomeIcon icon={faXmark} /></chakra.button>
        </chakra.span>;
    }
    // The picker's marks: each day's status, its period's — and, publishing a week at a time (#1550), each week's too, the
    // picker's weeks starting where the board's do.
    const marker = (date: Date) => { const held = args.picker.get(date); return <PickerDot styles={styles} mark={held === undefined ? "empty" : held.type === "other" ? "draft" : held.type} />; };
    const weekly = byWeek(value);
    const legend = <PickerLegend styles={styles} scope="allocation" />;
    const navigation = (compact = false, combined = false, withEye = false) => <TimeNavigator scope="allocation" date={view.date} period={period}
        sunday={value.settings.weekStart.type === "sunday"} onChange={date => setView({ ...view, date })} compact={compact} label={combined ? "View" : "Choose plan day"}
        initialPanel="day" onWeeks={args.onPickerWeeks} legend={legend} dayMarker={marker} {...(weekly ? { weekMarker: marker } : {})}
        controls={combined ? controls(withEye) : undefined} />;
    return [
        ...rail,
        // With neither switch, nothing folds into the View, so no View to fold to.
        switches && { key: "allocation.layout", side: "start", rank: HOST_RANK + 1, bundle: "allocation.view", forms: [layoutSeg("layout"), null] },
        picksPeriod && { key: "allocation.period", side: "start", rank: HOST_RANK + 1, bundle: "allocation.view", forms: [periodSeg("period"), null] },
        (switches || picksPeriod) && { key: "allocation.view", side: "start", rank: [HOST_RANK + 1, HOST_RANK + 6], bundle: ["allocation.view", "allocation.controls"], forms: [null, menu, null] },
        // The day's navigation: compact, then the View holding the date and the controls; and, with an eye, at the row's
        // floor the View holding its entry too, in the step that takes the eye from the row (a rung of the floor).
        { key: "allocation.navigation", side: "start", rank: [HOST_RANK + 4, HOST_RANK + 6, OPTIMISE_RANK], bundle: [undefined, "allocation.controls", EYE_INTO_VIEW],
            forms: [navigation(), navigation(true), navigation(true, true), ...(eye === undefined ? [] : [navigation(true, true, true)])] },
        // Its icon, then — in the narrowest frame — into the View's popover with the controls (A1): a chip that cannot fold would run the row
        // past its end at 294px.
        focused && { key: "allocation.focus", side: "start", rank: [HOST_RANK + 2, HOST_RANK + 6], bundle: [undefined, "allocation.controls"],
            forms: [focusChip(false), focusChip(true), null] },
        // The status, the issues and Publish keep their slots from cold load, whatever the day's read (#1398, CL1): a read
        // landing never shifts the toolbar nor folds it again. Unread, the status and the issues are placeholders.
        status !== undefined && { key: "allocation.status", side: "start", rank: HOST_RANK, forms: [<Box css={styles.widestSlot}>
            <StatusWords styles={styles} status={status} />
            {unread
                ? <Box css={[styles.status, styles.heldSlot]} data-allocation-status="" data-pending="" title="Plan status">
                    <PlaceholderShape kind="enum" index={0} /></Box>
                : <Box css={styles.status} data-tone={args.published && !args.publishing ? "success" : "neutral"} data-allocation-status="" title="Plan status">{status}</Box>}
        </Box>, null] },
        // The issues' slot is as wide as a count of two figures, at any count or none (#1595).
        value.inspector && { key: "allocation.issues", side: "end", rank: HOST_RANK + 3, forms: [<Box css={styles.widestSlot} data-end="">
            <chakra.span css={chip({ tone: "warn" })} data-widest-word={plural(99, "issue")} aria-hidden="true"><FontAwesomeIcon icon={faTriangleExclamation} /></chakra.span>
            {unread
                ? <Box css={styles.heldSlot} data-allocation-issues="" data-pending=""><PlaceholderShape kind="count" index={0} /></Box>
                : summary.count > 0 ? <chakra.button type="button" css={[chip({ tone: "warn" }), coarseHitArea({ position: true })]} onClick={args.onIssues}
                    aria-label={summary.aria} title={summary.tip} data-allocation-issues="" data-opn={args.issuesFlash === true ? "" : undefined}>
                    <FontAwesomeIcon icon={faTriangleExclamation} /><span data-chip-label="">{summary.label}</span>
                </chakra.button>
                    : <Box css={styles.heldSlot} data-allocation-issues="" aria-hidden="true" />}
        </Box>, null] },
        search !== undefined && { ...search, forms: [...search.forms, null], rank: [SEARCH_BOX_RANK, HOST_RANK + 6], bundle: [undefined, "allocation.controls"] },
        // The Elara eye (#1409), immediately before the history item, whose actions a run out locks (R2): in the row at every
        // width the ladder and the rail's caret leave it room, and else the View's entry, never out of the toolbar.
        eye === undefined ? args.optimise : { ...eye.item, forms: [...eye.item.forms, null], rank: OPTIMISE_RANK, bundle: EYE_INTO_VIEW },
        showHistory && historyToolbarItem({ session: history, words, editing: false, onIssue: args.onIssue, onConflict: args.onConflict, where: args.where, onAction: args.onAction, locked: args.locked === true }),
        // As tall as every control in the row (`sm`, 28px, ruled 23 Oct 2026), its slot held while the day can't publish, and
        // its spinner while it publishes, until every record reads back as saved (#1573) — named as it is, `aria-busy`: the
        // spinner hides its words.
        heldPublish && { key: "allocation.publish", side: "end", rank: HOST_RANK + 5, forms: [<Button size="sm" variant="solid" disabled={!canPublish} loading={args.publishing}
            aria-label="Publish" aria-busy={args.publishing ? true : undefined} onClick={() => commands.publish()}>Publish</Button>, null] },
    ];
}

/** The days of the picker's open month, from the weeks it shows. */
export function pickerDays(weeks: readonly Date[]): Date[] {
    return weeks.flatMap(week => Array.from({ length: 7 }, (_, i) => new Date(week.getTime() + i * DAY)));
}
