/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { Fragment, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Box as ChakraBox, chakra, Menu as ChakraMenu, VisuallyHidden, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { library, type IconName } from "@fortawesome/fontawesome-svg-core";
import { fas, faAnglesLeft, faAnglesRight, faAnglesUp, faAnglesDown, faChevronDown } from "@fortawesome/free-solid-svg-icons";
import { equivalentFor, type ValueTypeOf } from "@elaraai/east";
import { Dock } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";
import { EastChakraComponent } from "../../component";
import { usePersistedState } from "../../hooks/usePersistedState";
import { useMeasureAgain } from "../../hooks/useMeasureAgain.js";
import { kept, keptFlag, keptRead } from "../../platform/kept.js";
import { fitTabs, type TabRowMeasure } from "./fold.js";
import { useFormatters } from "../../format/index.js";
import { FrameDrawer } from "../builder-frame/drawer-context.js";
import { FrameMenuLayer } from "../builder-frame/frame-layer.js";
import { pressedOwnRoom } from "../../pointer/own-room.js";
import { DockTab, type DockTabOpen } from "./tab-context.js";
import { DockWhole, type DockWholeStep } from "./whole-context.js";

/** The open tab, as storage keeps it. */
const readDockTab = keptRead.record<{ key: string | undefined }>({ key: keptRead.optional(keptRead.string) });

// The rail's `icon` is a dynamic Font Awesome name (e.g. "book"); register
// the free-solid set so it resolves by name (idempotent — safe if already added).
library.add(fas);

const dockEqual = equivalentFor(Dock.Types.Dock);

/** East Dock value type. */
export type DockValue = ValueTypeOf<typeof Dock.Types.Dock>;

export interface EastChakraDockProps {
    value: DockValue;
    storageKey: string;
}

/**
 * Renders an East UI Dock — an inline pane that collapses along an axis to a
 * compact icon rail and stays in the document flow (an ordinary flex child; it
 * never overlays, so a stacked drop-target is never covered). The pane is
 * {@link DockPane}'s; this renderer hands it the East value's bodies.
 */
export const EastChakraDock = memo(function EastChakraDock({ value, storageKey }: EastChakraDockProps) {
    const style = useMemo(() => getSomeorUndefined(value.style), [value.style]);
    const onCollapsedChange = useMemo(() => getSomeorUndefined(value.onCollapsedChange), [value.onCollapsedChange]);
    const tabs = useMemo(() => value.tabs.map((tab) => ({
        key: tab.key,
        label: tab.label,
        body: tab.body.map((child, i) => (
            <EastChakraComponent key={i} value={child} storageKey={`${storageKey}.tab.${tab.key}.${i}`} />
        )),
    })), [value.tabs, storageKey]);
    const body = useMemo(() => value.body.map((child, i) => (
        <EastChakraComponent key={i} value={child} storageKey={`${storageKey}.body.${i}`} />
    )), [value.body, storageKey]);
    return (
        <DockPane
            storageKey={storageKey}
            tabs={tabs}
            body={body}
            collapsed={getSomeorUndefined(value.collapsed)}
            defaultCollapsed={getSomeorUndefined(value.defaultCollapsed)}
            onCollapsedChange={onCollapsedChange}
            orientation={style ? getSomeorUndefined(style.orientation)?.type : undefined}
            side={style ? getSomeorUndefined(style.side)?.type : undefined}
            persist={style ? getSomeorUndefined(style.persist)?.type : undefined}
            surface={style ? getSomeorUndefined(style.surface)?.type : undefined}
            expandedSize={style ? getSomeorUndefined(style.expandedSize) : undefined}
            railSize={style ? getSomeorUndefined(style.railSize) : undefined}
            icon={style ? getSomeorUndefined(style.icon) : undefined}
            label={style ? getSomeorUndefined(style.label) : undefined}
            badge={style ? getSomeorUndefined(style.badge) : undefined}
            active={style ? getSomeorUndefined(style.active) : undefined}
            detail={style ? getSomeorUndefined(style.detail) : undefined}
            keepMounted={style ? getSomeorUndefined(style.keepMounted) : undefined}
            lazy={style ? getSomeorUndefined(style.lazy) : undefined}
            animated={style ? getSomeorUndefined(style.animated) : undefined}
        />
    );
}, (prev, next) => dockEqual(prev.value, next.value) && prev.storageKey === next.storageKey);

/** A mark on a collapsed pane's rail: a Font Awesome solid icon in a tone, and what it says (`Overdue event`). */
export interface DockRailMark {
    /** A Font Awesome solid icon name. */
    icon: string;
    /** What it says, for assistive technology and the tooltip. */
    label: string;
    tone: "warning" | "danger";
}

/** Props of {@link DockPane}. */
export interface DockPaneProps {
    /** Where the pane keeps its open tab, and its collapsed state when persisted. */
    storageKey: string;
    /**
     * The tabs, each with its body and, after its label, any count of what it holds; with none, `body` is the pane's
     * one body under its label. A tab's count `flash`es once a run of the app's optimiser lands that changed it
     * (#1409): the count is marked `data-opn`, which the run's landing flashes after its cascade.
     */
    tabs?: ReadonlyArray<{ key: string; label: string; count?: string | number | undefined; flash?: boolean | undefined; body: ReactNode }> | undefined;
    /** The body, when the pane has no tabs. */
    body?: ReactNode;
    /** Whether it collapses at all: `false`, it never collapses — no rail, and no collapse control. `true` by default. */
    collapsible?: boolean | undefined;
    /** Collapsed, driven by the host; omitted, the pane keeps its own state. */
    collapsed?: boolean | undefined;
    /** Collapsed at first, when the pane keeps its own state. */
    defaultCollapsed?: boolean | undefined;
    /** Told each time the pane collapses or expands. */
    onCollapsedChange?: ((collapsed: boolean) => unknown) | undefined;
    /** The open tab's key, driven by the host; omitted, the pane keeps its own, persisted by its storage key. */
    tab?: string | undefined;
    /** Told each time a tab is opened from the pane — a click, an arrow key, Home or End — with its key. */
    onTabChange?: ((key: string) => unknown) | undefined;
    /** The axis it collapses along; `horizontal` by default. */
    orientation?: "horizontal" | "vertical" | undefined;
    /** The edge it pins to; `start` by default. */
    side?: "start" | "end" | undefined;
    /** Where its own collapsed state persists; `none` by default. */
    persist?: "none" | "local" | "session" | undefined;
    /** `card` (its own frame, the default) or `shell` (a host's frame). */
    surface?: "card" | "shell" | undefined;
    /** Its size along the axis, expanded — a CSS length. */
    expandedSize?: string | undefined;
    /** Its size along the axis, collapsed to its rail — a CSS length. */
    railSize?: string | undefined;
    /** A Font Awesome solid icon name, on the rail. */
    icon?: string | undefined;
    /** Its name: the only tab without tabs, the rail's label, the control's words. */
    label?: string | undefined;
    /** A badge on the rail. Numeric counts use the shared compact formatter; their exact value remains accessible. */
    badge?: string | number | undefined;
    /** A mark on the rail after its badge: what the collapsed pane holds that needs a look (#1330) — an icon in a tone, and what it says. */
    mark?: DockRailMark | undefined;
    /** Whether the rail's tile and badge are the brand's — what the pane shows is live. */
    active?: boolean | undefined;
    /** A line on the rail under its label. */
    detail?: string | undefined;
    /**
     * What the pane lists on its rail, under its label (#2092): it takes the rest of the rail, and scrolls with no
     * scrollbar. A press on a control of its own is the control's; anywhere else on it expands the pane, as the rail does.
     */
    railBody?: ReactNode;
    /** Keep the body mounted while collapsed; `true` by default. */
    keepMounted?: boolean | undefined;
    /** Mount the body only once first expanded. */
    lazy?: boolean | undefined;
    /** Animate the size along the axis. */
    animated?: boolean | undefined;
    /**
     * Whether a press on the open tab collapses the pane, as one on the row's own room does (#2093): for a pane whose one tab
     * is its name, where the whole row reads as its head. `false` by default: a tab's press opens the tab.
     */
    tabCollapses?: boolean | undefined;
    /**
     * Whether, open, the pane is taken to its host's whole body — `BuilderFrame`'s `whole`, driven by the host (a hand
     * test, 8 Dec 2026). Its collapse then steps it back to its width, as a press on its row's own room does.
     */
    whole?: boolean | undefined;
    /**
     * Told as the viewer takes the pane to its host's whole body, or back to its width. Given, the open pane offers the
     * step: its expand control stays beside its collapse, pointing away from its edge as the rail's does; and, taken there,
     * what it holds steps it back through {@link DockWhole} — a part that sends the viewer to what the pane covers.
     */
    onWholeChange?: ((whole: boolean) => unknown) | undefined;
    /**
     * While given, what the open pane shows in its bodies' place: its host's placeholder while the pane's geometry moves
     * (`BuilderFrame`'s, a hand test, 8 Dec 2026). The open body stays mounted with no height of its own and is laid out
     * not at all (`data-dock-settling`, `content-visibility: hidden`) — what it holds keeps, and nothing in it hears its
     * width move until the placeholder goes.
     */
    settling?: ReactNode;
}

/**
 * The Dock's pane as React — an inline pane that collapses along an axis to a
 * compact icon rail and stays in the document flow; the Dock's renderer, and
 * the pane a host renderer holds its own React in.
 *
 * Expanded, the pane's one row is its tab row — its tabs, each with any count
 * after its label, or its label as the only tab — with the collapse control
 * where the rail's expand control stands, so it never moves as the pane
 * collapses or expands: at the row's start on a sidebar pinned to the start,
 * else at its end. A row narrower than its tabs folds them (#1210), as the
 * Sheet's view tabs fold (#952): the counts leave the row first, kept in each
 * tab's name; then the trailing tabs fold into a `+n` menu after the last
 * that fits, the open tab always on the row, so no tab runs under the collapse
 * control. The row measures its tabs drawn whole, before it paints, again as
 * its room or its tabs change or fonts arrive ({@link fitTabs}); meanwhile the
 * `+n` menu keeps its fold, so a measure never closes it (#1235). Collapsed,
 * the rail holds the expand control on its bar — atop a sidebar's rail, at the
 * end of a tray's — and the icon tile, the badge, any mark, the label, the
 * detail and what its host lists there (`railBody`); while the pane is active the tile and the badge are the brand's. A
 * press on the open row's own room — anywhere but a tab or the `+n` menu —
 * collapses the pane, as a press anywhere on the rail expands it: a first
 * click alone, never the second of a double-click, which would undo the
 * first; never the press that closes the row's own `+n` menu, which is the
 * menu's; and never on a phone's drawer's head, where a finger between two
 * tabs would close the drawer. A host whose pane has its name for its one tab
 * has a press on that collapse it too (`tabCollapses`). The control stands at the middle of the rail,
 * whatever the rail's size, open or collapsed (`--dock-rail`, a sidebar's
 * geometry), and the keyboard's focus follows it as it toggles the pane: the
 * control is drawn in the row or on the rail's bar, never the same button.
 *
 * Given `onWholeChange`, an open pane offers one more step (a hand test, 8 Dec
 * 2026): its expand control stays beside its collapse and takes it to its
 * host's whole body (`whole`), where the collapse — and a press on the row's
 * own room — steps it back to its width; the keyboard's focus, on the expand
 * control as it goes, moves to the collapse. Taken there, what it holds steps
 * it back as its collapse does ({@link DockWhole}): a part that sends the
 * viewer to what the pane covers — Details' Edit in sheet. While its host gives it a
 * placeholder (`settling`), the open pane shows that under its row in its
 * bodies' place, the open body mounted, laid out not at all and of no height.
 *
 * Collapsed state follows the interactive-state pattern: local state seeded
 * from `collapsed` / `defaultCollapsed`, synced when `collapsed` drives it,
 * else toggled by the controls and optionally persisted (keyed by the storage
 * key). A pane that is not `collapsible` is always expanded, with no collapse
 * control. The open tab follows it too: seeded from `tab` and synced when `tab`
 * drives it, else kept by the storage key; either way a tab opened from the
 * pane is reported through `onTabChange` — and what a tab holds opens it so
 * ({@link DockTab}): a form an issue gone to asks a field of, behind another
 * tab (#1585). Every body is kept mounted (hidden) while the pane is collapsed,
 * and every tab's while another is open, so a child's scroll / drag / search
 * state survives; `lazy` defers first mount.
 *
 * A body scrolls what it holds, and says it is a pane's (`data-dock-body`): it
 * shows a subject at a time and keeps its scroll from one to the next, so what
 * brings a part of a new subject into view — a form giving a named field the
 * keyboard (`FieldForm`'s `focus`) — begins from the body's start, never from
 * where the subject before left it.
 *
 * @param props - The pane's tabs or body, and its options ({@link DockPaneProps})
 * @returns The pane
 */
export function DockPane(props: DockPaneProps) {
    const { storageKey } = props;
    const words = useFormatters();
    const countText = (count: string | number) => typeof count === "number" ? words.number(count) : count;
    const collapsedProp = props.collapsed;
    const orientation = props.orientation ?? "horizontal";
    const side = props.side ?? "start";
    const persist = props.persist ?? "none";
    const surface = props.surface ?? "card";
    const expandedSize = props.expandedSize ?? "280px";
    const railSize = props.railSize ?? "44px";
    const { icon, label, badge, detail, mark } = props;
    const badgeText = badge === undefined ? undefined : countText(badge);
    const badgeCompact = typeof badge === "number" ? words.compact(badge) : badge;
    const active = props.active ?? false;
    const keepMounted = props.keepMounted ?? true;
    const lazy = props.lazy ?? false;
    const animated = props.animated ?? false;
    const collapsible = props.collapsible ?? true;
    const onCollapsedChangeFn = props.onCollapsedChange;

    const defaultCollapsed = props.defaultCollapsed ?? false;
    const horizontal = orientation === "horizontal";
    // The viewer's last collapse, kept for a persisted pane (platform/kept.ts) and read before the pane's first draw.
    const choice = useMemo(() => persist === "none" ? undefined
        : kept(`${storageKey}.dock.collapsed`, keptFlag, { where: persist === "session" ? "tab" : "browser" }), [storageKey, persist]);

    // Interactive-state: local state seeded from collapsed, else the viewer's kept collapse, else defaultCollapsed.
    const [seeded] = useState<boolean>(() => collapsedProp ?? choice?.read() ?? defaultCollapsed);
    const [collapsedState, setCollapsed] = useState<boolean>(seeded);
    // Controlled: a State-driven `collapsed` prop pushes into local state as
    // it changes — in the render it arrives in, so the pane is never drawn a
    // frame in its old state (a host frame placing it by that state, #1125).
    const [drivenCollapsed, setDrivenCollapsed] = useState<boolean | undefined>(collapsedProp);
    if (collapsedProp !== drivenCollapsed) {
        setDrivenCollapsed(collapsedProp);
        if (collapsedProp !== undefined) setCollapsed(collapsedProp);
    }
    // A pane that never collapses is expanded whatever its state says.
    const collapsed = collapsible && collapsedState;

    // `lazy`: mount the body only after the first expand.
    const [everExpanded, setEverExpanded] = useState<boolean>(!seeded || !lazy);

    const setCollapsedState = useCallback((next: boolean) => {
        setCollapsed(next);
        if (!next) setEverExpanded(true);
        if (collapsedProp === undefined) choice?.write(next);
        if (onCollapsedChangeFn) queueMicrotask(() => onCollapsedChangeFn(next));
    }, [collapsedProp, choice, onCollapsedChangeFn]);

    const handleToggle = useCallback(() => { setCollapsedState(!collapsed); }, [collapsed, setCollapsedState]);
    // The step to the host's whole body (a hand test, 8 Dec 2026): offered on an open pane beside its collapse, never in a
    // phone's drawer, which is a view over the whole builder already. Taken, the collapse steps the pane back to its width,
    // as a press on its row's own room does.
    const inDrawer = useContext(FrameDrawer);
    const onWholeChangeFn = props.onWholeChange;
    const widens = onWholeChangeFn !== undefined && collapsible && !inDrawer && !collapsed;
    const whole = widens && props.whole === true;
    const step = useCallback(() => {
        if (whole) onWholeChangeFn?.(false);
        else handleToggle();
    }, [whole, onWholeChangeFn, handleToggle]);
    // Taken to the whole body, what the pane holds steps it back as its collapse does (`DockWhole`): a part that sends the
    // viewer to what the pane covers — Details' Edit in sheet, whose cell is in the grid under it. One object for the pane's
    // life, read as the pane stands when it is called: taking the pane to the whole body and back draws nothing it holds again.
    const wholeNow = useRef({ whole, onWholeChange: onWholeChangeFn });
    wholeNow.current = { whole, onWholeChange: onWholeChangeFn };
    const [wholeStep] = useState((): DockWholeStep => ({
        restore: () => {
            const now = wholeNow.current;
            if (now.whole) now.onWholeChange?.(false);
        },
    }));
    // The control is drawn in the open row, or on the rail's bar: another button each time the pane toggles. Where it
    // had the keyboard's focus as it toggled the pane, the one drawn in its place takes it, so the next press of the key
    // toggles the pane again — once the pane's host has had its say, and only where the focus was left nowhere: a host
    // that drives the collapse is told a microtask on and answers with its `collapsed`, and one that opens the pane over
    // its main area gives the focus to what the pane holds (`BuilderFrame`'s overlay panes).
    const controlRef = useRef<HTMLButtonElement | null>(null);
    const refocus = useRef(false);
    const onControlPress = useCallback((event: MouseEvent<HTMLButtonElement>) => {
        // Stepped back from the whole body, the control stays where it is, the focus on it.
        refocus.current = !whole && document.activeElement === event.currentTarget;
        step();
    }, [whole, step]);
    // The expand control goes from the row as it takes the pane to the whole body: where it had the keyboard's focus, the
    // collapse — the step back — takes it.
    const widenFocus = useRef(false);
    const onWidenPress = useCallback((event: MouseEvent<HTMLButtonElement>) => {
        widenFocus.current = document.activeElement === event.currentTarget;
        onWholeChangeFn?.(true);
    }, [onWholeChangeFn]);
    useEffect(() => {
        if (!whole || !widenFocus.current) return;
        widenFocus.current = false;
        controlRef.current?.focus({ preventScroll: true });
    }, [whole]);
    useEffect(() => {
        if (!refocus.current || (collapsedProp !== undefined && collapsedProp !== collapsed)) return;
        refocus.current = false;
        const at = document.activeElement;
        if (at === null || at === document.body) controlRef.current?.focus({ preventScroll: true });
    }, [collapsed, collapsedProp]);
    // The press that closes the row's `+n` menu is the menu's, never the row's. The menu closes a frame after a pointer
    // goes down outside it, and a touch's as it is lifted: as the pointer goes down on the row, the menu's trigger still
    // says it is open.
    const pressDismissed = useRef(false);
    const onRowDown = useCallback((event: PointerEvent<HTMLElement>) => {
        pressDismissed.current = event.currentTarget.querySelector('[data-dock-more][aria-expanded="true"]') !== null;
    }, []);
    // A press on the open row or on the rail — anywhere but on what takes a press of its own: a tab, the `+n` menu, the
    // control itself — collapses or expands the pane, as its control does: a first click alone, as the second of a
    // double-click lands on the row the first drew in the rail's place, and would undo it.
    const onRowPress = useCallback((event: MouseEvent<HTMLElement>) => {
        const dismissed = pressDismissed.current;
        pressDismissed.current = false;
        if (dismissed || event.detail > 1) return;
        if (!pressedOwnRoom(event.currentTarget, event.target)) return;
        // The row's press, never the control's: the focus stays where the viewer has it.
        refocus.current = false;
        step();
    }, [step]);
    // A phone's drawer's head takes no press: its tabs are a finger apart, and a tap between two would close the drawer.
    const rowToggles = collapsible && !inDrawer;
    const tabCollapses = rowToggles && props.tabCollapses === true;
    // The open tab's press, where it collapses the pane: a first click alone, as the row's; and, by the keyboard, the
    // focus goes on to the control the rail draws, for the tab goes with the row.
    const onTabCollapse = useCallback((event: MouseEvent<HTMLButtonElement>) => {
        if (event.detail > 1) return;
        refocus.current = event.detail === 0;
        step();
    }, [step]);

    // The open tab: driven by the host's `tab`, else kept by the structural
    // storage key; the first when none is.
    const tabsProp = props.tabs;
    const tabs = useMemo(() => tabsProp ?? [], [tabsProp]);
    const tabProp = props.tab;
    const onTabChangeFn = props.onTabChange;
    const { state: tabState, setState: setTabState } = usePersistedState<{ key: string | undefined }>(
        `${storageKey}.dock.tab`,
        { key: tabs[0]?.key },
        readDockTab,
    );
    // Interactive-state: local state seeded from `tab`; a host-driven `tab` pushes into it.
    const [drivenTab, setDrivenTab] = useState<string | undefined>(tabProp);
    useEffect(() => { if (tabProp !== undefined) setDrivenTab(tabProp); }, [tabProp]);
    const openKey = tabProp !== undefined ? drivenTab : tabState.key;
    const openTab = tabs.find(tab => tab.key === openKey) ?? tabs[0];
    const openTabKey = useCallback((key: string) => {
        if (tabProp !== undefined) setDrivenTab(key);
        else setTabState({ key });
        if (onTabChangeFn) queueMicrotask(() => onTabChangeFn(key));
    }, [tabProp, setTabState, onTabChangeFn]);
    // What a tab holds opens the tab it is in, as its tab on the row does ({@link DockTab}, #1585): one opener a tab, so
    // what reads it draws again for nothing else.
    const opensTab = useRef<(key: string) => void>(() => undefined);
    opensTab.current = (key) => { if (key !== openTab?.key) openTabKey(key); };
    const tabOpens = useRef(new Map<string, DockTabOpen>());
    const tabOpen = (key: string): DockTabOpen => {
        let one = tabOpens.current.get(key);
        if (one === undefined) {
            one = { open: () => opensTab.current(key) };
            tabOpens.current.set(key, one);
        }
        return one;
    };
    const ids = useId();
    const tabRefs = useRef(new Map<string, HTMLButtonElement>());

    // ── The tab row's fold (#1210) ──────────────────────────────────────
    // Measured with every tab drawn whole, and the menu's stand-in, in a
    // layout effect: the row folds before it paints.
    const foldable = !collapsed && tabs.length > 0;
    const rowRef = useRef<HTMLDivElement | null>(null);
    const [measure, setMeasure] = useState<TabRowMeasure | undefined>(undefined);
    const signature = words.locale + tabs.map((tab) => `${tab.key}\u0000${tab.label}\u0000${tab.count ?? ""}`).join("\u0001");
    // Other tabs, the row back from the rail, a change of the row's room — before the pane paints at it — and fonts
    // arriving are measured again (`useMeasureAgain`). The row is as wide as its pane leaves it, whatever it holds, so
    // folding never changes what is observed.
    const { measuring, measured: rowMeasured } = useMeasureAgain(rowRef, signature, foldable);
    useLayoutEffect(() => {
        const row = rowRef.current;
        if (!measuring || row === null) return;
        const width = (el: Element | null) => (el === null ? 0 : el.getBoundingClientRect().width);
        const gapOf = (el: Element | null) => (el === null ? 0 : Number.parseFloat(getComputedStyle(el).columnGap) || 0);
        const drawn = [...row.querySelectorAll<HTMLElement>('[role="tab"]')];
        setMeasure({
            room: row.clientWidth,
            tabs: drawn.map(width),
            counts: drawn.map((tab) => {
                const count = tab.querySelector("[data-tab-count]");
                return count === null ? 0 : width(count) + gapOf(tab);
            }),
            gap: gapOf(row.querySelector('[role="tablist"]')),
            more: width(row.querySelector("[data-dock-more-measure]")) + gapOf(row),
        });
        rowMeasured();
    }, [measuring, rowMeasured, signature]);
    const openIndex = Math.max(0, tabs.findIndex(tab => tab.key === openTab?.key));
    // The fold the last measure gave; the row draws every tab while it measures again.
    const measured = !foldable || measure === undefined || measure.tabs.length !== tabs.length
        ? undefined
        : fitTabs(measure, openIndex);
    const fit = measuring ? undefined : measured;
    // The tabs on the row, in order, and the ones in the `+n` menu. The menu
    // keeps the last measure's fold while the row measures again, so it stays
    // mounted: a font arriving, or the room or a count changing, never closes
    // it (#1235).
    const onRow = fit === undefined ? tabs.map((tab, index) => ({ tab, index })) : fit.shown.map(index => ({ tab: tabs[index]!, index }));
    const inMenu = measured?.form === "folded" ? tabs.filter((_, index) => !measured.shown.includes(index)) : [];

    // The arrow keys, Home and End move among the tabs on the row; the menu holds the rest.
    const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, key: string) => {
        const keys = onRow.map(({ tab }) => tab.key);
        const at = keys.indexOf(key);
        const last = keys.length - 1;
        const next = event.key === "ArrowRight" ? (at === last ? 0 : at + 1)
            : event.key === "ArrowLeft" ? (at === 0 ? last : at - 1)
                : event.key === "Home" ? 0
                    : event.key === "End" ? last
                        : undefined;
        if (next === undefined) return;
        event.preventDefault();
        openTabKey(keys[next]!);
        tabRefs.current.get(keys[next]!)?.focus();
    };

    const styles = useSlotRecipe({ key: "dock" })();
    const menuStyles = useSlotRecipe({ key: "menu" })();

    // The control points where the pane goes: collapsing, toward the edge it
    // pins to; expanding, away from it.
    const pointsToStart = !collapsed === (side === "start");
    const angles = horizontal
        ? (pointsToStart ? faAnglesLeft : faAnglesRight)
        : (pointsToStart ? faAnglesUp : faAnglesDown);

    const name = label ?? "panel";
    const ariaLabel = collapsed ? `Expand ${name}` : whole ? `Restore ${name} width` : `Collapse ${name}`;
    // The control stands where the rail's does, so it never moves as the pane collapses or expands: on a sidebar
    // pinned to the start, at its open row's start, over the rail's bar; else at the row's end — a sidebar pinned to the
    // end's rail is at its end, and a tray's bar ends its collapsed row.
    const controlAt = horizontal && side === "start" ? "start" : "end";

    // Size along the collapse axis; the cross axis fills. flexShrink 0 so the
    // pane holds its size and the sibling (flex:1) reclaims the freed space.
    const sizeProps = horizontal
        ? { width: collapsed ? railSize : expandedSize, height: "100%", flexShrink: 0 }
        : { height: collapsed ? railSize : expandedSize, width: "100%", flexShrink: 0 };
    const transition = animated
        ? { transitionProperty: horizontal ? "width" : "height", transitionDuration: "0.18s", transitionTimingFunction: "ease" }
        : {};
    const rootAttrs = {
        "data-orientation": orientation,
        "data-side": side,
        "data-surface": surface,
        // A pane that never collapses draws no control, and has no control's side: its row keeps its own inset.
        ...(collapsible ? { "data-dock-control": controlAt } : {}),
        ...(collapsed ? { "data-collapsed": "" } : {}),
        ...(whole ? { "data-dock-whole": "" } : {}),
    };
    // A sidebar's rail, as wide as its host sets it: what the styles inset the control by, open and collapsed, so it
    // stands at the rail's middle and never moves. A tray's control keeps its bar's own inset; and so does a rail given
    // as a share of its host's room (`100%`, a `BuilderFrame` pane's, which the frame sizes): a share is of the rail
    // while the pane is collapsed and of the pane while it is open, so it says nothing of the rail's width there.
    const railGeometry = horizontal && !railSize.includes("%") ? { "--dock-rail": railSize } as CSSProperties : undefined;

    const toggle = (
        <chakra.button
            type="button"
            ref={controlRef}
            css={styles.toggle}
            data-dock-toggle=""
            aria-label={ariaLabel}
            aria-expanded={!collapsed}
            title={ariaLabel}
            onClick={onControlPress}
        >
            <FontAwesomeIcon icon={angles} />
        </chakra.button>
    );
    // The step to the whole body, beside the collapse while the pane is open and not taken there: pointing away from the
    // edge it pins to, as the rail's expand control does.
    const widenLabel = `Expand ${name} to full width`;
    const widen = widens && !whole ? (
        <chakra.button type="button" css={styles.toggle} data-dock-widen="" aria-label={widenLabel} title={widenLabel} onClick={onWidenPress}>
            <FontAwesomeIcon icon={horizontal ? (side === "start" ? faAnglesRight : faAnglesLeft) : (side === "start" ? faAnglesDown : faAnglesUp)} />
        </chakra.button>
    ) : null;

    // Bodies mount when expanded, or stay mounted (hidden) while collapsed;
    // `lazy` defers until first expand — a pane that never collapses is
    // expanded from the first. With tabs, each tab is a panel and only the
    // open one shows. The rail and the tab row sit before the panels, so
    // every child is keyed: a toggle keeps the panels mounted.
    const bodyMounted = (!collapsed || keepMounted) && (everExpanded || !lazy || !collapsible);
    // Under its host's placeholder while its geometry moves: mounted, hidden.
    const settling = props.settling;
    const waiting = settling !== undefined && settling !== null && settling !== false;
    const panels = !bodyMounted ? null : tabs.length > 0
        ? tabs.map((tab, index) => (
            <ChakraBox
                key={tab.key}
                css={styles.body}
                role="tabpanel"
                data-dock-body=""
                id={`${ids}-panel-${index}`}
                aria-labelledby={`${ids}-tab-${index}`}
                hidden={collapsed || tab.key !== openTab?.key}
                data-dock-settling={waiting && tab.key === openTab?.key ? "" : undefined}
            >
                <DockTab.Provider value={tabOpen(tab.key)}>{tab.body}</DockTab.Provider>
            </ChakraBox>
        ))
        : (
            <ChakraBox css={styles.body} data-dock-body="" hidden={collapsed} data-dock-settling={waiting ? "" : undefined}>
                {props.body}
            </ChakraBox>
        );

    if (collapsed) {
        // The rail's bar holds the control: atop a sidebar's rail, at the end of a tray's.
        const bar = <ChakraBox key="railBar" css={styles.railBar}>{toggle}</ChakraBox>;
        const rail = (
            <ChakraBox key="rail" css={styles.rail} title={label} data-active={active ? "" : undefined}>
                {icon !== undefined && (
                    <ChakraBox as="span" css={styles.iconTile} data-dock-rail-icon="">
                        <FontAwesomeIcon icon={icon as IconName} />
                    </ChakraBox>
                )}
                {badge !== undefined && badge !== "" && <ChakraBox as="span" css={styles.badge} data-dock-badge="" title={badgeText}>
                    {badgeCompact !== badgeText ? <>
                        <chakra.span aria-hidden>{badgeCompact}</chakra.span>
                        <VisuallyHidden>{badgeText}</VisuallyHidden>
                    </> : badgeText}
                </ChakraBox>}
                {mark !== undefined && <ChakraBox as="span" css={styles.railMark} role="img" aria-label={mark.label} title={mark.label} data-tone={mark.tone} data-dock-mark="">
                    <FontAwesomeIcon icon={mark.icon as IconName} />
                </ChakraBox>}
                {label !== undefined && <ChakraBox as="span" css={styles.railLabel} data-dock-rail-label="">{label}</ChakraBox>}
                {detail !== undefined && <ChakraBox as="span" css={styles.railDetail} data-dock-detail="">{detail}</ChakraBox>}
                {props.railBody !== undefined && <ChakraBox css={styles.railBody} data-dock-rail-body="">{props.railBody}</ChakraBox>}
            </ChakraBox>
        );
        // The whole rail expands the pane: its bar around the control, and what it shows.
        return (
            <ChakraBox css={styles.root} {...rootAttrs} {...sizeProps} {...transition} style={railGeometry} onClick={onRowPress}>
                {horizontal && bar}
                {rail}
                {!horizontal && bar}
                <Fragment key="panels"><DockWhole.Provider value={wholeStep}>{panels}</DockWhole.Provider></Fragment>
            </ChakraBox>
        );
    }

    return (
        <ChakraBox css={styles.root} {...rootAttrs} {...sizeProps} {...transition} style={railGeometry}>
            <ChakraBox key="header" css={styles.header} data-dock-row="" data-toggles={rowToggles ? "" : undefined}
                onPointerDownCapture={rowToggles ? onRowDown : undefined} onClick={rowToggles ? onRowPress : undefined}>
                {collapsible && controlAt === "start" && toggle}
                {controlAt === "start" && widen}
                {tabs.length > 0 ? (
                    <ChakraBox ref={rowRef} css={styles.tabs} data-dock-tabs="">
                        <ChakraBox css={styles.tabList} role="tablist" {...(label !== undefined ? { "aria-label": label } : {})}
                            data-fold={fit === undefined || fit.form === "full" ? undefined : fit.form}>
                            {onRow.map(({ tab, index }) => {
                                const open = tab.key === openTab?.key;
                                const squeezed = open && fit?.squeezed === true;
                                return (
                                    <chakra.button
                                        key={tab.key}
                                        ref={(el: HTMLButtonElement | null) => { if (el === null) tabRefs.current.delete(tab.key); else tabRefs.current.set(tab.key, el); }}
                                        type="button"
                                        role="tab"
                                        id={`${ids}-tab-${index}`}
                                        aria-controls={`${ids}-panel-${index}`}
                                        aria-selected={open}
                                        tabIndex={open ? 0 : -1}
                                        css={styles.tab}
                                        {...(open ? { "data-selected": "" } : {})}
                                        {...(squeezed ? { "data-squeezed": "", title: tab.label } : {})}
                                        onClick={open && tabCollapses ? onTabCollapse : () => openTabKey(tab.key)}
                                        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => onTabKeyDown(event, tab.key)}
                                    >
                                        <ChakraBox as="span" css={styles.tabLabel}>{tab.label}</ChakraBox>
                                        {/* The space keeps the label and the count apart in the tab's name; the row's gap spaces them on screen. */}
                                        {tab.count !== undefined && <>{" "}<ChakraBox as="span" css={styles.tabCount} data-tab-count="" data-opn={tab.flash === true ? "" : undefined}>{countText(tab.count)}</ChakraBox></>}
                                    </chakra.button>
                                );
                            })}
                        </ChakraBox>
                        {measuring && (
                            // The menu's stand-in, measured beside the tabs drawn whole: beside
                            // the menu, never in its place, so an open menu stays open (#1235).
                            <ChakraBox as="span" css={styles.tabMore} data-dock-more-measure="" aria-hidden>
                                +{Math.max(1, tabs.length - 1)}
                                <FontAwesomeIcon icon={faChevronDown} />
                            </ChakraBox>
                        )}
                        {inMenu.length > 0 && (
                            <ChakraMenu.Root positioning={{ placement: "bottom-end" }} onSelect={(detail) => openTabKey(detail.value)}>
                                <ChakraMenu.Trigger asChild>
                                    <chakra.button type="button" css={styles.tabMore} data-dock-more=""
                                        aria-label={`${inMenu.length} more ${inMenu.length === 1 ? "tab" : "tabs"}`} title="More tabs">
                                        +{inMenu.length}
                                        <FontAwesomeIcon icon={faChevronDown} />
                                    </chakra.button>
                                </ChakraMenu.Trigger>
                                <FrameMenuLayer label={label ?? "More tabs"}>
                                            {inMenu.map(tab => (
                                                <ChakraMenu.Item key={tab.key} value={tab.key}>
                                                    {tab.label}
                                                    {/* As on a tab: the space keeps the label and the count apart in the item's name. */}
                                                    {tab.count !== undefined && <>{" "}<ChakraBox as="span" css={menuStyles.itemCommand}>{countText(tab.count)}</ChakraBox></>}
                                                </ChakraMenu.Item>
                                            ))}
                                        </FrameMenuLayer>
                            </ChakraMenu.Root>
                        )}
                    </ChakraBox>
                ) : label !== undefined ? (
                    <ChakraBox as="span" css={styles.tab} data-selected="">{label}</ChakraBox>
                ) : null}
                {controlAt === "end" && widen}
                {collapsible && controlAt === "end" && toggle}
            </ChakraBox>
            <Fragment key="panels"><DockWhole.Provider value={wholeStep}>{panels}</DockWhole.Provider></Fragment>
            {waiting && <Fragment key="settling">{settling}</Fragment>}
        </ChakraBox>
    );
}
