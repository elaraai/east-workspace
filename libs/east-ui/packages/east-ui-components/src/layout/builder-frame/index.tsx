/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `BuilderFrame` (#1125) — the one frame of a builder-style component: the
 * one toolbar across the top, banners under it, a pane before and a pane
 * after the main area, and a footer. Every region but main is optional, and
 * the frame holds no content of its own: a builder is laid out by naming its
 * regions. Studio's builder (through the snap grid's editing canvas) and the
 * query builder are laid out with it.
 *
 * It is built from what exists: its top row is the shared {@link Toolbar},
 * and each pane it draws is a {@link DockPane}, whose rail, tabs and collapse
 * are its own. What the frame adds is the layout around them, and where each
 * pane sits:
 *
 * - **pinned** — in the flow; opening it pushes main aside;
 * - **overlay** — its rail stays in the flow, so main never moves; opened,
 *   the pane floats over main from its edge, full height — never so wide
 *   that less than 48px of main shows beside it ({@link MIN_SCRIM},
 *   {@link paneWidths}). Opened by a press on its rail, it takes the focus —
 *   its open tab, or its first control, unless what it holds took the focus
 *   as it opened — and closed by its own collapse or by Esc, it returns the
 *   focus to its rail. Opened from code — by its host
 *   ({@link BuilderFramePanes}): the Inspector a selection in main reveals, the
 *   Issues the issues chip asks for; or by what it holds ({@link FramePane}): a
 *   form an issue gone to asks a field of — it opens as its rail opens it, the
 *   viewer's doing, and leaves the focus where it is, the field asked for
 *   taking it as it shows (#1585); no host presses a pane's own control. What
 *   of main it leaves in view, its host asks the frame
 *   ({@link BuilderFramePanes.mainShown}), never the page: a picked event the
 *   Calendar brings out from under it. Esc closes it — but a layer open in it
 *   that takes Esc itself, marked `data-escape-layer` (a Chooser laid in a
 *   pane), closes first — and one overlay pane is open at a time;
 * - **auto** (the default) — pinned while main keeps `minMain` beside the
 *   pinned panes, the start pane placed first; overlaid otherwise, and at
 *   560px and narrower always ({@link placePanes}). The width is the frame's
 *   own, so a frame in a narrow host behaves as on a narrow screen. A pane
 *   that starts to overlay for lack of room closes, and opens again once it
 *   is pinned again, unless it was opened or closed in between — or it is
 *   the one the viewer has just stepped back from the whole body (below);
 * - **whole** — a pane its host lets take the frame's whole body
 *   (`BuilderFrameDock.whole`, a hand test, 8 Dec 2026): open, its expand
 *   control stays beside its collapse and lays it over main, from its edge to
 *   the other pane's, the toolbar and the footer kept; main is inert under it.
 *   The other pane stays as it is, live beside it — its rail, or open, pinned
 *   or floating over it — so what it holds can be taken to it, and its edge
 *   follows the other pane's as that opens and closes. Main, under it, keeps
 *   no room while it is there: the other pane pins wherever the pane keeps
 *   its own width beside it, and floats over it otherwise ({@link placePanes}).
 *   Its collapse, Esc and a press on its row's own room step it back to its
 *   width — Esc closing the other pane first where that floats open — and
 *   stepped back to a width the frame cannot pin it at, it floats there open,
 *   as the viewer asked, the pane open last. Kept as its collapse is where
 *   the pane persists; one pane at a time; never on a phone's frame.
 *
 * A pane whose geometry moves — opened, taken to the whole body or back, or,
 * taken there, beside a pane that opens or closes — shows the frame's
 * placeholder in its bodies' place, the cold load's static bars, until its
 * motion has played and a frame has been drawn: its bodies stay mounted,
 * hidden, laid out once at the width they land at, and a field that had the
 * keyboard has it again (a hand test, 8 Dec 2026: a full page's pane opened a
 * frame late, its content laid out at every frame of the motion). While a
 * pinned pane's width moves, what main holds keeps one width — the wider of
 * main's before and after — main's box clipping it, so it too is laid out
 * once. A page that cannot tell when a motion has played (no animations, as
 * jsdom has none) draws no placeholder and holds nothing.
 *
 * A pane that persists keeps only what the viewer chose: its own collapse or
 * opening. What the frame does — a pane closed for lack of room and opened
 * again, or closed so that one overlay pane is open at a time — is never
 * written, so a reload restores the viewer's choice whatever width the frame
 * had when it closed the pane.
 *
 * While an overlay pane is open for lack of room — an `auto` pane
 * overlaying, or any overlay pane at 560px and narrower — the scrim covers
 * main, and a tap on it, in the strip beside the pane, closes the pane; a
 * pane its host sets to `overlay` on a wider frame floats over a live main. While a drag is under way an open
 * overlay pane slides off main and its scrim lifts, so it never hides a drop
 * target; both come back when the drag ends.
 *
 * The `builderFrame` slot recipe owns every style; the frame sets its data
 * attributes (`data-builder-frame`, `data-frame-slot`, `data-pane-mode`,
 * `data-collapsed`, `data-scrim`) and geometry only.
 *
 * Cold load is `loading` (#1398, CL4, CL5): the skeleton covers the regions,
 * its body's rows at the component's own pitch (`loadingPitch`), and a
 * `liveFooter` stays out from under it, its loading line saying what is read.
 * After cold load a read in flight is `busy`: nothing is covered — the
 * toolbar, the panes, the selection and Save stay live — and main, the region
 * being read, is `aria-busy` (CL12).
 *
 * **A phone's frame** — 560px wide or narrower (`Mobile Builder Frame Spec.md`,
 * ruled 3 Nov 2026) — stacks its regions and gives main the frame's whole
 * width:
 *
 * - the toolbar's second row, 56px over its 44px buttons, for the items that
 *   draw one (`ToolbarItem.secondRow` — the history, and the Elara eye before
 *   it, from a frame of `secondRowFrom` up), which leave the first row for it
 *   (FR1, FR6); a builder with none draws no second row;
 * - the footer, laid over main's foot while its loading line or a live notice
 *   shows, and nothing else of its rail: in the flow under main with no height
 *   of its own, so main never resizes as a read or a notice comes and goes —
 *   a Schematic never refits its drawing for one (ruled 7 Nov 2026, revising
 *   R5, whose line in the second row drew a row a read-only builder had only
 *   while a read was out). How far up main it reaches is main's
 *   `--builder-foot-inset`, which what main draws at its foot — a Schematic's
 *   scale and minimap — stands clear of. A footer with no loading line, the
 *   query builder's status line, stays in the flow;
 * - no pane at either side: a described pane that collapses is a tab of the pane strip on the
 *   frame's bottom edge — its icon, its label, and its detail or its badge —
 *   and opens as a view over the whole builder, edge to edge, sliding in from
 *   the right as the Filters view does (ruled 3 Nov 2026, in place of FR5's
 *   drawer up from the strip), its tabs at its head and its collapse there
 *   (FR4), which closes it, as Esc does. One is open at a time, and the focus moves into it as it opens
 *   — from its tab, or from code, a selection's reveal leaving it closed — and
 *   back to its tab as it closes. Each keeps its open tab and its bodies
 *   mounted across the width, as the pane does; what it holds is told it is
 *   in a phone's drawer ({@link FrameDrawer}), for its phone form;
 * - in a frame given `phonePanel`, what main's popovers and an open pane's open
 *   draws in the bottom panel, in the flow above the strip, as the Sheet's
 *   action bar stands ({@link FrameBottomPanel}, FR9): main, or the pane, gives
 *   way to it. The toolbar's stay views. The second row's own conflicts open
 *   in main's panel whichever frame it is, and Discard asks in a band under the
 *   row ({@link FrameSessionBand}, FR8): a phone has no anchored popovers;
 * - a menu or a Select's list anywhere in it opens as a view over the builder
 *   ({@link FramePhoneLayer}), through the shared layers its hosts draw them with.
 *
 * @packageDocumentation
 */

import {
    Fragment, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
    type CSSProperties, type KeyboardEvent, type MutableRefObject, type ReactNode, type Ref,
} from "react";
import { flushSync } from "react-dom";
import { Box, chakra, Skeleton, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { useFormatters } from "../../format/index.js";
import { FrameSessionBand } from "./session-row.js";
import { escapeTakenWithin, useViewEscape } from "./view-escape.js";
import { FrameOverlaySlot } from "./overlay-slot.js";
import { FrameMainLayer } from "./main-layer.js";
import { FrameMainCovered } from "./main-covered.js";
import { FrameDrawer } from "./drawer-context.js";
import { FramePane, type FramePaneHandle } from "./pane-context.js";
import { FrameBottomPanel } from "./bottom-panel.js";
import { FramePhoneLayer } from "./frame-layer.js";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { kept, keptFlag } from "../../platform/kept.js";
import { DockPane, type DockRailMark } from "../dock/index.js";
import { Toolbar, type ToolbarItem } from "../../toolbar/index.js";
import { useDragLayerOptional } from "../../dnd/drag-layer";
import {
    MIN_MAIN, NARROW_FRAME, paneWidths, placePanes, type PaneMode, type PanePlacement, type PanePlacements, type PaneWeight, type PaneWidths,
} from "./place.js";

export { FrameSessionBand } from "./session-row.js";

/** A phone form's `version`: back on a wider row, what the toolbar measured of it says nothing of the item's own forms. */
const PHONE_FORM = "phone";
export { FrameOverlaySlot } from "./overlay-slot.js";
export { FrameMainLayer } from "./main-layer.js";
export { FrameDrawer } from "./drawer-context.js";
export { FramePane, type FramePaneHandle } from "./pane-context.js";
export { FrameBottomPanel } from "./bottom-panel.js";

export {
    MIN_MAIN, MIN_SCRIM, NARROW_FRAME, paneWidths, placePanes,
    type PaneMode, type PanePlacement, type PanePlacements, type PaneWeight, type PaneWidths,
} from "./place.js";

type Styles = Record<string, SystemStyleObject>;

/** A side of main a pane sits at. */
type Side = "start" | "end";

const SIDES: readonly Side[] = ["start", "end"];

/** A pane's rail: what it keeps in the flow while collapsed or overlaying — DockPane's, the design system's 44px. */
const RAIL = 44;

/** A pane's width open when its host names none: the design system's rail (app layout). */
const DEFAULT_SIZE = "320px";

/** A width is taken as moved past this many CSS px. */
const MOVED_PX = 0.5;

/** The cold-load skeleton's row pitch when its host names none, in px. */
const DEFAULT_LOADING_PITCH = 40;

/** How many rows the cold-load skeleton's body draws: enough for a tall host at the smallest pitch; the body clips the rest. */
const LOADING_ROWS = 40;

/** How many rows a pane's placeholder draws while its geometry moves: enough for a tall pane; its body clips the rest. */
const SETTLE_ROWS = 24;

/** Props of {@link BuilderFrame}. */
export interface BuilderFrameProps {
    /** Main: the one region every frame has. It takes the room the panes leave and gives its content a bounded box, so the content scrolls itself. */
    children: ReactNode;
    /** The one toolbar across the top: the shared {@link Toolbar}'s items. */
    toolbar?: ReadonlyArray<ToolbarItem | false | null | undefined> | undefined;
    /** In-flow banners under the toolbar, the frame's full width. */
    banners?: ReactNode;
    /** The pane before main. */
    start?: BuilderFramePane | undefined;
    /** The pane after main. */
    end?: BuilderFramePane | undefined;
    /** One band under everything: a status line, say. */
    footer?: ReactNode;
    /**
     * Opt into the cold-load skeleton until the first layout/fonts and the
     * requested data are ready — cold load only (#1398, CL5): a period
     * change, a narrowing or a new revision is `busy`, never `loading`.
     * Regions remain mounted, hidden and inert, preserving their state and
     * measured size.
     */
    loading?: boolean | undefined;
    /**
     * A read the view needs is in flight after cold load (#1398, CL3, CL5): a
     * window, a period, a narrowing. Nothing is covered — the toolbar, the
     * panes, the selection and Save stay live — and main, the region being
     * read, is `aria-busy` (CL12). The footer's loading line says what is read.
     */
    busy?: boolean | undefined;
    /**
     * The row pitch the cold-load skeleton's body draws at, in px: the
     * component's own (#1398) — the Sheet's density's, the Plan's row
     * geometry — so the skeleton matches what it covers. 40 unless given.
     */
    loadingPitch?: number | undefined;
    /**
     * Whether the footer stays live under the cold-load skeleton (#1398): its
     * legend real and its loading line saying what is read, rather than
     * covered with the rest. `false` unless given.
     */
    liveFooter?: boolean | undefined;
    /**
     * Whether, in a phone's frame, what main and an open pane open draws in the
     * bottom panel over the pane strip, rather than in a popover (FR9): a builder
     * whose phone form is cards of actions. Wider frames are as they are.
     * `false` unless given.
     */
    phonePanel?: boolean | undefined;
    /**
     * Whether, in a phone's frame, what main and an open pane open draws as a view over the whole builder, as the
     * toolbar's does: a builder whose choices want the height (`Query Builder Phone Spec.md` QP33). `false` unless given.
     */
    phoneViews?: boolean | undefined;
    /** Where each pane keeps its open tab, and its collapsed state when it persists. */
    storageKey: string;
    /** The narrowest main may get beside pinned panes before an `auto` pane overlays it: 480 (px) by default. */
    minMain?: number | undefined;
    /** The frame's accessible name. */
    label?: string | undefined;
    /** The root element: the bounds of popovers inside the frame, say — or what a host's own slot is measured over, the optimiser's landing (#1409). */
    ref?: Ref<HTMLDivElement> | undefined;
    /**
     * A host's styles on the root, beside the recipe's own: a slot of the host's drawn from attributes the frame's
     * content carries — the optimiser's landing over the entries a run marked (#1409). The root is the frame's box,
     * so a host that has no root of its own around the frame still draws on nothing but the frame.
     */
    rootCss?: SystemStyleObject | undefined;
    /** A host's attributes on the root, read by its `rootCss`: the run's `data-optimise-landing` and `data-optimise-lit` (#1409). The frame's own come after them. */
    rootProps?: Readonly<Record<string, string | undefined>> | undefined;
    /** The toolbar's element: where a host finds its own items' controls — the search box a key puts the focus on, say. */
    toolbarRef?: Ref<HTMLDivElement> | undefined;
    /**
     * The panes as the host's code opens them (#1585): a selection in main revealing the Inspector, a control of the
     * builder's asking for what a pane holds — never by pressing a pane's own control; and what of main they leave in
     * view, never read from the page.
     */
    panesRef?: Ref<BuilderFramePanes> | undefined;
    /** Keys pressed anywhere in the frame, its panes included: the host's shortcuts. */
    onKeyDown?: ((event: KeyboardEvent<HTMLDivElement>) => void) | undefined;
}

/**
 * The panes as the host's code opens them ({@link BuilderFrameProps.panesRef}, #1585): each as its rail opens it, the
 * viewer's doing, kept where the pane persists, and the focus left where the viewer has it; and what of main they leave
 * in view.
 */
export interface BuilderFramePanes {
    /**
     * Opens a pane where it is collapsed: what a control of the builder's asked for — the issues chip's Issues, a Find
     * fix's Library, Enter's Details. On a phone's frame its view opens over the builder, as its strip tab's press opens
     * it, and the focus moves into it.
     *
     * @param side - The pane's side
     */
    open(side: "start" | "end"): void;
    /**
     * Shows a pane where it is collapsed, as a selection in main shows its Details: on a wider frame as
     * {@link BuilderFramePanes.open} opens it; on a phone's frame, whose view would cover main, the pane stays closed —
     * its strip tab says what is selected, and main stays in view.
     *
     * @param side - The pane's side
     */
    reveal(side: "start" | "end"): void;
    /**
     * Folds a pane where it is open: what main needs more room for than the pane leaves it.
     *
     * @param side - The pane's side
     */
    close(side: "start" | "end"): void;
    /**
     * What of main shows beside the panes: main's box, less what an overlay pane open over it covers as it is drawn
     * now — what the host keeps an item it shows clear of, as the Calendar brings a picked event out from under the
     * Inspector the pick opened. A pinned pane sits beside main, and a phone's pane is a view over the whole builder,
     * not beside main: neither takes from it.
     *
     * @returns The box, in viewport px; `undefined` while main is not in the page
     */
    mainShown(): Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom"> | undefined;
}

/** A pane: one the frame draws, or one its content draws, placed as it is and pinned at its side. */
export type BuilderFramePane = BuilderFrameDock | { readonly element: ReactNode };

/** A pane the frame draws: a {@link DockPane}. */
export interface BuilderFrameDock {
    /** Its name: the toggle's words, the rail's label, the title when it has no tabs. */
    label: string;
    /** What it holds, when it has no tabs: one body. */
    body?: ReactNode;
    /** What it holds: tabs, each with its own body and, after its label, any count of what it holds — one that `flash`es as a run of the app's optimiser lands (#1409). */
    tabs?: ReadonlyArray<{ key: string; label: string; count?: string | number | undefined; flash?: boolean | undefined; body: ReactNode }> | undefined;
    /** The open tab: the host's; omitted, the pane's own, kept under the frame's storage key. */
    tab?: string | undefined;
    /** Told each time a tab is opened from the pane, with its key. */
    onTabChange?: ((key: string) => void) | undefined;
    /**
     * In a phone's frame, one tab of the strip for each of the pane's own tabs, in place of the one for the pane: a tap
     * opens the pane at that tab (`Query Builder Phone Spec.md` QP17, the builder with a single pane).
     */
    phoneTabs?: ReadonlyArray<{ key: string; label: string; icon?: string | undefined; detail?: string | undefined }> | undefined;
    /** The rail's icon: a Font Awesome solid name. */
    icon?: string | undefined;
    /** A badge on the rail. Numeric counts use the shared compact formatter; their exact value remains accessible. */
    badge?: string | number | undefined;
    /** A mark on the rail after its badge: what the collapsed pane holds that needs a look (`Overdue event`). */
    mark?: DockRailMark | undefined;
    /** A line on the rail under its label. */
    detail?: string | undefined;
    /** Whether the rail's tile and badge are the brand's: what the pane shows is live. */
    active?: boolean | undefined;
    /** Its width open, a CSS length: 320px, the design system's rail, by default. */
    size?: string | undefined;
    /** `auto` (the default), `pinned` or `overlay`. */
    mode?: PaneMode | undefined;
    /** Collapsed: the host's; omitted, the pane's own, seeded by `defaultCollapsed`. */
    collapsed?: boolean | undefined;
    /** Collapsed at first, when the pane keeps its own state. */
    defaultCollapsed?: boolean | undefined;
    /** Collapsed at first when the frame's first measured width is below this many px, unless `collapsed`, `defaultCollapsed`, or a persisted viewer choice says otherwise (#1820). */
    defaultCollapsedBelow?: number | undefined;
    /** Told each time the pane collapses or opens. */
    onCollapsedChange?: ((collapsed: boolean) => void) | undefined;
    /** Whether the viewer's own collapse or opening of it outlives a reload: `none` by default. What the frame does for lack of room is never kept. */
    persist?: "none" | "local" | "session" | undefined;
    /** `false`: it never collapses — no rail, no toggle — and so is always pinned. `true` by default. */
    collapsible?: boolean | undefined;
    /**
     * Whether, open, it may take the frame's whole body (a hand test, 8 Dec 2026): its expand control stays beside its
     * collapse and lays it over main, from its edge to the other pane's, the other pane kept live beside it; its collapse,
     * Esc and a press on its row's own room step it back to its width. Never on a phone's frame, whose pane is a view over
     * the builder. `false` by default.
     */
    whole?: boolean | undefined;
}

/** What the frame measured of itself: its width, and each pane's width open (an element pane's as drawn), in px. */
interface Measured {
    readonly width: number;
    readonly start: number;
    readonly end: number;
}

/**
 * Whether a pane is one its content draws.
 *
 * @param pane - The pane
 * @returns Whether it is an `{ element }` pane
 */
function isElementPane(pane: BuilderFramePane): pane is { readonly element: ReactNode } {
    return "element" in pane;
}

/**
 * Whether a band is given: anything React draws but nothing.
 *
 * @param node - The band
 * @returns Whether the frame draws its region
 */
function given(node: ReactNode): boolean {
    return node !== undefined && node !== null && node !== false;
}

/**
 * A plain px length's width — what a pane's width needs no measuring for.
 *
 * @param size - A CSS length
 * @returns Its px, or `undefined` for any other length
 */
function pxOf(size: string): number | undefined {
    const px = /^(\d+(?:\.\d+)?)px$/.exec(size.trim());
    return px === null ? undefined : Number(px[1]);
}

/** A described pane's collapsed state, as the frame keeps it. */
interface PaneCollapse {
    /** Whether it is collapsed — never, for a pane that does not collapse. */
    readonly collapsed: boolean;
    /** Whether the viewer already has a persisted choice (or toggled the pane during this mount). */
    readonly persisted: boolean;
    /**
     * Collapses or opens it: its own state, and its host told. The viewer's
     * change persists, when the pane persists; the frame's own does not.
     */
    readonly set: (next: boolean, by: "viewer" | "frame") => void;
}

/**
 * A described pane's collapsed state, on the interactive-state pattern: local
 * state seeded from `collapsed` / `defaultCollapsed`; a host-driven
 * `collapsed` pushes into it; every change is the pane's own state, told to
 * the host through a microtask — and, when the pane persists and the viewer
 * made the change, persisted.
 *
 * @param key - The pane's storage key
 * @param dock - The pane, when the frame draws one
 * @param onHost - Told when the host drives a change the frame did not make
 * @returns The state, and its setter
 */
function usePaneCollapse(key: string, dock: BuilderFrameDock | undefined, onHost: (collapsed: boolean) => void): PaneCollapse {
    const prop = dock?.collapsed;
    const persist = dock?.persist ?? "none";
    const onChange = dock?.onCollapsedChange;
    // The viewer's last choice, kept for a persisted pane (platform/kept.ts) and read before the pane's first draw.
    const choice = useMemo(() => persist === "none" ? undefined
        : kept(`${key}.dock.collapsed`, keptFlag, { where: persist === "session" ? "tab" : "browser" }), [key, persist]);
    const persisted = useRef(false);
    const [own, setOwn] = useState<boolean>(() => {
        const stored = choice?.read();
        persisted.current = stored !== undefined;
        return prop ?? stored ?? dock?.defaultCollapsed ?? false;
    });
    const ownRef = useRef(own);
    ownRef.current = own;
    const onHostRef = useRef(onHost);
    onHostRef.current = onHost;
    // A host-driven `collapsed` pushes into the state — unless it echoes what the frame just set.
    useLayoutEffect(() => {
        if (prop === undefined || prop === ownRef.current) return;
        setOwn(prop);
        onHostRef.current(prop);
    }, [prop]);
    const set = useCallback((next: boolean, by: "viewer" | "frame") => {
        if (by === "viewer") persisted.current = true;
        setOwn(next);
        if (by === "viewer" && prop === undefined) choice?.write(next);
        if (onChange) queueMicrotask(() => onChange(next));
    }, [prop, choice, onChange]);
    return { collapsed: dock !== undefined && dock.collapsible !== false && own, persisted: persisted.current, set };
}

/** A described pane taken to the frame's whole body, as the frame keeps it. */
interface PaneWhole {
    /** Whether the viewer has taken it there — kept while it is collapsed, for its next opening. */
    readonly whole: boolean;
    /** Takes it there, or back to its width: the viewer's doing, kept where the pane persists. */
    readonly set: (next: boolean) => void;
}

/**
 * Whether a described pane is taken to the frame's whole body (`BuilderFrameDock.whole`, a hand test, 8 Dec 2026): the
 * viewer's choice, kept as its collapse is where the pane persists — never for a pane that does not offer the step.
 *
 * @param key - The pane's storage key
 * @param dock - The pane, when the frame draws one
 * @returns The state, and its setter
 */
function usePaneWhole(key: string, dock: BuilderFrameDock | undefined): PaneWhole {
    const offers = dock?.whole === true;
    const persist = dock?.persist ?? "none";
    const choice = useMemo(() => !offers || persist === "none" ? undefined
        : kept(`${key}.dock.whole`, keptFlag, { where: persist === "session" ? "tab" : "browser" }), [key, offers, persist]);
    const [own, setOwn] = useState<boolean>(() => choice?.read() ?? false);
    const set = useCallback((next: boolean) => {
        setOwn(next);
        choice?.write(next);
    }, [choice]);
    return { whole: offers && own, set };
}

/**
 * A pane as the placement rule weighs it.
 *
 * @param pane - The pane
 * @param open - Its width open (an element pane's as drawn), in px
 * @param collapsed - Whether it is collapsed
 * @param whole - Whether it is taken to the frame's whole body, open
 * @returns Its weight
 */
function weightOf(pane: BuilderFramePane | undefined, open: number, collapsed: boolean, whole: boolean): PaneWeight | undefined {
    if (pane === undefined) return undefined;
    if (isElementPane(pane)) return { mode: "pinned", open, rail: open, collapsed: false };
    return { mode: modeOf(pane), open, rail: RAIL, collapsed, whole };
}

/**
 * How a described pane is set: one that never collapses is always pinned.
 *
 * @param dock - The pane
 * @returns Its mode
 */
function modeOf(dock: BuilderFrameDock): PaneMode {
    return dock.collapsible === false ? "pinned" : dock.mode ?? "auto";
}

/**
 * Where the panes sit before the frame has measured itself: as on a wide
 * frame — `auto` pinned, the rest as their hosts set them.
 *
 * @param start - The start pane
 * @param end - The end pane
 * @returns Each pane's place
 */
function unmeasured(start: BuilderFramePane | undefined, end: BuilderFramePane | undefined): PanePlacements {
    const at = (pane: BuilderFramePane | undefined): PanePlacement | undefined =>
        pane === undefined ? undefined : isElementPane(pane) || modeOf(pane) !== "overlay" ? "pinned" : "overlay";
    return { start: at(start), end: at(end) };
}

/**
 * Tells the frame whether a drag is under way, while an overlay pane or a phone's drawer is open (#1594): it steps off
 * main and the scrim lifts for it, and nothing else of the frame moves for a drag, so a frame with neither open draws
 * nothing as one starts and ends.
 *
 * @param props - Where it tells the frame
 * @returns Nothing: it listens
 */
function OverlayDragWatch({ onDragging }: { onDragging: (dragging: boolean) => void }): null {
    const active = useDragLayerOptional()?.active ?? false;
    useLayoutEffect(() => {
        onDragging(active);
        return () => onDragging(false);
    }, [active, onDragging]);
    return null;
}

/**
 * Lays a builder-style component out — see the module docs.
 *
 * @param props - The regions, the panes and the frame's options ({@link BuilderFrameProps})
 * @returns The frame
 */
export function BuilderFrame(props: BuilderFrameProps) {
    const { children, toolbar, banners, start, end, footer, storageKey, label, ref, rootCss, rootProps, toolbarRef, panesRef, onKeyDown, loading, busy, liveFooter, phonePanel, phoneViews } = props;
    const formatters = useFormatters();
    const minMain = props.minMain ?? MIN_MAIN;
    const loadingPitch = props.loadingPitch ?? DEFAULT_LOADING_PITCH;
    const styles = useSlotStyles("builderFrame") as Styles;
    // Whether a drag is under way: heard only while an overlay pane or a phone's drawer is open, all it moves (`OverlayDragWatch`).
    const [dragging, setDragging] = useState(false);

    const startDock = start !== undefined && !isElementPane(start) ? start : undefined;
    const endDock = end !== undefined && !isElementPane(end) ? end : undefined;
    const dockOf = (side: Side) => (side === "start" ? startDock : endDock);

    // Panes the frame closed as they started to overlay for lack of room —
    // opened again once they are pinned again, unless opened or closed meanwhile.
    const autoClosed = useRef(new Set<Side>());
    // Panes the frame closed at first measure for `defaultCollapsedBelow` (#1820) —
    // opened again once the frame widens to that width and pins them, unless opened or closed meanwhile.
    const belowClosed = useRef(new Set<Side>());
    // The pane opened last: the one kept open when both would overlay open.
    const lastOpened = useRef<Side | undefined>(undefined);
    // The pane the viewer has just stepped back from the whole body: open where the frame now floats it — the viewer asked
    // for it at its width, which no narrowing threw over main — and read by the render that step makes alone.
    const leftWhole = useRef(new Set<Side>());
    const onHost = (side: Side, collapsed: boolean) => {
        autoClosed.current.delete(side);
        belowClosed.current.delete(side);
        if (!collapsed) lastOpened.current = side;
    };
    const startCollapse = usePaneCollapse(`${storageKey}.start`, startDock, (collapsed) => onHost("start", collapsed));
    const endCollapse = usePaneCollapse(`${storageKey}.end`, endDock, (collapsed) => onHost("end", collapsed));
    const collapseOf = (side: Side) => (side === "start" ? startCollapse : endCollapse);
    const startWhole = usePaneWhole(`${storageKey}.start`, startDock);
    const endWhole = usePaneWhole(`${storageKey}.end`, endDock);
    const wholeOf = (side: Side) => (side === "start" ? startWhole : endWhole);
    /** A pane collapsed or opened from the pane, by Esc, or by the scrim: the viewer's doing. */
    const toggled = (side: Side, collapsed: boolean) => {
        autoClosed.current.delete(side);
        belowClosed.current.delete(side);
        if (!collapsed) lastOpened.current = side;
        collapseOf(side).set(collapsed, "viewer");
    };
    // ── What the frame measures of itself ───────────────────────────────
    const rootRef = useRef<HTMLDivElement | null>(null);
    const [initialReady, setInitialReady] = useState(false);
    // Covered by the cold-load skeleton: until the first complete read has landed and its fonts with it.
    const covered = loading !== undefined && (loading || !initialReady);
    // A live footer stays out from under the skeleton, which ends at its top (geometry, measured before paint).
    const footerLive = covered && liveFooter === true && given(footer);
    const footerRef = useRef<HTMLDivElement | null>(null);
    const [footerHeight, setFooterHeight] = useState<number | undefined>(undefined);
    useLayoutEffect(() => {
        if (!footerLive) return undefined;
        const el = footerRef.current;
        if (el === null) return undefined;
        const read = () => setFooterHeight(el.getBoundingClientRect().height);
        read();
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(read);
        ro.observe(el);
        return () => ro.disconnect();
    }, [footerLive]);
    const slotRefs: Record<Side, MutableRefObject<HTMLDivElement | null>> = { start: useRef(null), end: useRef(null) };
    const probeRefs: Record<Side, MutableRefObject<HTMLDivElement | null>> = { start: useRef(null), end: useRef(null) };
    // Main, and each pane's sheet — what floats over main from its edge while the pane is open as an overlay: what of
    // main the panes leave in view.
    const mainRef = useRef<HTMLDivElement | null>(null);
    const sheetRefs: Record<Side, MutableRefObject<HTMLDivElement | null>> = { start: useRef(null), end: useRef(null) };
    const [measured, setMeasured] = useState<Measured | undefined>(undefined);
    const measuredRef = useRef(measured);
    measuredRef.current = measured;
    /** A pane's width open: its size, when that is a px length; else as its probe lays it out; an element pane's as drawn. */
    const openWidth = (side: Side, pane: BuilderFramePane | undefined): number => {
        if (pane === undefined) return 0;
        if (isElementPane(pane)) return slotRefs[side].current?.getBoundingClientRect().width ?? 0;
        return pxOf(pane.size ?? DEFAULT_SIZE) ?? probeRefs[side].current?.getBoundingClientRect().width ?? 0;
    };
    const measure = () => {
        const root = rootRef.current;
        if (root === null) return;
        const width = root.getBoundingClientRect().width;
        // A frame that is not laid out — hidden, or not in the page — keeps what it last measured.
        if (!(width > 0)) return;
        const next: Measured = { width, start: openWidth("start", start), end: openWidth("end", end) };
        const was = measuredRef.current;
        if (was !== undefined && Math.abs(was.width - next.width) <= MOVED_PX && Math.abs(was.start - next.start) <= MOVED_PX
            && Math.abs(was.end - next.end) <= MOVED_PX) return;
        measuredRef.current = next;
        setMeasured(next);
    };
    const measureRef = useRef(measure);
    measureRef.current = measure;
    // Measured after every render, before paint: a pane's size or its content may have
    // moved. It ends: a measure that has not moved sets nothing.
    useLayoutEffect(() => { measure(); });
    // Measure the real regions while covered. Wait for fonts only on the first
    // resolved window; later polling/edits never restart an initial-load delay.
    useLayoutEffect(() => {
        if (loading === undefined || loading || initialReady) return;
        let live = true;
        const finish = () => { if (live) setInitialReady(true); };
        const fonts = rootRef.current?.ownerDocument.fonts;
        if (fonts === undefined) finish();
        else void fonts.ready.then(finish, finish);
        return () => { live = false; };
    }, [loading, initialReady]);
    // A width change is taken before the frame paints at it, as the shared toolbar takes one.
    const observer = useRef<ResizeObserver | null>(null);
    const observed = useRef(new Set<Element>());
    useLayoutEffect(() => {
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(() => flushSync(() => measureRef.current()));
        observer.current = ro;
        if (rootRef.current !== null) ro.observe(rootRef.current);
        const seen = observed.current;
        return () => {
            ro.disconnect();
            observer.current = null;
            seen.clear();
        };
    }, []);
    // The probes and the element panes are watched as they come and go.
    useLayoutEffect(() => {
        const ro = observer.current;
        if (ro === null) return;
        const now = new Set<Element>();
        for (const side of SIDES) {
            const pane = side === "start" ? start : end;
            const watched = pane === undefined ? null : isElementPane(pane) ? slotRefs[side].current : probeRefs[side].current;
            if (watched !== null) now.add(watched);
        }
        for (const el of now) if (!observed.current.has(el)) ro.observe(el);
        for (const el of observed.current) if (!now.has(el)) ro.unobserve(el);
        observed.current = now;
    });

    // ── A phone's frame: the second row, the strip and the drawers ──────
    const phone = measured !== undefined && measured.width <= NARROW_FRAME;
    /** Whether an item is the second row's: on a phone, an item that draws one, from the narrowest frame it takes it at. */
    const inSecondRow = (it: ToolbarItem | false | null | undefined): it is ToolbarItem =>
        phone && !!it && it.secondRow !== undefined && (measured?.width ?? 0) >= (it.secondRowFrom ?? 0);
    // Which items the second row takes, by key: what the first row's items are made again by, never the width itself.
    const secondKeys = toolbar === undefined ? "" : toolbar.filter(inSecondRow).map((it) => it.key).join("\u0000");
    // The first row's items: on a phone, without those the second row draws, and each with a phone form drawing that
    // alone, in its order (FR2). The same array while neither moves, so the toolbar draws again only as its items do.
    const firstRow = useMemo(() => {
        if (toolbar === undefined || !phone) return toolbar;
        const moved = new Set(secondKeys === "" ? [] : secondKeys.split("\u0000"));
        const items = toolbar.filter((it): it is ToolbarItem => !!it && !moved.has(it.key));
        const phoned = items.map((it): ToolbarItem => it.phone === undefined ? it
            // In the phone forms' order: the views, the count, the rail's button, Search Records.
            : { key: it.key, forms: [it.phone.form], keep: it.keep, held: it.held, version: PHONE_FORM, grow: it.phone.grow, shrink: it.phone.shrink });
        const order = (it: ToolbarItem) => it.phone?.order ?? 0;
        const row = phoned.map((it, i) => ({ it, at: order(items[i]!), i })).sort((a, b) => a.at - b.at || a.i - b.i);
        // The controls placed by their order, the rail's button and Search Records, stand at the row's end with the
        // slack before them, as they do after the count line: where no view tabs take the slack and none of the
        // builder's own items ends the row, the first of them that does not give way leads the row's end cluster, and
        // those after it follow.
        const lead = row.some(({ it }) => it.grow === true || it.side === "end") ? -1 : row.findIndex(({ it, at }) => at > 0 && it.shrink !== true);
        return row.map(({ it }, k) => (lead >= 0 && k >= lead ? { ...it, side: "end" as const } : it));
    }, [toolbar, secondKeys, phone]);
    const secondRow = toolbar === undefined ? [] : toolbar.filter(inSecondRow).map((it) => ({ key: it.key, node: it.secondRow }));
    // The slot a toolbar item's full-height view draws itself in, over every region: the rail's Filters view (FR7).
    const [overlaySlot, setOverlaySlot] = useState<HTMLElement | null>(null);
    // The layer inside main where floating hints (such as chart tooltips) portal — above main's sticky chrome, under scrim and panes.
    const [mainLayer, setMainLayer] = useState<HTMLElement | null>(null);
    // The bottom panel's slots, where main's popovers and an open pane's draw (FR9): main's, and each pane's own.
    const [mainPanel, setMainPanel] = useState<HTMLElement | null>(null);
    const [startPanel, setStartPanel] = useState<HTMLElement | null>(null);
    const [endPanel, setEndPanel] = useState<HTMLElement | null>(null);
    // The band under the second row, where its items ask something (FR8).
    const [sessionBand, setSessionBand] = useState<HTMLElement | null>(null);
    const panelOf = (slot: HTMLElement | null) => (phone && phonePanel === true && !covered ? slot : null);
    const sessionRow = phone && secondRow.length > 0;
    // How far up main's foot a phone's footer laid over it reaches (`--builder-foot-inset`), for what main draws at its
    // foot — a Schematic's scale and minimap — to stand clear of it. Its band is measured whether it speaks or not, so
    // what stands clear of it stays put as a read or a notice comes and goes; a footer in the flow takes its own room. A
    // frame whose footer does not hang sets nothing: a wider frame's commits are its host's alone.
    const [footBand, setFootBand] = useState(0);
    const footHangs = phone && given(footer);
    const footInset = footHangs ? footBand : 0;
    useLayoutEffect(() => {
        const el = footerRef.current;
        if (!footHangs || el === null) return undefined;
        const read = () => {
            const band = el.getBoundingClientRect().height > MOVED_PX ? 0
                : [...el.children].reduce((sum, child) => sum + (child as HTMLElement).offsetHeight, 0);
            setFootBand((was) => (Math.abs(was - band) > MOVED_PX ? band : was));
        };
        if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") { read(); return undefined; }
        const ro = new ResizeObserver(read);
        // What the footer holds comes and goes with its host's state: each part of it watched as it does.
        const watch = () => {
            ro.disconnect();
            ro.observe(el);
            for (const child of el.children) ro.observe(child);
            read();
        };
        watch();
        const mo = new MutationObserver(watch);
        mo.observe(el, { childList: true });
        return () => { ro.disconnect(); mo.disconnect(); };
    }, [footHangs]);
    /** Whether a side's pane is a drawer: a described pane that collapses, on a phone — one that never does stays pinned. */
    const drawn = (side: Side) => phone && dockOf(side) !== undefined && dockOf(side)?.collapsible !== false;
    // The pane taken to the whole body: open, on a frame wider than a phone's — one at a time.
    const wholeAt = phone ? undefined : SIDES.find((side) => wholeOf(side).whole && !collapseOf(side).collapsed);
    /** Takes a pane to the whole body, or back to its width — the viewer's doing; the other pane leaves it. */
    const setWhole = (side: Side, next: boolean) => {
        if (next) {
            for (const other of SIDES) if (other !== side && wholeOf(other).whole) wholeOf(other).set(false);
        } else if (wholeAt === side) {
            leftWhole.current.add(side);
        }
        wholeOf(side).set(next);
    };

    // ── Where each pane sits, and how wide it is open ───────────────────
    const startWeight = measured === undefined ? undefined : weightOf(start, measured.start, startCollapse.collapsed, wholeAt === "start");
    const endWeight = measured === undefined ? undefined : weightOf(end, measured.end, endCollapse.collapsed, wholeAt === "end");
    const placement: PanePlacements = measured === undefined
        ? unmeasured(start, end)
        : placePanes(measured.width, startWeight, endWeight, minMain);
    // An open overlay pane leaves a strip of main beside it; until the frame has measured itself, a pane is its size.
    const widths: PaneWidths | undefined = measured === undefined ? undefined : paneWidths(measured.width, startWeight, endWeight, placement);
    /**
     * How wide a side's pane stands in the flow: its rail while it is collapsed or floats over main, its width while it is
     * pinned open, an element pane's as drawn — none on a phone, whose panes are views over the builder, nor with no pane.
     * Where a pane taken to the whole body begins and ends, and what main's width is.
     */
    const flowOf = (side: Side): number => {
        const pane = side === "start" ? start : end;
        if (pane === undefined || drawn(side)) return 0;
        if (isElementPane(pane)) return measured?.[side] ?? 0;
        if (placement[side] === "overlay" || collapseOf(side).collapsed) return RAIL;
        return pxOf(pane.size ?? DEFAULT_SIZE) ?? measured?.[side] ?? 0;
    };
    // An `auto` pane that starts to overlay closes; once pinned again, it opens
    // again. Then, on the states as they will stand, one overlay pane is open
    // at a time: the one opened last.
    const placed = useRef<PanePlacements>({ start: undefined, end: undefined });
    // Whether each pane's width-based opening default (`defaultCollapsedBelow`) has been decided on first measure (#1820).
    const defaultBelowApplied = useRef<Record<Side, boolean>>({ start: false, end: false });
    useLayoutEffect(() => {
        const was = placed.current;
        placed.current = placement;
        const collapsed: Record<Side, boolean> = { start: startCollapse.collapsed, end: endCollapse.collapsed };
        if (measured !== undefined) {
            for (const side of SIDES) {
                const dock = dockOf(side);
                if (dock === undefined) continue;
                if (!defaultBelowApplied.current[side]) {
                    defaultBelowApplied.current[side] = true;
                    if (dock.collapsible !== false && dock.defaultCollapsedBelow !== undefined
                        && dock.collapsed === undefined && dock.defaultCollapsed === undefined
                        && !collapseOf(side).persisted && measured.width < dock.defaultCollapsedBelow && !collapsed[side]) {
                        belowClosed.current.add(side);
                        collapsed[side] = true;
                        collapseOf(side).set(true, "frame");
                    }
                } else if (belowClosed.current.has(side) && dock.defaultCollapsedBelow !== undefined
                    && measured.width >= dock.defaultCollapsedBelow && placement[side] === "pinned") {
                    belowClosed.current.delete(side);
                    autoClosed.current.delete(side);
                    collapsed[side] = false;
                    collapseOf(side).set(false, "frame");
                }
            }
        }
        for (const side of SIDES) {
            const dock = dockOf(side);
            if (dock === undefined || modeOf(dock) !== "auto") continue;
            if (placement[side] === "overlay" && was[side] !== "overlay" && !collapsed[side]) {
                // Stepped back from the whole body by the viewer to a width the frame floats it at: open, the pane open last.
                if (leftWhole.current.has(side)) {
                    lastOpened.current = side;
                    continue;
                }
                autoClosed.current.add(side);
                collapsed[side] = true;
                collapseOf(side).set(true, "frame");
            } else if (placement[side] === "pinned" && was[side] === "overlay" && autoClosed.current.has(side) && !belowClosed.current.has(side)) {
                autoClosed.current.delete(side);
                collapsed[side] = false;
                collapseOf(side).set(false, "frame");
            }
        }
        // …but a pane taken to the whole body floats over main alone, and the other may float open over it beside it.
        if (placement.start === "overlay" && placement.end === "overlay" && startDock !== undefined && endDock !== undefined
            && !collapsed.start && !collapsed.end && wholeAt === undefined) {
            const close: Side = lastOpened.current === "end" ? "start" : "end";
            autoClosed.current.delete(close);
            collapseOf(close).set(true, "frame");
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- a change of width, place or a pane's state is what this answers.
    }, [measured?.width, placement.start, placement.end, startCollapse.collapsed, endCollapse.collapsed]);
    // A step back from the whole body is answered by the render it makes, and by no later one.
    useLayoutEffect(() => { leftWhole.current.clear(); });

    /** The overlay pane that is open, if one is. */
    const openOverlay = SIDES.find((side) => placement[side] === "overlay" && dockOf(side) !== undefined && !collapseOf(side).collapsed);
    const openDock = openOverlay === undefined ? undefined : dockOf(openOverlay);
    // What a drag moves: the open overlay pane, or a phone's open drawer, which a pane is there whatever its placement.
    const dragMoves = openOverlay !== undefined || SIDES.some((side) => drawn(side) && !collapseOf(side).collapsed);
    // A phone's open pane, a view over the whole builder: it needs no scrim.
    const phoneDrawer = openOverlay !== undefined && drawn(openOverlay) ? openOverlay : undefined;
    // The scrim: while an overlay pane is open for lack of room — an `auto` pane overlaying, or any at 560px and narrower.
    const scrim = openDock !== undefined && !dragging && phoneDrawer === undefined
        && (modeOf(openDock) === "auto" || (measured !== undefined && measured.width <= NARROW_FRAME));

    // ── The focus, back on a closed pane's rail ─────────────────────────
    // The pane draws its rail in the render that closes it; the rail's
    // control leads it — the expand control, alone on its bar.
    const railFocus = useRef<Side | undefined>(undefined);
    useLayoutEffect(() => {
        const side = railFocus.current;
        if (side === undefined) return;
        railFocus.current = undefined;
        if (drawn(side)) {
            const dock = dockOf(side);
            const key = dock?.phoneTabs === undefined ? side : `${side}:${dock.tab ?? dock.phoneTabs[0]?.key}`;
            rootRef.current?.querySelector<HTMLElement>(`[data-pane-tab="${key}"]`)?.focus({ preventScroll: true });
        }
        else slotRefs[side].current?.querySelector<HTMLElement>(":scope > * > [data-collapsed] > :first-child > button")?.focus();
    });
    // A drawer opened from its tab, or an overlay pane from its rail, takes the focus: its open tab, or its first control —
    // unless what it holds took the focus as it opened, a field an issue gone to names: the pane reports its opening a
    // microtask after it shows.
    const drawerFocus = useRef<Side | undefined>(undefined);
    useLayoutEffect(() => {
        const side = drawerFocus.current;
        if (side === undefined) return;
        drawerFocus.current = undefined;
        const drawer = slotRefs[side].current;
        if (drawer === null || drawer.contains(drawer.ownerDocument.activeElement)) return;
        (drawer.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? drawer.querySelector<HTMLElement>("button, [href], input, [tabindex]"))?.focus({ preventScroll: true });
    });
    // A pane opened or closed from code (#1585) — by its host (`panesRef`), or by what it holds (`FramePane`) — as its rail
    // and its collapse do, the viewer's doing. Opened, it leaves the focus where the viewer has it, the field asked for
    // taking it as it shows; on a phone, whose view covers main, the focus moves in, as the strip tab's press moves it, and
    // a pane only revealed stays closed. Closed by what it holds, the focus in it goes back to its rail, or its strip tab.
    // What of main they leave in view, asked from code, is main's box less each overlay pane's sheet open over it, as it is
    // drawn — off main while a drag is under way; a phone's pane, a view over the whole builder, is no pane beside main.
    const fromCode = useRef<{ open: (side: Side, reveal: boolean) => void; close: (side: Side) => void; shown: BuilderFramePanes["mainShown"] }>({
        open: () => undefined, close: () => undefined, shown: () => undefined,
    });
    fromCode.current = {
        open: (side, reveal) => {
            if (dockOf(side) === undefined || !collapseOf(side).collapsed) return;
            if (drawn(side)) {
                if (reveal) return;
                drawerFocus.current = side;
            }
            toggled(side, false);
        },
        close: (side) => {
            if (dockOf(side) === undefined || collapseOf(side).collapsed) return;
            if (slotRefs[side].current?.contains(rootRef.current?.ownerDocument.activeElement ?? null) === true) railFocus.current = side;
            toggled(side, true);
        },
        shown: () => {
            const main = mainRef.current?.getBoundingClientRect();
            if (main === undefined) return undefined;
            const over = (side: Side) => dockOf(side) !== undefined && !drawn(side) && (placement[side] === "overlay" || wholeAt === side) && !collapseOf(side).collapsed
                ? sheetRefs[side].current?.getBoundingClientRect() : undefined;
            return { left: Math.max(main.left, over("start")?.right ?? main.left), top: main.top, right: Math.min(main.right, over("end")?.left ?? main.right), bottom: main.bottom };
        },
    };
    useImperativeHandle(panesRef, (): BuilderFramePanes => ({
        open: (side) => fromCode.current.open(side, false),
        reveal: (side) => fromCode.current.open(side, true),
        close: (side) => fromCode.current.close(side),
        mainShown: () => fromCode.current.shown(),
    }), []);
    const paneHandles = useMemo((): Record<Side, FramePaneHandle> => ({
        start: { open: () => fromCode.current.open("start", false), close: () => fromCode.current.close("start") },
        end: { open: () => fromCode.current.open("end", false), close: () => fromCode.current.close("end") },
    }), []);
    /** A strip tab: its drawer opens, or, open, closes; one of the pane's own tabs opens it there. */
    const onPaneTab = (side: Side, tab?: string) => {
        const open = !collapseOf(side).collapsed;
        const dock = dockOf(side);
        if (tab !== undefined && open && dock?.tab !== tab) { dock?.onTabChange?.(tab); return; }
        if (tab !== undefined && !open) dock?.onTabChange?.(tab);
        if (open) railFocus.current = side;
        else drawerFocus.current = side;
        toggled(side, open);
    };

    // Esc closes the open overlay pane before anything else in the frame hears it. A drag's
    // Esc is the drag's, and a layer portaled out of the frame's regions — a popover, a menu —
    // takes its own, as it does with the key already handled; so does a layer laid in a region
    // that takes Esc itself and says so (`data-escape-layer`: a Chooser laid in a pane).
    const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Escape" || event.defaultPrevented || dragging || (openOverlay === undefined && wholeAt === undefined)) return;
        const region = event.target instanceof Element ? event.target.closest("[data-frame-slot]") : null;
        if (region === null || region.closest("[data-builder-frame]") !== rootRef.current) return;
        if (escapeTakenWithin(event.nativeEvent, region)) return;
        event.preventDefault();
        event.stopPropagation();
        // The other pane floating open beside one taken to the whole body closes first: it is over it. Then the pane taken
        // there steps back to its width.
        if (openOverlay !== undefined && openOverlay !== wholeAt) {
            railFocus.current = openOverlay;
            toggled(openOverlay, true);
            return;
        }
        if (wholeAt !== undefined) setWhole(wholeAt, false);
    };
    // A phone's pane is a view over the builder: Esc closes it wherever the focus is, as the Filters view's does.
    useViewEscape(phone && openOverlay !== undefined && !dragging, () => {
        if (openOverlay === undefined) return;
        railFocus.current = openOverlay;
        toggled(openOverlay, true);
    });
    // ── A pane's geometry moving: its bodies under the placeholder, main's content laid out once ───────
    // Where a pane stands, as what moves it: open or not, taken to the whole body or not, how it is placed — and, taken
    // there, where the other pane's edge is (a hand test, 8 Dec 2026).
    const geometryOf = (side: Side): string => [collapseOf(side).collapsed, wholeAt === side, placement[side] ?? "",
        wholeAt === side ? flowOf(side === "start" ? "end" : "start") : ""].join("|");
    const geometry: Readonly<Record<Side, string>> = { start: geometryOf("start"), end: geometryOf("end") };
    const geometryNow = useRef(geometry);
    geometryNow.current = geometry;
    // Where each pane last came to rest; `undefined` until the frame has measured itself, when it rests where it stands.
    const [settled, setSettled] = useState<Readonly<Record<Side, string | undefined>>>({ start: undefined, end: undefined });
    // A page that can tell when a motion has played: jsdom has no animations, and draws no placeholder.
    const animates = typeof document !== "undefined" && typeof (document.documentElement as { getAnimations?: unknown }).getAnimations === "function";
    /**
     * Whether a pane waits under the placeholder: open, and moved since it last came to rest — in the very render that
     * moves it, so nothing lays its bodies out at their new width before they show (the frame's own measure would).
     */
    const settlingOf = (side: Side): boolean => animates && measured !== undefined && !covered && settled[side] !== undefined
        && settled[side] !== geometry[side] && dockOf(side) !== undefined && !drawn(side) && !collapseOf(side).collapsed;
    // The control in a pane's body that had the keyboard last: given it again once the pane has come to rest, where its
    // body going under the placeholder took it.
    const focusedIn = useRef<Record<Side, HTMLElement | undefined>>({ start: undefined, end: undefined });
    const waits = useRef<Record<Side, string | undefined>>({ start: undefined, end: undefined });
    const [mainHold, setMainHold] = useState<number | undefined>(undefined);
    const holdRuns = useRef(0);
    const flowWas = useRef<number | undefined>(undefined);
    // After every render, as the frame's measure is: it sets nothing unless a pane has moved from where it last came to
    // rest, or what the panes take of the flow has moved — each set compared first with what it sets.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs after every render by design, as above.
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (root === null || measured === undefined || covered) return;
        // Every motion of these elements played — or cancelled, which ends it as surely.
        const played = (els: readonly (Element | null)[]) => Promise.all(els.flatMap((el) => (el === null ? [] : el.getAnimations()))
            .map((motion) => motion.finished.then(() => undefined, () => undefined)));
        // …and a frame drawn after it: what the pane shows as it lands is painted before its bodies are laid out.
        const drawnFrame = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        for (const side of SIDES) {
            const now = geometry[side];
            // At rest where it stands, or brought to rest there at once: a wait for where it stood before waits for nothing,
            // so the pane coming back there later waits again.
            if (settled[side] === now) {
                waits.current[side] = undefined;
                continue;
            }
            // First seen, collapsed — its rail — a phone's view, or on a page that cannot tell a motion has played: at rest.
            if (!settlingOf(side)) {
                waits.current[side] = undefined;
                setSettled((held) => (held[side] === now ? held : { ...held, [side]: now }));
                continue;
            }
            if (waits.current[side] === now) continue;
            waits.current[side] = now;
            const sheet = sheetRefs[side].current;
            const field = focusedIn.current[side];
            const lost = field !== undefined && sheet !== null && sheet.contains(field)
                && !field.contains(root.ownerDocument.activeElement) && root.ownerDocument.activeElement === root.ownerDocument.body;
            void played([slotRefs.start.current, slotRefs.end.current, sheet]).then(drawnFrame).then(() => {
                // Moved again meanwhile: the wait for where it moved to brings it to rest — and this one waits for nothing
                // now. Left marked, the pane coming back to where it stood waited on it, and stayed under the placeholder:
                // the Library a frame narrowed to 600 floated open for an instant and closed, opened again from its rail.
                if (geometryNow.current[side] !== now) {
                    if (waits.current[side] === now) waits.current[side] = undefined;
                    return;
                }
                waits.current[side] = undefined;
                setSettled((held) => (held[side] === now ? held : { ...held, [side]: now }));
                if (lost) requestAnimationFrame(() => { if (field.isConnected) field.focus({ preventScroll: true }); });
            });
        }
        // Main's width moving with a pinned pane's: what main holds keeps the wider of main's widths until the motion has
        // played, laid out once.
        if (!animates) return;
        const flow = flowOf("start") + flowOf("end");
        const flowBefore = flowWas.current;
        flowWas.current = flow;
        const main = mainRef.current;
        if (phone || main === null || flowBefore === undefined || Math.abs(flowBefore - flow) <= MOVED_PX) return;
        const slots = [slotRefs.start.current, slotRefs.end.current];
        if (!slots.some((slot) => slot !== null && slot.getAnimations().length > 0)) return;
        const run = ++holdRuns.current;
        setMainHold(Math.max(main.getBoundingClientRect().width, measured.width - flow));
        void played(slots).then(() => { if (holdRuns.current === run) setMainHold(undefined); });
    });
    /** What a pane shows in its bodies' place while its geometry moves: the cold load's static bars. */
    const settlePlaceholder = (
        <Box css={styles.loadingBody} data-pane-settle="" aria-hidden>
            {Array.from({ length: SETTLE_ROWS }, (_, i) => (
                <Box key={i} css={styles.loadingRow}>
                    <Skeleton css={[styles.loadingLine, styles.loadingCell]} /><Skeleton css={[styles.loadingLine, styles.loadingCell]} />
                </Box>
            ))}
        </Box>
    );

    // A tap on the scrim closes the pane; the focus, if it was in the pane, goes back to its rail.
    const onScrim = () => {
        if (openOverlay === undefined) return;
        const active = rootRef.current?.ownerDocument.activeElement ?? null;
        if (slotRefs[openOverlay].current?.contains(active) === true) railFocus.current = openOverlay;
        toggled(openOverlay, true);
    };

    const setRoot = useCallback((el: HTMLDivElement | null) => {
        rootRef.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref !== null && ref !== undefined) (ref as MutableRefObject<HTMLDivElement | null>).current = el;
    }, [ref]);

    const pane = (side: Side, described: BuilderFramePane) => {
        if (isElementPane(described)) {
            return (
                <Box ref={slotRefs[side]} css={styles.pane} data-frame-slot={side} data-pane-mode="pinned">
                    {described.element}
                </Box>
            );
        }
        const placedAt = placement[side] ?? "pinned";
        const collapsed = collapseOf(side).collapsed;
        const size = described.size ?? DEFAULT_SIZE;
        // Taken to the whole body: over main, from its edge to the other pane's, its slot keeping its place in the flow.
        const wide = wholeAt === side;
        const floating = placedAt === "overlay" && !collapsed && !wide;
        // Where it begins and ends, taken there: the other pane's edge, as it stands in the flow (the slot's geometry).
        const edges = wide ? {
            "--pane-whole-start": `${side === "end" ? flowOf("start") : 0}px`,
            "--pane-whole-end": `${side === "start" ? flowOf("end") : 0}px`,
        } : undefined;
        // Floating, as wide as the placement leaves it room for.
        const sheetWidth = widths?.[side];
        // Off main, toward its own edge, while a drag is under way.
        const aside = floating && dragging ? (side === "start" ? "translateX(-100%)" : "translateX(100%)") : undefined;
        return (
            <Box ref={slotRefs[side]} css={styles.pane} data-frame-slot={side} data-pane-mode={placedAt}
                data-collapsed={collapsed ? "" : undefined} data-pane-whole={wide ? "" : undefined}
                style={{ width: placedAt === "overlay" || collapsed ? `${RAIL}px` : size, ...edges } as CSSProperties}>
                <Box ref={sheetRefs[side]} css={styles.sheet} style={floating ? { width: sheetWidth === undefined ? size : `${sheetWidth}px`, transform: aside } : undefined}
                    onFocus={(event) => { if (event.target instanceof HTMLElement && event.target.closest("[data-dock-body]") !== null) focusedIn.current[side] = event.target; }}>
                    <FramePane.Provider value={paneHandles[side]}>
                    <DockPane
                        storageKey={`${storageKey}.${side}`}
                        side={side}
                        surface="shell"
                        expandedSize="100%"
                        railSize="100%"
                        label={described.label}
                        icon={described.icon}
                        badge={described.badge}
                        mark={described.mark}
                        detail={described.detail}
                        active={described.active}
                        tabs={described.tabs}
                        body={described.body}
                        tab={described.tab}
                        onTabChange={described.onTabChange}
                        collapsible={described.collapsible}
                        collapsed={collapsed}
                        settling={settlingOf(side) ? settlePlaceholder : undefined}
                        whole={wide}
                        onWholeChange={described.whole === true ? (next) => setWhole(side, next) : undefined}
                        onCollapsedChange={(next) => {
                            // The viewer's press — its rail's control or its tile, its collapse: no host presses them, opening
                            // a pane from code through `panesRef` (#1585). The control pressed goes with the change, and the
                            // focus on it with it: opened from its rail, an overlay pane takes the focus, so Esc reaches it;
                            // closed by its own collapse, it gives the focus back to its rail, as Esc does.
                            if (placedAt === "overlay") {
                                if (next) railFocus.current = side;
                                else drawerFocus.current = side;
                            }
                            toggled(side, next);
                        }}
                    />
                    </FramePane.Provider>
                </Box>
                {pxOf(size) === undefined && <Box ref={probeRefs[side]} css={styles.probe} style={{ width: size }} aria-hidden />}
            </Box>
        );
    };

    /** A described pane on a phone: a drawer up from the strip, mounted closed so its tab and bodies keep. */
    const drawer = (side: Side, dock: BuilderFrameDock) => {
        const open = !collapseOf(side).collapsed;
        return (
            <Box key={side} ref={slotRefs[side]} css={styles.drawer} id={`${storageKey}.${side}.drawer`} data-frame-slot={side} data-frame-drawer=""
                data-open={open ? "" : undefined} data-aside={open && dragging ? "" : undefined} role="region" aria-label={dock.label}
                inert={!open} aria-hidden={open ? undefined : true}>
                {/* A tray whose collapse points down, toward the strip; it is drawn collapsed only while the drawer is closed.
                    What it holds is told it is in a phone's drawer: a pane's phone form (SH12). */}
                <FrameDrawer.Provider value={true}>
                <FrameOverlaySlot.Provider value={phoneViews === true && !covered ? overlaySlot : null}>
                <FrameBottomPanel.Provider value={panelOf(side === "start" ? startPanel : endPanel)}>
                <FramePane.Provider value={paneHandles[side]}>
                <DockPane
                    storageKey={`${storageKey}.${side}`}
                    orientation="vertical"
                    side="end"
                    surface="shell"
                    expandedSize="100%"
                    railSize="100%"
                    label={dock.label}
                    icon={dock.icon}
                    tabs={dock.tabs}
                    body={dock.body}
                    tab={dock.tab}
                    onTabChange={dock.onTabChange}
                    collapsed={!open}
                    onCollapsedChange={(next) => { if (next) { railFocus.current = side; toggled(side, true); } }}
                />
                </FramePane.Provider>
                </FrameBottomPanel.Provider>
                </FrameOverlaySlot.Provider>
                </FrameDrawer.Provider>
                {phonePanel === true && <Box ref={side === "start" ? setStartPanel : setEndPanel} css={styles.bottomPanel} data-frame-slot="bottomPanel" />}
            </Box>
        );
    };
    const paneTab = (side: Side, dock: BuilderFrameDock) => {
        const open = !collapseOf(side).collapsed;
        const meta = dock.detail ?? (dock.badge === undefined || dock.badge === "" ? undefined
            : typeof dock.badge === "number" ? formatters.compact(dock.badge) : dock.badge);
        return (
            <chakra.button key={side} type="button" role="tab" css={styles.paneTab} data-pane-tab={side} aria-selected={open}
                aria-controls={`${storageKey}.${side}.drawer`} data-active={dock.active === true ? "" : undefined} onClick={() => onPaneTab(side)}>
                {dock.icon !== undefined && <Box as="span" css={styles.paneTabIcon}><FontAwesomeIcon icon={dock.icon as IconName} /></Box>}
                <Box as="span" css={styles.paneTabLabel}>{dock.label}</Box>
                {meta !== undefined && <>{" "}<Box as="span" css={styles.paneTabMeta}>{meta}</Box></>}
                {dock.mark !== undefined && <Box as="span" css={styles.paneTabMark} role="img" aria-label={dock.mark.label} data-tone={dock.mark.tone}>
                    <FontAwesomeIcon icon={dock.mark.icon as IconName} />
                </Box>}
            </chakra.button>
        );
    };
    /** One of a pane's own tabs on the strip (`BuilderFrameDock.phoneTabs`). */
    const ownTab = (side: Side, dock: BuilderFrameDock, tab: NonNullable<BuilderFrameDock["phoneTabs"]>[number]) => {
        const selected = !collapseOf(side).collapsed && dock.tab === tab.key;
        return (
            <chakra.button key={`${side}:${tab.key}`} type="button" role="tab" css={styles.paneTab} data-pane-tab={`${side}:${tab.key}`} aria-selected={selected}
                aria-controls={`${storageKey}.${side}.drawer`} onClick={() => onPaneTab(side, tab.key)}>
                {tab.icon !== undefined && <Box as="span" css={styles.paneTabIcon}><FontAwesomeIcon icon={tab.icon as IconName} /></Box>}
                <Box as="span" css={styles.paneTabLabel}>{tab.label}</Box>
                {tab.detail !== undefined && <>{" "}<Box as="span" css={styles.paneTabMeta}>{tab.detail}</Box></>}
            </chakra.button>
        );
    };
    const strip = SIDES.flatMap((side) => {
        const dock = dockOf(side);
        if (dock === undefined || !drawn(side)) return [];
        return dock.phoneTabs === undefined ? [paneTab(side, dock)] : dock.phoneTabs.map((tab) => ownTab(side, dock, tab));
    });

    return (
        <Box ref={setRoot} css={rootCss === undefined ? styles.root : [styles.root, rootCss]} {...rootProps}
            data-builder-frame="" data-phone={phone ? "" : undefined} data-loading={covered ? "" : undefined} aria-busy={loading === undefined ? undefined : covered}
            {...(label !== undefined ? { role: "group", "aria-label": label } : {})}
            onKeyDownCapture={onKeyDownCapture} onKeyDown={onKeyDown}>
            {dragMoves && <OverlayDragWatch onDragging={setDragging} />}
            <FramePhoneLayer.Provider value={phone && !covered ? overlaySlot : null}>
            {toolbar !== undefined && (
                <Box ref={toolbarRef} css={styles.toolbar} data-frame-slot="toolbar" inert={covered} aria-hidden={covered ? true : undefined}>
                    <FrameOverlaySlot.Provider value={phone && !covered ? overlaySlot : null}>
                        <Toolbar items={firstRow ?? toolbar} gap={phone ? "none" : undefined} />
                    </FrameOverlaySlot.Provider>
                </Box>
            )}
            {/* A phone's second row: each item's own, in item order (FR6). */}
            {sessionRow && (
                <Box css={styles.sessionRow} data-frame-slot="sessionRow" inert={covered} aria-hidden={covered ? true : undefined}>
                    <FrameSessionBand.Provider value={!covered ? sessionBand : null}>
                        <FrameBottomPanel.Provider value={!covered ? mainPanel : null}>
                            {secondRow.map(({ key, node }) => <Fragment key={key}>{node}</Fragment>)}
                        </FrameBottomPanel.Provider>
                    </FrameSessionBand.Provider>
                </Box>
            )}
            {sessionRow && <Box ref={setSessionBand} css={styles.sessionBand} data-frame-slot="sessionBand" inert={covered} aria-hidden={covered ? true : undefined} />}
            {given(banners) && <Box css={styles.banners} data-frame-slot="banners" inert={covered} aria-hidden={covered ? true : undefined}>{banners}</Box>}
            <Box css={styles.body} data-frame-slot="body" inert={covered} aria-hidden={covered ? true : undefined}>
                {start !== undefined && !drawn("start") && pane("start", start)}
                {/* The region a read after cold load is in flight for (#1398, CL12): nothing covered, main busy. */}
                <Box ref={mainRef} css={styles.main} data-frame-slot="main" aria-busy={busy === undefined ? undefined : busy && !covered}
                    inert={wholeAt !== undefined ? true : undefined} aria-hidden={wholeAt !== undefined ? true : undefined}
                    data-holding={mainHold !== undefined ? "" : undefined}
                    style={footInset > 0 || mainHold !== undefined ? {
                        ...(footInset > 0 ? { "--builder-foot-inset": `${footInset}px` } : {}),
                        ...(mainHold !== undefined ? { "--frame-main-hold": `${mainHold}px` } : {}),
                    } as CSSProperties : undefined}>
                    {/* Whether a pane taken to the whole body covers main, inert under it: what main holds keeps to what it read while seen. */}
                    <FrameMainCovered.Provider value={wholeAt !== undefined}>
                    <FrameMainLayer.Provider value={mainLayer}>
                        <FrameOverlaySlot.Provider value={phoneViews === true && !covered ? overlaySlot : null}>
                            <FrameBottomPanel.Provider value={panelOf(mainPanel)}>{children}</FrameBottomPanel.Provider>
                        </FrameOverlaySlot.Provider>
                    </FrameMainLayer.Provider>
                    </FrameMainCovered.Provider>
                    <Box ref={setMainLayer} css={styles.mainLayer} data-frame-main-layer="" />
                    {scrim && <Box css={styles.scrim} data-scrim="" aria-hidden onClick={onScrim} />}
                </Box>
                {end !== undefined && !drawn("end") && pane("end", end)}
            </Box>
            {phone && <Box ref={setMainPanel} css={styles.bottomPanel} data-frame-slot="bottomPanel" inert={covered} aria-hidden={covered ? true : undefined} />}
            {strip.length > 0 && (
                <Box css={styles.paneStrip} data-frame-slot="paneStrip" role="tablist" aria-label={label === undefined ? "Panes" : `${label} panes`}
                    inert={covered} aria-hidden={covered ? true : undefined}>
                    {strip}
                </Box>
            )}
            {given(footer) && (
                <Box ref={footerRef} css={styles.footer} data-frame-slot="footer" data-frame-live={footerLive ? "" : undefined}
                    inert={covered && !footerLive} aria-hidden={covered && !footerLive ? true : undefined}>
                    {footer}
                </Box>
            )}
            {/* A phone's panes: each a view over the whole builder, edge to edge, as the Filters view is (ruled 3 Nov 2026,
                in place of FR5's drawer). */}
            {SIDES.map((side) => {
                const dock = dockOf(side);
                return dock !== undefined && drawn(side) ? drawer(side, dock) : null;
            })}
            {/* A phone's view over the whole builder, a toolbar item's (FR7): empty, it takes no pointer. */}
            </FramePhoneLayer.Provider>
            {phone && <Box ref={setOverlaySlot} css={styles.overlay} data-frame-slot="overlay" inert={covered} aria-hidden={covered ? true : undefined} />}
            {covered && <Box css={styles.loading} data-builder-loading="" role="status" aria-label={label === undefined ? "Loading builder" : `Loading ${label}`}
                style={{ "--builder-loading-pitch": `${loadingPitch}px`, ...(footerLive ? { bottom: `${footerHeight ?? 0}px` } : {}) } as CSSProperties}>
                {toolbar !== undefined && <Box css={[styles.toolbar, styles.loadingBar]} aria-hidden>
                    <Skeleton css={styles.loadingLine} /><Skeleton css={styles.loadingLine} /><Skeleton css={styles.loadingLine} />
                </Box>}
                <Box css={styles.loadingBody} aria-hidden>{Array.from({ length: LOADING_ROWS }, (_, i) => <Box key={i} css={styles.loadingRow} data-builder-loading-row="">
                    <Skeleton css={[styles.loadingLine, styles.loadingCell]} /><Skeleton css={[styles.loadingLine, styles.loadingCell]} /><Skeleton css={[styles.loadingLine, styles.loadingCell]} />
                </Box>)}</Box>
                {given(footer) && !footerLive && <Box css={styles.loadingFooter} aria-hidden><Skeleton css={styles.loadingLine} /></Box>}
            </Box>}
        </Box>
    );
}
