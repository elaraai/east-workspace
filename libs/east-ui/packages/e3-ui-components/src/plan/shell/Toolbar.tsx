/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's toolbar items (#1193, `Plan Builder Spec.md` §7.1) — every
 * control the Plan draws outside its canvas, as items of its frame's one
 * toolbar (`BuilderFrame`'s), in this order: the rail of its one
 * `Slice.bindRecords` (#1344) — each source's field chips, the presets over
 * them — Colour by, where the app lists ways to colour its events
 * (east-workspace#2172) — the key search, Expand/Collapse all, the shared date navigator or a
 * number axis's range, the resolution, the diagnostics; then, at the row's
 * end, the rail's summary, counting each source, the overlaps chip and the
 * history item. The fold toggle acts on every parent, including nested rows,
 * and keeps the same per-row state as the disclosure buttons. There is no
 * Series button: the library's Series tab holds the series (#1195). What the
 * fold toggle leaves stands (#1777): every parent read later arrives so, and
 * the toggle says Expand all only when every collapsible parent is folded
 * (#1817). Where parents nest two or more levels deep the toggle is a stepper
 * in its place: Fold a level, the name of the level the canvas is open down
 * to — a chip whose menu goes straight to any level — and Open a level; what
 * it leaves stands as the toggle's does, by each parent's depth. The stepper
 * stays while the view holds no parent — over rows not read, a far scroll's —
 * its levels known by the windows that showed them (#1853); the toggle draws
 * only with a parent held. The
 * overlaps chip (#1198, PB52) counts the pairs of events that overlap in the
 * window; a click selects the first pair, earliest first, and brings it into
 * view.
 *
 * The window is the sources' one range: every source holding it is out of the
 * rail on a time axis, its range the date navigator's — the leading source's
 * range editor its Range panel; on a number axis the leading source's range
 * stays a chip, and the others follow it. The canvas's rows' sources hold no
 * window (#1344): a date field there stays a chip of the rail, and a slice
 * with no source holding the window keeps the navigator, which steps the
 * canvas's own.
 *
 * They fold on one ladder (#952): the rail first, its summary folding after
 * every step of it — then the Plan's own items (the user's decision,
 * 2026-09-27): the date navigator's label shortens and the overlaps chip keeps
 * its glyph and its count — words give way before a control does — then the
 * resolution segment folds into a one-chip menu, then the fold toggle keeps
 * only its icon. On a row narrower still the key search folds into its icon,
 * which opens the box in a popover (#1193): with that, a phone's row holds
 * every item. The date navigator's arrows go only then (#1740, agreed 24 Nov
 * 2026): they step the window a screenful, the control a viewer reaches for
 * most, so they are the last of the Plan's own the row gives up. The history
 * item folds last, to its buttons. Before that last step, a time-axis Plan
 * folds its group and resolution controls into the shared date navigator's
 * View, and its overlaps chip with them, one move, as Calendar and Roster fold
 * theirs (#1344: a phone's row has room for the rail's icon, the View and the
 * history item, and no more). Nothing wraps or goes to a second row.
 *
 * The level stepper takes only the room the toggle had, so nothing else in the
 * row folds sooner beside it than beside the toggle (ruled 2 Dec 2026: what is
 * there does not break): its whole form gives way before every other step, the
 * rail's included, to its two buttons, which are no wider than the toggle's
 * words and stand where they stood; where the toggle keeps only its icon, the
 * stepper is that icon — Expand all or Collapse all — so a row short of room
 * is what it was; and the date navigator's View, which it folds into at the
 * toggle's step, holds it whole.
 */

import { useCallback, useMemo } from "react";
import { Box, Button, chakra, useRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { StringType, equalFor } from "@elaraai/east";
import { faAngleDown, faAngleUp, faAnglesDown, faAnglesUp, faArrowPointer, faLink, faTriangleExclamation, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { HOST_RANK, coarseHitArea, useRecordSlicesToolbarItems, type SliceRangeBounds } from "@elaraai/east-ui-components/internal";
import { type ToolbarItem, historyToolbarItem, useKeySearchToolbarItem } from "@elaraai/east-ui-components";
import { usePlanDispatch } from "../context.js";
import { usePlanController, usePlanSelector } from "../controller/react.js";
import { usePlanWords } from "../words.js";
import { PlanDiagnosticChips, hasDiagnostics } from "./Diagnostics.js";
import type { PlanChrome } from "../root/chrome.js";
import type { PlanOverlaps } from "../frame/counts.js";
import { Seg, SegMenu } from "../../shared/schedule/segments.js";
export { Seg, SegMenu } from "../../shared/schedule/segments.js";
import { PlanTimeNavigator } from "./TimeNavigator.js";
import { usePlanCountWithin } from "./within.js";
import { scheduleEventKey } from "../../shared/schedule/overlaps.js";
import { SEARCH_BOX_RANK } from "../../shared/schedule/search-rank.js";
import { isPlanRowsFind } from "../find.js";
import { PLAN_TOOLS, type PlanTool } from "../links/connect.js";

/** The Plan's own fold ranks, after every step of the rail's (#952): the date
 *  navigator's label shortens and the overlaps chip keeps its glyph and its
 *  count, the resolution then the fold toggle shorten, the key search folds
 *  into its icon, and only then do the date navigator's arrows go (#1740). The
 *  history item's step (`DEFAULT_RANK`) comes after all of them. The level
 *  stepper's whole form gives way before any of them. */
const PLAN_RANK = {
    // Below every other step of the row: the rail's first (`RAIL_RANK.chips`, 0) and a key search's box over the rows'
    // own record (`SEARCH_BOX_RANK`, -1).
    levels: SEARCH_BOX_RANK - 1,
    overlapsShort: HOST_RANK,
    resolution: HOST_RANK + 1,
    grain: HOST_RANK + 2,
    tools: HOST_RANK + 3,
    seek: HOST_RANK + 4,
    time: HOST_RANK,
    arrows: HOST_RANK + 5,
    controls: HOST_RANK + 6,
} as const;

const stringEqual = equalFor(StringType);

/** Each tool's icon, Font Awesome's solid: the Schematic's for the same tools. */
const TOOL_ICONS: { readonly [T in PlanTool]: IconDefinition } = { select: faArrowPointer, connect: faLink };

/** How many levels of parents are open, and the name of each level the canvas can be open down to, as its rows' series gives it (`PlanController.levelNames`). */
interface PlanLevelsShown {
    readonly open: number;
    readonly names: readonly (string | undefined)[];
}

/** Whether two readings of the levels say the same. */
const sameLevels = (a: PlanLevelsShown, b: PlanLevelsShown): boolean => a.open === b.open && a.names.length === b.names.length
    && a.names.every((name, i) => {
        const other = b.names[i];
        return name === undefined || other === undefined ? name === other : stringEqual(name, other);
    });

/** No items: a Plan with no window draws none. */
const NO_ITEMS: ReadonlyArray<ToolbarItem | false | undefined> = [];


/** Props of {@link OverlapsChip}. */
interface OverlapsChipProps {
    /** How many pairs overlap. */
    readonly n: number;
    /** Only its glyph and its count: the form a row short of room keeps. */
    readonly short: boolean;
    /** Selects the first pair and brings it into view. */
    readonly onSelect: () => void;
}

/**
 * The overlaps chip (#1198, PB52): the warn chip with its glyph and the pairs
 * it counts — `3 overlaps`, or `3` on a row short of room — whose click
 * selects the first pair. A 44px target on a coarse pointer, by its halo (#346).
 */
function OverlapsChip({ n, short, onSelect }: OverlapsChipProps) {
    const chip = useRecipe({ key: "chip" });
    const words = usePlanWords();
    const count = words.number(n);
    return (
        <chakra.button type="button" css={[chip({ tone: "warn" }), coarseHitArea({ position: true })]}
            data-plan-overlaps={short ? "short" : ""} aria-label={words.m.overlapsLabel({ n, count })} onClick={onSelect}>
            <Box as="span" data-chip-icon="" aria-hidden="true"><FontAwesomeIcon icon={faTriangleExclamation} /></Box>
            {short ? words.m.overlapsShort({ n, count }) : words.m.overlaps({ n, count })}
        </chakra.button>
    );
}

/**
 * The Plan's toolbar items, in §7.1's order and on its fold ladder (see the
 * module docs) — for its frame's one toolbar. Read inside the canvas's
 * contexts (`PlanCanvasParts.provide`): the segments dispatch to the canvas's
 * controller. Each item is made again only as what it shows moves, and the
 * list with them (#1398, CL9): the frame is drawn again as each window lands,
 * and a toolbar handed the same items draws and measures nothing again.
 *
 * @param chrome - What the canvas's chrome is drawn from; `undefined` with no window
 * @param overlaps - The overlaps among the window's events (#1198): the chip shows while there is a pair; `undefined` for a Plan without event kinds
 * @param colorBy - Colour by's item (east-workspace#2172), straight after the filters; `undefined` for a Plan whose app lists no colourings
 * @returns The items, a falsy entry for each the Plan has no use for — none with no window
 */
export function usePlanToolbarItems(
    chrome: PlanChrome | undefined, overlaps?: PlanOverlaps | undefined, colorBy?: ToolbarItem | undefined,
): ReadonlyArray<ToolbarItem | false | undefined> {
    const dispatch = usePlanDispatch();
    const controller = usePlanController();
    const folded = usePlanSelector(() => {
        const keys = controller.groupKeys();
        return keys.length === 0 ? undefined : controller.allGroupsFolded(keys);
    });
    // The stepper's levels: how many are open, and what names each level the canvas can be open down to — one more than
    // the depths its parents are at, so three or more where they nest two or more levels deep.
    const levels = usePlanSelector(() => ({ open: controller.openLevels(), names: controller.levelNames() }), sameLevels);
    const stepped = levels.names.length >= 3;
    const words = usePlanWords();
    const slices = chrome?.slices;
    const affordances = chrome?.affordances;
    const search = chrome?.search;
    const resolutions = chrome?.resolutions;
    const windowParts = chrome?.windowParts;
    // The configured resolutions, in the app's words.
    const resolutionItems = useMemo(
        () => (resolutions ?? []).map((r) => ({ key: r, label: words.m.resolutionName({ resolution: r }) })),
        [resolutions, words]);
    // The window is the date navigator's on a time axis (#1344): every source's range leaves the rail, and the
    // leading source's range editor is the navigator's Range panel. On a number axis the leading source's range
    // stays a chip, and the others follow it. With no source holding the window, the navigator steps the canvas's own.
    const periodMode = chrome?.periodMode;
    const timeNavigation = chrome?.scale.kind === "time"
        && (periodMode !== undefined || affordances?.includes("range") === true || affordances?.includes("fields") === true);
    const excludeFields = useMemo(() => (windowParts ?? []).flatMap(({ source, part }, i) =>
        (i > 0 || timeNavigation) && part.config.range.type === "some" ? [`${source}.${part.config.range.value}`] : []),
    [windowParts, timeNavigation]);
    // While a choice narrows the rows (#1710), each source holding the window says what its count is within — `154,856
    // events in these dates` — in place of `of` its total (`within.ts`).
    const countWithin = usePlanCountWithin(chrome);
    const within = useMemo(() => (countWithin === undefined || windowParts === undefined || windowParts.length === 0 ? undefined
        : Object.fromEntries(windowParts.map(({ source }) => [source, countWithin]))), [countWithin, windowParts]);
    const axisBounds = chrome?.scale.bounds;
    const rangeBounds = useMemo(() => {
        if (axisBounds === undefined || windowParts === undefined || windowParts.length === 0) return undefined;
        const out: Record<string, SliceRangeBounds> = {};
        for (const { source, part } of windowParts) {
            if (part.config.range.type === "some") out[`${source}.${part.config.range.value}`] = axisBounds;
        }
        return Object.keys(out).length > 0 ? out : undefined;
    }, [axisBounds, windowParts]);
    const rail = useRecordSlicesToolbarItems(slices?.slice, {
        excludeFields,
        ...(rangeBounds === undefined ? {} : { rangeBounds }),
        ...(within === undefined ? {} : { within }),
        ...(chrome === undefined ? {} : { nouns: chrome.nouns }),
        ...(affordances === undefined ? {} : { affordances: affordances.filter((kind) => kind !== "resolution") }),
        ...(slices?.persist.type === "some" ? { persist: slices.persist.value.type } : {}),
    });
    // The key search over a seekable source: its box, or its icon on a row short of room.
    // Over the record of the source the canvas pages (#1513) it is the first thing the row folds, as a period builder's is:
    // the box came to a row its rail, its dates and its zoom already fill, and they stay live.
    const findsRows = isPlanRowsFind(search);
    const seekRank = findsRows ? SEARCH_BOX_RANK : PLAN_RANK.seek;
    const seek = useKeySearchToolbarItem(search, { rank: seekRank, label: words.m.keySearch() });

    // What the Plan's own items are drawn from: the chrome's facts each reads, never the chrome, which is new each render.
    const drawn = chrome !== undefined;
    const scale = chrome?.scale;
    const lead = chrome?.lead;
    const moveWindow = chrome?.moveWindow;
    const knownTime = chrome?.knownTime;
    const styles = chrome?.styles;
    const diagnostics = chrome?.diagnostics;
    const history = chrome?.history;
    const selectEvents = chrome?.selectEvents;
    const tools = chrome?.tools;
    const optimiseItem = chrome?.optimise?.toolbarItem;
    const resolution = periodMode !== undefined ? periodMode.active : (scale?.resolution ?? "");
    // A period pressed moves the window: in resolution mode requires a slice; in `Plan.axis.period` mode moves the canvas's period directly.
    const showResolution = (slices !== undefined || periodMode !== undefined) && resolutionItems.length > 0;
    const pickResolution = useCallback((r: string) => dispatch({ t: "resolution.set", resolution: r }), [dispatch]);
    // The overlapping pairs, which the toolbar's chip counts (#1198), and the first, earliest first — what its click
    // selects (PB52), by its events' keys.
    const pairs = overlaps?.pairs.length ?? 0;
    const first = overlaps?.pairs[0];
    const firstKey = first === undefined ? undefined : scheduleEventKey(first.first);
    const secondKey = first === undefined ? undefined : scheduleEventKey(first.second);
    const selectFirst = useCallback(() => {
        if (firstKey !== undefined && secondKey !== undefined) selectEvents?.([firstKey, secondKey]);
    }, [firstKey, secondKey, selectEvents]);
    // Every parent folded, as the toggle says it — or, where the view holds none, over rows not read, as the levels do:
    // none open. Only the stepper draws then, by its icon form.
    const closed = folded ?? levels.open === 0;
    const foldToggle = useCallback((compact = false) => <Button size="xs" variant="ghost" data-plan-fold-all=""
        aria-label={closed ? words.m.expandAll() : words.m.collapseAll()} title={closed ? words.m.expandAll() : words.m.collapseAll()}
        onClick={() => controller.setGroupsCollapsed(!closed)}>
        <FontAwesomeIcon icon={closed ? faAnglesDown : faAnglesUp} />
        {!compact && (closed ? words.m.expandAll() : words.m.collapseAll())}
    </Button>, [closed, words, controller]);
    // The stepper's menu: each level the canvas can be open down to, by the name of the rows it shows — their series'
    // title: `Halls` with every parent folded, `Lines` with the halls open. A level no one series names says where it
    // is: the first every parent folded, the last every parent open, one between them its number. So does a level whose
    // name another entry would read too — a series nesting under itself names every level alike — until no two read alike.
    const levelItems = useMemo(() => {
        const last = levels.names.length - 1;
        const where = (i: number) => (i === 0 ? words.m.levelsFolded() : i === last ? words.m.levelsOpen()
            : words.m.levelName({ n: i + 1, count: words.number(i + 1) }));
        const names = [...levels.names];
        for (let again = true; again;) {
            const labels = names.map((name, i) => name ?? where(i));
            again = false;
            names.forEach((name, i) => {
                if (name === undefined || !labels.some((label, j) => j !== i && stringEqual(label, name))) return;
                names[i] = undefined;
                again = true;
            });
        }
        return names.map((name, i) => ({ key: String(i), label: name ?? where(i) }));
    }, [levels, words]);
    // Fold a level, or open one: off — still focusable, as the shared buttons are — where there is none to fold or open.
    const levelButton = useCallback((fold: boolean) => {
        const off = fold ? levels.open === 0 : levels.open >= levels.names.length - 1;
        const label = fold ? words.m.foldLevel() : words.m.openLevel();
        return <Button size="xs" variant="ghost" data-plan-fold-level={fold ? "in" : "out"} aria-label={label} title={label}
            aria-disabled={off ? true : undefined} onClick={off ? undefined : () => controller.setOpenLevels(levels.open + (fold ? -1 : 1))}>
            <FontAwesomeIcon icon={fold ? faAngleUp : faAngleDown} />
        </Button>;
    }, [levels, words, controller]);
    const levelStepper = useCallback((compact = false) => <Box css={styles?.foldLevels} data-plan-fold-levels="">
        {levelButton(true)}
        {!compact && <SegMenu label={words.m.levelsLabel()} name="levels" items={levelItems} active={String(levels.open)}
            onPick={(key) => controller.setOpenLevels(Number(key))} />}
        {levelButton(false)}
    </Box>, [levelButton, levelItems, levels, words, controller, styles]);
    // The tools (#1541, U10), while a link kind is editable: Select and Connect, one strip, as the Schematic's are — its
    // words first, then its icons alone — and Connect's menu of the kind it draws while several are editable. Picking a
    // kind holds Connect.
    const toolStrip = useCallback((iconsOnly: boolean, fullWidth = false) => {
        if (tools === undefined) return null;
        const held = tools.held.link;
        const kind = (held === undefined ? undefined : tools.links.find((link) => stringEqual(link.key, held)))?.name ?? "";
        const items = PLAN_TOOLS.map((tool) => ({ key: tool, label: words.m.toolName({ tool }), hint: words.m.toolHint({ tool, kind }), icon: TOOL_ICONS[tool] }));
        return <Seg label={words.m.toolsLabel()} name="tools" items={items} active={tools.held.tool} iconsOnly={iconsOnly} fullWidth={fullWidth}
            onPick={(tool) => tools.pick({ tool, link: tools.held.link })} />;
    }, [tools, words]);
    const linkMenu = useCallback((fullWidth = false) => {
        if (tools === undefined || tools.links.length < 2) return null;
        const items = tools.links.map((link) => ({ key: link.key, label: link.name }));
        const pick = (link: string) => tools.pick({ tool: "connect", link });
        return fullWidth
            ? <Seg label={words.m.connectDraws()} name="link" items={items} active={tools.held.link ?? ""} fullWidth onPick={pick} />
            : <SegMenu label={words.m.connectDraws()} name="link" items={items} active={tools.held.link ?? ""} onPick={pick} />;
    }, [tools, words]);
    // The stepper takes only the room the toggle had, so every other item stands as it did beside the toggle: its whole
    // form gives way first of all; its two buttons, no wider than the toggle's words, stand where they stood; and where
    // the toggle kept only its icon the stepper is that icon, Expand all or Collapse all. On a time axis its last step
    // folds it into the date navigator's View, as the toggle's does, and the View holds the stepper whole.
    // The stepper stays while the view holds no parent — over rows not read, a far scroll's — where its levels are known
    // still by the windows that showed them; the toggle, which acts on the parents held, draws only with one.
    const groupsItem = useMemo((): ToolbarItem | undefined => {
        if (!drawn || (folded === undefined && !stepped)) return undefined;
        const inView = timeNavigation ? [null] : [];
        return stepped ? {
            key: "groups", rank: [PLAN_RANK.levels, PLAN_RANK.grain, PLAN_RANK.controls],
            bundle: [undefined, undefined, "plan.controls"],
            // The stepper's chip says another level's name as one opens: its widths are measured again.
            version: levelItems[levels.open]?.label,
            forms: [levelStepper(), levelStepper(true), foldToggle(true), ...inView],
        } : {
            key: "groups", rank: [PLAN_RANK.grain, PLAN_RANK.controls],
            bundle: [undefined, "plan.controls"],
            forms: [foldToggle(), foldToggle(true), ...inView],
        };
    }, [drawn, folded, foldToggle, stepped, levels, levelItems, levelStepper, timeNavigation]);
    const timeItem = useMemo((): ToolbarItem | undefined => {
        if (!timeNavigation || scale === undefined || windowParts === undefined || moveWindow === undefined || knownTime === undefined) return undefined;
        const window = { scale, windowParts, lead, moveWindow, knownTime, periodMode };
        const compactControls = <>
            {(folded !== undefined || stepped) && (stepped ? levelStepper() : foldToggle())}
            {showResolution && <Seg label={words.m.resolutionLabel()} name="compact-resolution" items={resolutionItems}
                active={resolution} onPick={pickResolution} fullWidth />}
            {toolStrip(true, true)}
            {linkMenu(true)}
            {pairs > 0 && <OverlapsChip n={pairs} short={false} onSelect={selectFirst} />}
        </>;
        // Its label shortens first and its arrows stay: they go after every other control of the Plan's has folded, the
        // step before all of them fold into its View.
        return {
            key: "time-navigation", rank: [PLAN_RANK.time, PLAN_RANK.arrows, PLAN_RANK.controls],
            bundle: [undefined, undefined, "plan.controls"],
            version: resolution,
            forms: [<PlanTimeNavigator {...window} />, <PlanTimeNavigator {...window} shortLabel />, <PlanTimeNavigator {...window} compact />,
                <PlanTimeNavigator {...window} compact controls={compactControls} />],
        };
    }, [timeNavigation, scale, windowParts, lead, moveWindow, knownTime, periodMode, folded, foldToggle, stepped, levelStepper, showResolution, words,
        resolutionItems, resolution, pickResolution, pairs, selectFirst, toolStrip, linkMenu]);
    // A period pressed sets the window's range (`window.preset`, #1740), and the columns' period follows it. A canvas
    // with no slice keeps the axis's stated window, where the effect runner drops a preset: no slice, no segment.
    const resolutionItem = useMemo((): ToolbarItem | undefined => (drawn && showResolution ? {
        key: "resolution",
        rank: [PLAN_RANK.resolution, PLAN_RANK.controls],
        bundle: [undefined, "plan.controls"],
        forms: [
            <Seg label={words.m.resolutionLabel()} name="resolution" items={resolutionItems} active={resolution}
                onPick={pickResolution} />,
            <SegMenu label={words.m.resolutionLabel()} name="resolution" items={resolutionItems} active={resolution}
                onPick={pickResolution} />,
            ...(timeNavigation ? [null] : []),
        ],
    } : undefined), [drawn, showResolution, words, resolutionItems, resolution, pickResolution, timeNavigation]);
    // What the tools' forms show moves with the tool held and the kinds offered: their widths are measured again.
    const toolsVersion = tools === undefined ? "" : `${tools.held.tool}|${tools.held.link ?? ""}|${tools.links.map((link) => link.key).join(",")}`;
    const toolsItem = useMemo((): ToolbarItem | undefined => (drawn && tools !== undefined ? {
        key: "tools",
        rank: [PLAN_RANK.tools, PLAN_RANK.controls],
        bundle: [undefined, "plan.controls"],
        version: toolsVersion,
        forms: [toolStrip(false), toolStrip(true), ...(timeNavigation ? [null] : [])],
    } : undefined), [drawn, tools, toolsVersion, toolStrip, timeNavigation]);
    const linkMenuItem = useMemo((): ToolbarItem | undefined => (drawn && tools !== undefined && tools.links.length > 1 ? {
        key: "tools-link",
        rank: PLAN_RANK.controls,
        bundle: "plan.controls",
        version: toolsVersion,
        forms: [linkMenu(), ...(timeNavigation ? [null] : [])],
    } : undefined), [drawn, tools, toolsVersion, linkMenu, timeNavigation]);
    const diagnosticsItem = useMemo((): ToolbarItem | undefined => (diagnostics !== undefined && styles !== undefined && hasDiagnostics(diagnostics)
        ? { key: "diagnostics", forms: [<PlanDiagnosticChips diagnostics={diagnostics} styles={styles} />] }
        : undefined), [diagnostics, styles]);
    // The row's end — the rail's summary rides with the rail, above — the overlaps, the history. The pairs of events
    // that overlap in the window (#1198, PB52): shown while there is one — short of room, its glyph and its count; on a
    // time axis with nothing left to fold, in the date navigator's View with the fold toggle and the resolution, one
    // move (#1344).
    const overlapsItem = useMemo((): ToolbarItem | undefined => (drawn && pairs > 0 ? {
        key: "overlaps",
        side: "end",
        rank: timeNavigation ? [PLAN_RANK.overlapsShort, PLAN_RANK.controls] : PLAN_RANK.overlapsShort,
        ...(timeNavigation ? { bundle: [undefined, "plan.controls"] } : {}),
        forms: [
            <OverlapsChip n={pairs} short={false} onSelect={selectFirst} />,
            <OverlapsChip n={pairs} short onSelect={selectFirst} />,
            ...(timeNavigation ? [null] : []),
        ],
    } : undefined), [drawn, pairs, selectFirst, timeNavigation]);
    // The history item: what the session has to say beyond its buttons is its banners', under the toolbar.
    const historyItem = useMemo(() => (history === undefined ? undefined : historyToolbarItem(history)), [history]);
    return useMemo(() => (drawn ? [
        ...rail,
        colorBy,
        seek,
        groupsItem,
        timeItem,
        resolutionItem,
        toolsItem,
        linkMenuItem,
        diagnosticsItem,
        overlapsItem,
        // The Elara eye (#1409): the app's optimiser's item, immediately before the history item.
        optimiseItem,
        historyItem,
    ] : NO_ITEMS), [drawn, rail, colorBy, seek, groupsItem, timeItem, resolutionItem, toolsItem, linkMenuItem, diagnosticsItem, overlapsItem, optimiseItem, historyItem]);
}
