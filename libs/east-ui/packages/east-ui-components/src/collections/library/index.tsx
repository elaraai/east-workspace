/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import {
    Avatar as ChakraAvatar, Box, Button, chakra, Menu as ChakraMenu, Skeleton, VisuallyHidden, useRecipe, useSlotRecipe, type SystemStyleObject,
} from "@chakra-ui/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowRight, faCheck, faFilter, faGrip, faGripVertical, faLayerGroup, faList, faMagnifyingGlass, faPlus, faSliders, faXmark,
    type IconDefinition,
} from "@fortawesome/free-solid-svg-icons";
import { type IconName } from "@fortawesome/fontawesome-svg-core";
import { equivalentFor, match, type ValueTypeOf } from "@elaraai/east";
import { Library, Slice as SliceInternal } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";
import { usePersistedState } from "../../hooks/usePersistedState";
import { keptRead } from "../../platform/kept.js";
import { useDragSourceItem, useDropSink, type DragHandle } from "../../dnd/drag-layer";
import { inRetained } from "../../dnd/retained.js";
import { takeKey } from "../../editing/shortcuts.js";
import { HOST_RANK, useSliceToolbarItems } from "../../slice/rail/index.js";
import { railAffordanceKinds } from "../../slice/rail-kinds.js";
import { radioGroupKey } from "../../primitives/radio-group.js";
import { Toolbar, type ToolbarItem } from "../../toolbar/index.js";
import { useSliceReactivity } from "../../slice/use-slice-reactivity";
import { parseCssSize } from "../../style/parse-size.js";
import { virtualScrollbarCss } from "../../style/scrollbar.js";
import { rowLayoutHeight } from "../row-height.js";
import { sizeWhileHidden } from "../virtual-rows.js";
import { useFormatters } from "../../format/index.js";
import { EastChakraComponent } from "../../component";
import { EmptyStateView } from "../../feedback/empty-state/index.js";
import { AvatarFallback } from "../../display/avatar/index.js";
import { FrameMenuLayer } from "../../layout/builder-frame/frame-layer.js";
import type { ItemColorProps, ItemSwatchProps } from "../../contracts/item-color.js";
import { useSlotClass, useSlotStyles } from "../../theme/slot-styles.js";
import { PaneFoot, PaneFootHidden } from "../shared/pane-foot.js";

const libraryEqual = equivalentFor(Library.Types.Library);

/** East Library value type. */
export type LibraryValue = ValueTypeOf<typeof Library.Types.Library>;

/** East Library item value type. */
export type LibraryItemValue = ValueTypeOf<typeof Library.Types.Item>;

/** A gallery's layout — derived from the East type, never mirrored. */
type LibraryLayout = ValueTypeOf<typeof Library.Types.Layout>["type"];
/** Every layout a gallery takes. */
const LIBRARY_LAYOUTS = Object.keys(Library.Types.Layout.cases) as LibraryLayout[];

/** The bound slice handle, decoded. */
type SliceBindValue = ValueTypeOf<typeof SliceInternal.Types.Bind>;

export interface EastChakraLibraryProps {
    value: LibraryValue;
    storageKey: string;
    /**
     * Draws a gallery card's media, as React — a host renderer's thumbnail,
     * in place of the item's East `media`; every card of the gallery shows it.
     */
    renderMedia?: ((item: LibraryItemValue) => ReactNode) | undefined;
    /**
     * What the Library says while it holds no item — a host's words, `No
     * templates`, as the shared empty state. A search or a filter that hides
     * every card says `No matches` itself.
     */
    empty?: LibraryEmpty | undefined;
    /**
     * A draggable card's ⏎, the host's (#1187): it takes the card as a drop
     * where its own selection is — a sheet builder inserts a template below
     * the selected row. Space still picks the card up, and a card that cannot
     * be dragged still clicks on ⏎.
     */
    onCardEnter?: ((key: string) => void) | undefined;
    /** Optional host-controlled facets; search and facet matching remain the shared Library engine. */
    facetFilter?: { values: Record<string, string[]>; onChange: (next: Record<string, string[]>) => void } | undefined;
    /** The search box's words, a host's (`Find an event or site`), in place of `Search 27 items…`; its accessible name too. */
    search?: string | undefined;
    /** How many the search box's words count, where some of its items are not what it counts: the Roster's agency requests beside its people. Its items by default. */
    searchCount?: number | undefined;
    /** What the Library says while a search or a filter hides every card, in a host's words (`No events match`), in place of `No matches`. */
    noMatch?: LibraryEmpty | undefined;
    /** What it draws in place of those words, a host's own: a phone's checklist (`Query Builder Phone Spec.md` QP37), told the search and how to clear it. */
    noMatchView?: ((query: string, clear: () => void) => ReactNode) | undefined;
    /** What a host draws on a card beside its shared face (#1330): its tooltip, a figure, a note line, a look and an × — a gallery card its tooltip and its note. */
    extras?: ((item: LibraryItemValue) => LibraryCardExtras | undefined) | undefined;
    /**
     * Which cards take its `onCardClick`, a host's: those it answers `true` for — a Plan's link templates, held by a
     * click, beside its event templates, which take none and so are no buttons. Every card where it is not given.
     */
    clicks?: ((item: LibraryItemValue) => boolean) | undefined;
    /** A group head's mark, by the group's label: a group that warns. */
    groupMark?: ((label: string) => LibraryGroupMark | undefined) | undefined;
    /**
     * While its host's narrowing — a builder's rail — hides some of what the
     * Library would list (#1339): what it says when that leaves it no item
     * (`No resources match the filters`), and the Clear filters it offers.
     * The Library still lists what its host feeds it.
     */
    narrowing?: LibraryNarrowing | undefined;
    /**
     * Whether cards it is to list are still being read (#1398, CL13) — a
     * builder's Backlog while the period stepped to is read: it draws its
     * pending rows, the paged Library's card-sized skeletons, after the cards
     * it holds, and says no empty state, until they land. It stays mounted
     * meanwhile — its toolbar, its cards and its search box, which keeps its
     * text and the focus.
     */
    pending?: boolean | undefined;
}

/** How many pending rows a Library draws while its cards are read: as many as the paged Library draws before its count is known. */
const PENDING_ROWS = 8;

/**
 * A Library's pending rows (#1398, CL13): where the cards being read go, at
 * the paged Library's card size, in its recipe. `aria-hidden`: the pane the
 * Library is in says it is busy.
 */
function LibraryPendingRows({ styles }: { styles: SlotStyles }) {
    return (
        <Box aria-hidden="true" data-library-pending="">
            {Array.from({ length: PENDING_ROWS }, (_, i) => <Box key={i} css={styles.pagedRow}><Skeleton css={styles.pagedSkeleton} /></Box>)}
        </Box>
    );
}

/** What a Library says while its host's narrowing leaves it no item, and how that narrowing clears. */
export interface LibraryNarrowing {
    /** Its words, as the shared empty state's. */
    empty: LibraryEmpty;
    /** Clear the narrowing: the empty state's Clear filters. None where the narrowing clears elsewhere — a Find's own chip (#1342). */
    onClear?: (() => void) | undefined;
    /**
     * Whether the narrowing has left none of the items it narrows while the
     * Library lists others it does not touch — the Roster's agency requests
     * beside its people (#1342): its words then show above them. A Library
     * with no item says them whatever this is.
     */
    emptied?: boolean | undefined;
}

/** What an empty Library says: the empty state's title, and the line under it. */
export interface LibraryEmpty {
    /** Its title — `No templates`. */
    title: string;
    /** The line under it. */
    description?: string | undefined;
}

/**
 * What a host draws on a card beside its shared face (#1330) — what its domain
 * shows on a card that a Library item has no field for. A compact card draws
 * each; a gallery card its tooltip and its note.
 */
export interface LibraryCardExtras {
    /** The card's tooltip: what a click and a drag do with it. */
    title?: string | undefined;
    /** A figure at the end of its name's line: a quantity, a range. */
    figure?: string | undefined;
    /** A line under its meta — when it is due, what it holds today — in a tone when it warns. */
    note?: { text: string; tone?: "warning" | "danger" | undefined } | undefined;
    /** A strip under its lines, drawn by the host — a week pattern's seven marks (the Roster's, #1406) — in the host's own recipe. */
    strip?: ReactNode;
    /** How it is drawn besides its states: `dashed`, taken off the target and kept to put back; `sunken`, already on it. */
    look?: "dashed" | "sunken" | undefined;
    /** The colour a builder's Colour by gives it: its light fill or its step, and the swatch before its name. Its `title` says it in words. */
    color?: LibraryCardColor | undefined;
    /** An × at its end that takes it back: its words, and what it does. */
    remove?: { label: string; onRemove: () => void } | undefined;
    /**
     * A gallery card's own buttons (east-workspace#1891). Given, the card is a group and no button itself: its action —
     * its item's `action` words, where it takes a press — is a button in the action's voice, an arrow after its words,
     * whose press is the card's click and whose target covers the card; and its host's quieter buttons stand at the
     * foot's end, each a target of its own.
     */
    actions?: LibraryCardActions | undefined;
}

/** A compact card's colour under a builder's Colour by: what the card is marked by, its swatch, where it draws one, and its words. */
export interface LibraryCardColor {
    /** What the card's element is marked by. */
    readonly props: ItemColorProps;
    /** The swatch before its name; none for a number's step, which fills the card. */
    readonly swatch?: ItemSwatchProps | undefined;
    /**
     * The colour in words (`Customer · Bolt Books`), which the card's `title` has too. A card that can be dragged is
     * described by how it is picked up, so a screen reader passes its title over: these are said after that. One that
     * takes neither a drag nor a click is its text alone to it, and these are the last of that, out of sight.
     */
    readonly said?: string | undefined;
}

/** A gallery card's own buttons (east-workspace#1891): what its host adds to its action. */
export interface LibraryCardActions {
    /**
     * The action's accessible name, where its words alone do not say which card it opens (`Open Regional rollup`). It
     * holds the action's words, so whoever asks for the button by what it shows finds it. Its words, where none is given.
     */
    name?: string | undefined;
    /**
     * What its host draws at the foot's end, after the action: the card's quieter buttons — an Edit, a More — each its
     * own target over the action's, 24px square at most so the foot keeps its line. A press and a key on one stop at it:
     * neither is the card's.
     */
    end?: ReactNode;
}

/** A group head's mark: a Font Awesome solid icon in a tone before its label, and what it says. */
export interface LibraryGroupMark {
    /** A Font Awesome solid icon name. */
    icon: string;
    /** What it says, for assistive technology and the tooltip. */
    label: string;
    tone: "warning" | "danger";
}

/** The empty state's icon: an empty box, as the design system draws it — Font Awesome's open box (#1263). */
const EMPTY_ICON = { prefix: "fas", name: "box-open" } as const;

/**
 * What a Library says when it shows no card: the shared empty state in its
 * words, with Clear filters while its host's narrowing is what left it none
 * (#1339) — a Library's and a paged palette's alike (#1341).
 *
 * @param props - Its words, and the narrowing's Clear filters when a narrowing left it empty
 * @returns The empty state
 * @internal
 */
export function LibraryEmptyState({ said, onClear }: { said: LibraryEmpty; onClear: (() => void) | undefined }) {
    return (
        <Box data-library-empty="" {...(onClear !== undefined ? { "data-narrowed": "" } : {})}>
            <EmptyStateView icon={EMPTY_ICON} title={said.title} description={said.description}
                actions={onClear === undefined ? undefined : <Button size="xs" variant="outline" onClick={onClear}>Clear filters</Button>} />
        </Box>
    );
}

type SlotStyles = Record<string, SystemStyleObject>;

interface LibraryToolbarState {
    groupKey: string | null;
    activeDims: string[];
    /** The Filter menu's checked values, per facet key. */
    filters?: Record<string, string[]>;
    /** A gallery's layout, as the toolbar's switch last left it. */
    layout?: LibraryLayout | undefined;
    /** Top visible virtual-entry index — a clamped index survives data changes (#143 convention). */
    scrollIndex?: number;
}

/** The toolbar's state, as storage keeps it. */
const readLibraryToolbar = keptRead.record<LibraryToolbarState>({
    groupKey: keptRead.nullable(keptRead.string),
    activeDims: keptRead.array(keptRead.string),
    filters: keptRead.optional(keptRead.dict(keptRead.array(keptRead.string))),
    layout: keptRead.optional(keptRead.oneOf(...LIBRARY_LAYOUTS)),
    scrollIndex: keptRead.optional(keptRead.number),
});

/**
 * Unique React sibling keys for a list of Library items: normal unique items
 * keep `item.key` unchanged, while duplicate keys (e.g. a component registered
 * twice) receive a stable occurrence suffix so React reconciles filter/search
 * changes cleanly without leaking or reordering cards.
 */
function itemReactKeys(items: readonly LibraryItemValue[]): string[] {
    const seen = new Map<string, number>();
    return items.map((item) => {
        const count = seen.get(item.key) ?? 0;
        seen.set(item.key, count + 1);
        return count === 0 ? item.key : `${item.key}#${count}`;
    });
}

function itemSearchText(item: LibraryItemValue): string {
    return (getSomeorUndefined(item.search) ?? item.label).toLowerCase();
}

// ============================================================================
// Virtual entry model — one flat list covering flat AND grouped layouts
// ============================================================================

/** One resolved group of cards (flat layout = a single `""`-labelled group). */
export interface LibraryGroup {
    label: string;
    summary: string | undefined;
    items: LibraryItemValue[];
}

/** One virtualizable row of the Library body: a group head or a chunk of ≤ `columns` cards. */
export type LibraryEntry =
    | { kind: "groupHead"; label: string; summary: string | undefined; count: number }
    | { kind: "cardRow"; items: LibraryItemValue[] };

/** Card min-width the responsive grid packs against (`minmax(220px, 1fr)`). */
const CARD_MIN_WIDTH = 220;
/** Gap between cards in px. */
const GRID_GAP = 6;
/** The body's horizontal padding in px, each side. */
const GRID_PAD_X = 14;
/** The virtualized body's padding above the first row, and below the last card row's own gap. */
const VIRTUAL_PAD_START = 14;
const VIRTUAL_PAD_END = 8;

/** The grouping menu's value for no grouping — no group-by option key can be it. */
const NO_GROUP = "\u0000none";

/** The Library whose search box ⌘ / focuses: the one last pointed at or focused, else the first mounted. */
let searchOwner: symbol | undefined;

/**
 * Computes the card-column count for a container width — the same arithmetic
 * CSS `repeat(auto-fill, minmax(220px, 1fr))` performs, so the virtualized
 * chunk rows pack identically to the non-virtual grid.
 */
export function libraryColumnsFor(containerWidth: number): number {
    const inner = containerWidth - 2 * GRID_PAD_X;
    return Math.max(1, Math.floor((inner + GRID_GAP) / (CARD_MIN_WIDTH + GRID_GAP)));
}

/**
 * Flattens resolved groups into the virtual entry list: a `groupHead` per
 * labelled group followed by its cards chunked into rows of `columns`. The
 * flat layout is the degenerate case with zero `groupHead` entries — grouped
 * and ungrouped share one virtualization path.
 */
export function libraryEntries(groups: readonly LibraryGroup[], columns: number): LibraryEntry[] {
    const cols = Math.max(1, columns);
    const out: LibraryEntry[] = [];
    for (const group of groups) {
        if (group.label !== "") {
            out.push({ kind: "groupHead", label: group.label, summary: group.summary, count: group.items.length });
        }
        for (let i = 0; i < group.items.length; i += cols) {
            out.push({ kind: "cardRow", items: group.items.slice(i, i + cols) });
        }
    }
    return out;
}

// ============================================================================
// Card
// ============================================================================

/**
 * Test-only render probe — lets "a drag starting or ending draws no card's face
 * again" be asserted as the faces' own renders (#1594). `undefined` outside tests.
 */
let faceRenderProbe: (() => void) | undefined;
/**
 * Install (or clear) the card face render probe. Test use only.
 *
 * @param fn - Called each time a card's face renders; `undefined` clears it
 */
export function setLibraryFaceRenderProbe(fn: (() => void) | undefined): void {
    faceRenderProbe = fn;
}

/** What a part of a coloured card with a ground of its own is marked by: it keeps its own ink (`theme/item-color.ts`). */
type Ground = { readonly "data-item-ground": "" } | undefined;

/** A card's secondary facts, in the toolbar's order — a compact card's and a gallery card's alike; each chip is a `ground` of its own on a coloured card. */
function LibraryDims({ item, keys, styles, ground }: { item: LibraryItemValue; keys: readonly string[]; styles: SlotStyles; ground?: Ground }) {
    return keys.map(key => {
        const dim = item.dims.get(key)!;
        return match(dim, {
            meter: (m) => (
                <Box key={key} css={styles.meter} data-library-dim={key}>
                    <Box css={styles.meterTrack}>
                        <Box
                            css={styles.meterFill}
                            style={{ width: `${Math.max(0, Math.min(100, m.max > 0 ? (m.value / m.max) * 100 : 0))}%` }}
                        />
                    </Box>
                    {getSomeorUndefined(m.text) !== undefined && (
                        <Box as="span" css={styles.meterText}>{getSomeorUndefined(m.text)}</Box>
                    )}
                </Box>
            ),
            chips: (chips) => (
                <Box key={key} css={styles.chips} data-library-dim={key}>
                    {chips.map((chip, i) => (
                        <Box as="span" key={i} css={styles.chip} {...ground}>{chip}</Box>
                    ))}
                </Box>
            ),
            text: (text) => (
                <Box key={key} css={styles.dimText} data-library-dim={key}>{text}</Box>
            ),
        });
    });
}

interface LibraryCardProps {
    libraryId: string;
    item: LibraryItemValue;
    dimOrder: readonly string[];
    activeDims: readonly string[];
    filtered: boolean;
    styles: SlotStyles;
    onCardClick: ((key: string) => void) | undefined;
    /** A draggable card's ⏎, the host's. */
    onCardEnter: ((key: string) => void) | undefined;
    /** What the host draws on it beside its shared face. */
    extras?: LibraryCardExtras | undefined;
}

/**
 * A draggable card's handle with its ⏎ taken by the host (#1187) — a plain
 * Enter, while the card is not itself being carried: during a keyboard drag
 * ⏎ drops it, as on any draggable. Every other key is the handle's, Space's
 * pickup among them. A card in retained content (#1398, CL8: its tab's source
 * read again) places nothing on ⏎, as it is picked up by no key. The ⏎ it
 * takes goes no further than the card (`takeKey`, #1398).
 *
 * @param drag - The card's drag handle, `undefined` when it cannot be dragged
 * @param key - The card's key
 * @param onCardEnter - The host's ⏎, if it takes one
 * @returns The handle to spread onto the card, saying that ⏎ is its shortcut when the host takes it
 */
function useEnterHandle(drag: DragHandle | undefined, key: string, onCardEnter: ((key: string) => void) | undefined): (DragHandle & { "aria-keyshortcuts"?: string }) | undefined {
    return useMemo(() => (drag === undefined || onCardEnter === undefined ? drag : {
        ...drag,
        "aria-keyshortcuts": "Enter",
        onKeyDown: (event: React.KeyboardEvent) => {
            const plain = event.key === "Enter" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
            if (plain && !(event.currentTarget as HTMLElement).hasAttribute("data-dragging")) {
                takeKey(event);
                if (!inRetained(event.currentTarget)) onCardEnter(key);
                return;
            }
            drag.onKeyDown?.(event);
        },
    }), [drag, key, onCardEnter]);
}

/**
 * A card's click, its host's: a click on it, and — where the card cannot be dragged, so it is a button — a ⏎ or a Space
 * on it, the key going no further (`takeKey`). A compact card's and a gallery's alike.
 *
 * A key held with ⌘ or Ctrl is a chord, a shortcut of the builder the card is in — ⌘/Ctrl ⏎ runs a query builder's
 * query — and a key a handler took as it came down to the card is that handler's: the card leaves both as they came
 * (#1758). It took every ⏎ once, so a builder that runs on ⌘/Ctrl ⏎ ran its query and then opened the card as well.
 *
 * @param key - The card's key
 * @param drag - The card's drag handle, `undefined` when it cannot be dragged
 * @param onCardClick - The host's click, where the card takes one
 * @returns What the card's element spreads: nothing where it takes no click
 */
function cardClick(key: string, drag: DragHandle | undefined, onCardClick: ((key: string) => void) | undefined) {
    if (onCardClick === undefined) return {};
    if (drag !== undefined) return { onClick: () => onCardClick(key) };
    return {
        onClick: () => onCardClick(key),
        role: "button",
        tabIndex: 0,
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            if (event.metaKey || event.ctrlKey || event.defaultPrevented) return;
            takeKey(event);
            onCardClick(key);
        },
    };
}

/**
 * What follows the pointer as a card is carried, the same for a compact card and a gallery's: its name, a plain element
 * of a class made as the card is drawn. A rule first added to the page's styles as the drag starts has the browser work
 * out the whole page's styles and lay it all out again (`useSlotClass`), before the ghost can be measured.
 *
 * @param label - The card's name
 * @param styles - The Library's slots
 * @returns The ghost's element, the same one while the name and the slot hold
 */
function useCardGhost(label: string, styles: SlotStyles): ReactNode {
    const className = useSlotClass()(styles.ghost);
    return useMemo(() => <div className={className}>{label}</div>, [className, label]);
}

/** The secondary facts a card shows: those the toolbar has on that the card holds, in the toolbar's order. */
function shownDims(item: LibraryItemValue, dimOrder: readonly string[], activeDims: readonly string[]): string[] {
    return dimOrder.filter(k => activeDims.includes(k) && item.dims.get(k) !== undefined);
}

/**
 * What a compact card shows, apart from the card itself, which is its drag
 * handle. Every draggable draws again as any drag starts or ends (dnd-kit's
 * `useDraggable` reads the drag in flight), so the handle alone does (#1594):
 * nothing here hears the drag, and its props hold across those draws.
 */
const LibraryCardFace = memo(function LibraryCardFace({ item, visibleDims, grip, styles, extras }: {
    item: LibraryItemValue;
    visibleDims: readonly string[];
    grip: boolean;
    styles: SlotStyles;
    extras: LibraryCardExtras | undefined;
}) {
    faceRenderProbe?.();
    const status = getSomeorUndefined(item.status);
    const glyph = getSomeorUndefined(item.trailing);
    const glyphTone = glyph !== undefined ? getSomeorUndefined(glyph.tone) : undefined;
    const sublabel = getSomeorUndefined(item.sublabel);
    const icon = getSomeorUndefined(item.icon);
    const tall = visibleDims.length > 0;
    const figure = extras?.figure, note = extras?.note, remove = extras?.remove, strip = extras?.strip;
    const color = extras?.color, swatch = color?.swatch, colored = useSlotStyles("itemColor");
    // A part with a ground of its own keeps its own ink on a coloured card.
    const ground: Ground = color === undefined ? undefined : { "data-item-ground": "" };
    // A figure rides the name's line, as a tall card's status does; a swatch leads it.
    const headed = figure !== undefined || swatch !== undefined || (tall && status !== undefined);
    return (
        <>
            {grip && (
                <Box as="span" css={styles.grip} data-drag-grip="">
                    <FontAwesomeIcon icon={faGripVertical} />
                </Box>
            )}
            {item.avatar.type === "some" ? <ChakraAvatar.Root size="2xs" {...ground}><AvatarFallback name={item.avatar.value} /></ChakraAvatar.Root> : icon && (
                <Box css={styles.iconTile} {...ground}>
                    <FontAwesomeIcon icon={["fas", icon as IconName]} />
                </Box>
            )}
            <Box css={styles.cardBody}>
                {headed ? (
                    // Secondary facts take the body's full width, so the status rides the name's line; a figure always does.
                    <Box css={styles.cardHead}>
                        {swatch !== undefined && <Box as="span" css={colored.swatch} {...swatch} />}
                        <Box as="span" css={styles.cardLabel}>{item.label}</Box>
                        {figure !== undefined && <Box as="span" css={styles.cardFigure} data-library-figure="">{figure}</Box>}
                        {tall && status && <Box as="span" css={styles.statusPill} data-tone={status.tone.type} {...ground}>{status.label}</Box>}
                    </Box>
                ) : (
                    <Box as="span" css={styles.cardLabel}>{item.label}</Box>
                )}
                {sublabel && <Box as="span" css={styles.cardSublabel}>{sublabel}</Box>}
                {note !== undefined && <Box as="span" css={styles.cardNote} data-library-note="" {...(note.tone !== undefined ? { "data-tone": note.tone } : {})}>{note.text}</Box>}
                <LibraryDims item={item} keys={visibleDims} styles={styles} ground={ground} />
                {strip}
            </Box>
            {((!tall && status) || glyph) && (
                <Box css={styles.trailing}>
                    {!tall && status && (
                        <Box as="span" css={styles.statusPill} data-tone={status.tone.type} {...ground}>
                            {status.label}
                        </Box>
                    )}
                    {glyph && (
                        <Box
                            as="span"
                            css={styles.glyph}
                            role="img"
                            aria-label={glyph.label}
                            title={glyph.label}
                            {...(glyphTone !== undefined ? { "data-tone": glyphTone.type } : {})}
                        >
                            <FontAwesomeIcon icon={["fas", glyph.icon as IconName]} />
                        </Box>
                    )}
                </Box>
            )}
            {remove !== undefined && (
                // Its own target: it picks no drag up, and its click is not the card's. In retained content it takes nothing back.
                <chakra.button type="button" css={styles.cardRemove} aria-label={remove.label} title={remove.label} data-library-remove=""
                    onPointerDown={(event: ReactPointerEvent) => event.stopPropagation()}
                    onKeyDown={(event: React.KeyboardEvent) => event.stopPropagation()}
                    onClick={(event: React.MouseEvent) => { event.stopPropagation(); if (!inRetained(event.currentTarget)) remove.onRemove(); }}>
                    <FontAwesomeIcon icon={faXmark} />
                </chakra.button>
            )}
        </>
    );
});

/** Render the shared compact card for a Library or a paged builder palette. @internal */
export function LibraryCard({ libraryId, item, dimOrder, activeDims, filtered, styles, onCardClick, onCardEnter, extras }: LibraryCardProps) {
    const draggable = item.draggable && !filtered;
    const visibleDims = useMemo(() => shownDims(item, dimOrder, activeDims), [item, dimOrder, activeDims]);

    const from = useMemo(() => ({ library: libraryId, key: item.key, label: item.label }), [libraryId, item.key, item.label]);
    const ghost = useCardGhost(item.label, styles);
    // The card is its own drag handle — by pointer, or focused and picked up
    // with Space / Enter; the host may take its Enter.
    const drag = useDragSourceItem(from, ghost, !draggable);
    const handle = useEnterHandle(drag, item.key, onCardEnter);
    // A click reports the card; a drag never clicks (the sensor swallows the
    // click it ends with). A card that cannot be dragged is a button, so the
    // keyboard clicks it too, the key going no further.
    const click = cardClick(item.key, drag, onCardClick);
    const color = extras?.color, colored = useSlotStyles("itemColor");
    // Where its handle describes it, its title is no longer read: its colour's words follow the handle's, from a node out of sight.
    const saidId = useId(), help = handle?.["aria-describedby"], said = help === undefined ? undefined : color?.said;
    // A card that is no handle and no button is read by its text alone, and no title of it is: they are the last of that.
    const read = help === undefined && onCardClick === undefined ? color?.said : undefined;

    return (
        <Box
            css={color === undefined ? styles.card : [styles.card, colored.card]}
            {...color?.props}
            data-library-item={item.key}
            {...handle}
            {...(said !== undefined ? { "aria-describedby": `${help} ${saidId}` } : {})}
            {...click}
            {...(filtered ? { "data-filtered": "" } : {})}
            {...(item.placed ? { "data-placed": "" } : {})}
            {...(draggable && drag ? { "data-draggable": "" } : {})}
            {...(onCardClick !== undefined ? { "data-clickable": "" } : {})}
            {...(visibleDims.length > 0 ? { "data-tall": "" } : {})}
            {...(extras?.look !== undefined ? { "data-look": extras.look } : {})}
            {...(extras?.title !== undefined ? { title: extras.title } : {})}
        >
            <LibraryCardFace item={item} visibleDims={visibleDims} grip={draggable && drag !== undefined} styles={styles} extras={extras} />
            {said !== undefined && <span id={saidId} hidden>{said}</span>}
            {read !== undefined && <VisuallyHidden>{read}</VisuallyHidden>}
        </Box>
    );
}

/** Props of {@link LibraryGalleryCard}: a card's, and its media. @internal */
export interface LibraryGalleryCardProps extends LibraryCardProps {
    /** Where the card's media keeps its state. */
    storageKey: string;
    /** Draws the card's media, when the host does. */
    renderMedia: ((item: LibraryItemValue) => ReactNode) | undefined;
}

/** A press on one of a card's own buttons stops at it: neither is the card's, nor a drag's start. */
const stopAtButton = (event: React.SyntheticEvent) => { event.stopPropagation(); };

/** Only activation keys stop at a card's own buttons so Escape and builder shortcuts still bubble to the frame. */
const stopActivateAtButton = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
};
/** A chord on a card's action button (⌘ ⏎, Ctrl ⏎) is left to bubble to the builder without clicking the button. */
const leaveChord = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.preventDefault();
};

/**
 * What a gallery card shows, apart from the card itself, which is its drag
 * handle: its media and its face — and, of what its host draws beside it, its
 * note and its own buttons. Only the handle draws again as a drag starts or
 * ends ({@link LibraryCardFace}, #1594).
 */
const LibraryGalleryFace = memo(function LibraryGalleryFace({ item, visibleDims, styles, storageKey, renderMedia, note, actions, onPress }: {
    item: LibraryItemValue;
    visibleDims: readonly string[];
    styles: SlotStyles;
    storageKey: string;
    renderMedia: ((item: LibraryItemValue) => ReactNode) | undefined;
    note: LibraryCardExtras["note"];
    /** The card's own buttons, where its host gives them: the action is then a button, and the card a group. */
    actions: LibraryCardActions | undefined;
    /** The card's click, which the action's button makes; `undefined` where the card takes none. */
    onPress: ((key: string) => void) | undefined;
}) {
    faceRenderProbe?.();
    const status = getSomeorUndefined(item.status);
    const statusStyles = useSlotRecipe({ key: "status" })({
        status: status?.tone.type ?? "neutral",
        size: "md",
        ring: status?.ring ?? false,
    }) as SlotStyles;
    const glyph = getSomeorUndefined(item.trailing);
    const glyphTone = glyph !== undefined ? getSomeorUndefined(glyph.tone) : undefined;
    const sublabel = getSomeorUndefined(item.sublabel);
    const media = getSomeorUndefined(item.media);
    const avatar = getSomeorUndefined(item.avatar);
    const byline = getSomeorUndefined(item.byline);
    const action = getSomeorUndefined(item.action);
    const glyphMark = glyph !== undefined && (
        <Box
            as="span"
            css={styles.glyph}
            role="img"
            aria-label={glyph.label}
            title={glyph.label}
            {...(glyphTone !== undefined ? { "data-tone": glyphTone.type } : {})}
        >
            <FontAwesomeIcon icon={["fas", glyph.icon as IconName]} />
        </Box>
    );
    return (
        <>
            {(renderMedia !== undefined || media !== undefined) && (
                <Box css={styles.galleryMedia} data-library-media="" aria-hidden inert>
                    {renderMedia !== undefined ? renderMedia(item)
                        : media !== undefined && <EastChakraComponent value={media} storageKey={`${storageKey}.media.${item.key}`} />}
                </Box>
            )}
            <Box css={styles.galleryFace}>
                <Box css={styles.galleryHead}>
                    <Box as="span" css={styles.galleryTitle} data-library-title="">{item.label}</Box>
                    {status !== undefined && (
                        <Box as="span" css={statusStyles.root} data-library-status={status.tone.type}>
                            <Box as="span" css={statusStyles.indicator} />
                            <Box as="span" css={statusStyles.label}>{status.label}</Box>
                        </Box>
                    )}
                </Box>
                {sublabel !== undefined && <Box as="span" css={styles.gallerySublabel} data-library-sublabel="">{sublabel}</Box>}
                {note !== undefined && <Box as="span" css={styles.cardNote} data-library-note="" {...(note.tone !== undefined ? { "data-tone": note.tone } : {})}>{note.text}</Box>}
                <LibraryDims item={item} keys={visibleDims} styles={styles} />
                {(avatar !== undefined || byline !== undefined || action !== undefined || glyph !== undefined || actions !== undefined) && (
                    <Box css={styles.galleryFoot} data-library-foot="">
                        <Box css={styles.galleryByline}>
                            {avatar !== undefined && (
                                <ChakraAvatar.Root size="2xs">
                                    <AvatarFallback name={avatar} />
                                </ChakraAvatar.Root>
                            )}
                            {byline !== undefined && <Box as="span" css={styles.galleryBylineText} data-library-byline="">{byline}</Box>}
                        </Box>
                        {actions === undefined ? (
                            <>
                                {action !== undefined && (
                                    <Box as="span" css={styles.galleryAction} data-library-action="">{action}</Box>
                                )}
                                {glyphMark}
                            </>
                        ) : (
                            // The card's own buttons (east-workspace#1891): its action a button whose target is the card, then its
                            // glyph, then its host's quieter buttons, each its own target over the action's.
                            <Box css={styles.galleryActions} data-library-actions="">
                                {action !== undefined && onPress !== undefined && (
                                    <chakra.button type="button" css={styles.galleryAction} data-library-action="" data-library-primary=""
                                        {...(actions.name !== undefined ? { "aria-label": actions.name } : {})}
                                        onKeyDown={leaveChord}
                                        onClick={() => onPress(item.key)}>
                                        {action}
                                        <FontAwesomeIcon icon={faArrowRight} />
                                    </chakra.button>
                                )}
                                {glyphMark}
                                {actions.end !== undefined && (
                                    <Box css={styles.galleryIcons} data-library-icons=""
                                        onPointerDown={stopAtButton} onKeyDown={stopActivateAtButton} onClick={stopAtButton}>
                                        {actions.end}
                                    </Box>
                                )}
                            </Box>
                        )}
                    </Box>
                )}
            </Box>
        </>
    );
});

/**
 * A gallery card: its media on the sunken paper, then its face — the name and
 * status, the meta line, its host's note, any secondary facts, and a foot
 * holding the byline and the action or glyph. The card is the one target: it
 * drags, and a click anywhere on it — the action it names included — is its
 * click. The media is a thumbnail, so nothing in it takes the pointer or the
 * focus. A Library's gallery's, and a paged gallery's (east-workspace#1761).
 *
 * Given buttons of its own by its host (`extras.actions`, east-workspace#1891)
 * it is a group, named by its title, and no button itself: its action is a
 * button whose target covers the card, so a press anywhere on it is still the
 * action's, and whose focus rings the card; its host's quieter buttons stand
 * at the foot's end, each its own target and its own tab stop after the
 * action's. No button is nested in another.
 *
 * @param props - The card, the secondary facts it shows, its click and its media
 * @returns The card
 * @internal
 */
export function LibraryGalleryCard({ libraryId, item, dimOrder, activeDims, filtered, styles, onCardClick, onCardEnter, storageKey, renderMedia, extras }: LibraryGalleryCardProps) {
    // With buttons of its own the card is a group: its action's button makes its click, and the card itself is neither a button nor draggable.
    const actions = extras?.actions;
    const draggable = item.draggable && !filtered && actions === undefined;
    const visibleDims = useMemo(() => shownDims(item, dimOrder, activeDims), [item, dimOrder, activeDims]);

    const from = useMemo(() => ({ library: libraryId, key: item.key, label: item.label }), [libraryId, item.key, item.label]);
    const ghost = useCardGhost(item.label, styles);
    const drag = useDragSourceItem(from, ghost, !draggable);
    const handle = useEnterHandle(drag, item.key, onCardEnter);
    const click = actions === undefined ? cardClick(item.key, drag, onCardClick) : { role: "group", "aria-label": item.label, "data-actions": "" };
    const clickable = actions === undefined ? onCardClick !== undefined : onCardClick !== undefined && item.action.type === "some";

    return (
        <Box
            css={styles.galleryCard}
            data-library-card={item.key}
            {...handle}
            {...click}
            {...(filtered ? { "data-filtered": "" } : {})}
            {...(item.placed ? { "data-placed": "" } : {})}
            {...(draggable && drag ? { "data-draggable": "" } : {})}
            {...(clickable ? { "data-clickable": "" } : {})}
            {...(extras?.title !== undefined ? { title: extras.title } : {})}
        >
            <LibraryGalleryFace item={item} visibleDims={visibleDims} styles={styles} storageKey={storageKey} renderMedia={renderMedia} note={extras?.note}
                actions={actions} onPress={onCardClick} />
        </Box>
    );
}

// ============================================================================
// Group head (shared by the virtual and non-virtual paths)
// ============================================================================

function LibraryGroupHead({ label, count, summary, styles, mark }: { label: string; count: number; summary: string | undefined; styles: SlotStyles; mark?: LibraryGroupMark | undefined }) {
    const words = useFormatters();
    return (
        <Box css={styles.groupHead} data-library-head="" {...(mark !== undefined ? { "data-tone": mark.tone } : {})}>
            <Box as="span" css={styles.groupLabel}>
                {mark !== undefined && (
                    <Box as="span" css={styles.groupMark} role="img" aria-label={mark.label} title={mark.label} data-library-group-mark="">
                        <FontAwesomeIcon icon={["fas", mark.icon as IconName]} />
                    </Box>
                )}
                {label}
            </Box>
            <Box as="span" css={styles.groupSummary}>{summary ?? words.number(count)}</Box>
        </Box>
    );
}

// ============================================================================
// Toolbar controls — the grouping, the secondary facts and the filter, each a
// menu; a gallery's layout switch
// ============================================================================

/** The Library's own fold ranks, after every step of its slice rail's: the
 *  caption goes, the secondary facts and the filter fold to their icons,
 *  then the grouping does, and last the search box narrows and drops its
 *  key cap. The layout switch never folds. */
const LIBRARY_RANK = {
    hint: HOST_RANK,
    menus: HOST_RANK + 1,
    group: HOST_RANK + 2,
    searchMid: HOST_RANK + 3,
    searchNarrow: HOST_RANK + 4,
} as const;

interface LibraryOption {
    key: string;
    label: string;
}

/** `GROUP · <the grouping>` — folded, its icon, the words its tooltip —
 *  opening a menu of every grouping and none. */
function LibraryGroupMenu({ options, active, onPick, compact, styles }: {
    options: readonly LibraryOption[];
    active: string | null;
    onPick: (key: string | null) => void;
    compact: boolean;
    styles: SlotStyles;
}) {
    const current = options.find(o => o.key === active);
    const choices: LibraryOption[] = [...options, { key: NO_GROUP, label: "None" }];
    const checked = active ?? NO_GROUP;
    const words = `Group · ${current?.label ?? "None"}`;
    return (
        <ChakraMenu.Root positioning={{ placement: "bottom-start" }}
            onSelect={(d) => onPick(d.value === NO_GROUP ? null : d.value)}>
            <ChakraMenu.Trigger asChild>
                <chakra.button type="button" css={styles.groupTrigger} aria-label="Group by" title={compact ? words : undefined}>
                    {compact ? <FontAwesomeIcon icon={faLayerGroup} /> : words}
                </chakra.button>
            </ChakraMenu.Trigger>
            <FrameMenuLayer label={"Group by"}>
                        {choices.map(o => (
                            <ChakraMenu.Item key={o.key} value={o.key} aria-checked={o.key === checked}>
                                <Box as="span" css={styles.menuCheck}>
                                    {o.key === checked && <FontAwesomeIcon icon={faCheck} />}
                                </Box>
                                {o.label}
                            </ChakraMenu.Item>
                        ))}
                    </FrameMenuLayer>
        </ChakraMenu.Root>
    );
}

/** The secondary facts a card shows, toggled in a menu that stays open —
 *  folded, the trigger is its icon, the word its name and tooltip. */
function LibraryDimMenu({ options, active, onToggle, compact, styles }: {
    options: readonly LibraryOption[];
    active: readonly string[];
    onToggle: (key: string) => void;
    compact: boolean;
    styles: SlotStyles;
}) {
    return (
        <ChakraMenu.Root positioning={{ placement: "bottom-end" }} closeOnSelect={false}
            onSelect={(d) => onToggle(d.value)}>
            <ChakraMenu.Trigger asChild>
                <chakra.button type="button" css={styles.dimTrigger}
                    {...(compact ? { "aria-label": "Secondary", title: "Secondary" } : {})}>
                    <FontAwesomeIcon icon={faSliders} />
                    {!compact && "Secondary"}
                </chakra.button>
            </ChakraMenu.Trigger>
            <FrameMenuLayer label={"Secondary"}>
                        {options.map(o => (
                            <ChakraMenu.Item key={o.key} value={o.key} aria-checked={active.includes(o.key)}>
                                <Box as="span" css={styles.menuCheck}>
                                    {active.includes(o.key) && <FontAwesomeIcon icon={faCheck} />}
                                </Box>
                                {o.label}
                            </ChakraMenu.Item>
                        ))}
                    </FrameMenuLayer>
        </ChakraMenu.Root>
    );
}

/** The Filter menu's value for clearing every checked value — a facet value's item is a JSON pair, so none can be it. */
const CLEAR_FILTERS = "\u0000clear";

/**
 * `Filter`, opening a menu of each facet's values: checking values keeps the
 * cards that hold one of them, in every facet with a value checked. It stays
 * open while values are checked. Folded, the trigger is its icon and the
 * count checked, the words its name and tooltip.
 */
function LibraryFilterMenu({ options, values, active, onToggle, onClear, compact, styles }: {
    options: readonly LibraryOption[];
    values: ReadonlyMap<string, readonly string[]>;
    active: Readonly<Record<string, readonly string[]>>;
    onToggle: (facet: string, value: string) => void;
    onClear: () => void;
    compact: boolean;
    styles: SlotStyles;
}) {
    const words = useFormatters();
    const checked = options.reduce((n, o) => n + (active[o.key]?.length ?? 0), 0);
    const count = checked > 0 ? words.number(checked) : "";
    const label = `Filter${count !== "" ? ` · ${count}` : ""}`;
    return (
        <ChakraMenu.Root positioning={{ placement: "bottom-end" }} closeOnSelect={false}
            onSelect={(d) => {
                if (d.value === CLEAR_FILTERS) { onClear(); return; }
                const [facet, value] = JSON.parse(d.value) as [string, string];
                onToggle(facet, value);
            }}>
            <ChakraMenu.Trigger asChild>
                <chakra.button type="button" css={styles.dimTrigger}
                    {...(compact ? { "aria-label": label, title: label } : {})}>
                    <FontAwesomeIcon icon={faFilter} />
                    {compact ? count : label}
                </chakra.button>
            </ChakraMenu.Trigger>
            <FrameMenuLayer label={"Filter"}>
                        {options.map(o => (
                            <ChakraMenu.ItemGroup key={o.key}>
                                <ChakraMenu.ItemGroupLabel>{o.label}</ChakraMenu.ItemGroupLabel>
                                {(values.get(o.key) ?? []).map(value => {
                                    const on = active[o.key]?.includes(value) ?? false;
                                    return (
                                        <ChakraMenu.Item key={value} value={JSON.stringify([o.key, value])} aria-checked={on}>
                                            <Box as="span" css={styles.menuCheck}>
                                                {on && <FontAwesomeIcon icon={faCheck} />}
                                            </Box>
                                            {value}
                                        </ChakraMenu.Item>
                                    );
                                })}
                            </ChakraMenu.ItemGroup>
                        ))}
                        {checked > 0 && (
                            <ChakraMenu.Item value={CLEAR_FILTERS}>
                                <Box as="span" css={styles.menuCheck} />
                                Clear filters
                            </ChakraMenu.Item>
                        )}
                    </FrameMenuLayer>
        </ChakraMenu.Root>
    );
}

/** A gallery's layouts, in the switch's order. */
const LAYOUTS: ReadonlyArray<{ key: LibraryLayout; label: string; icon: IconDefinition }> = [
    { key: "grid", label: "Grid view", icon: faGrip },
    { key: "list", label: "List view", icon: faList },
];

/**
 * A gallery's Grid · List switch — the shared segment strip (`seg`), a radio
 * group: one tab stop, on the checked layout; ← / → and Home / End move and
 * pick, and a press picks. A gallery's toolbar draws it, and so does a host
 * whose one toolbar serves several galleries (`toolbar: false`).
 *
 * @param props - The layout it shows checked, and what a pick calls
 * @returns The switch
 */
export function LibraryLayoutSwitch({ layout, onPick }: { layout: LibraryLayout; onPick: (layout: LibraryLayout) => void }) {
    const seg = useSlotRecipe({ key: "seg" })() as SlotStyles;
    return (
        <Box css={seg.root} role="radiogroup" aria-label="Layout" data-library-layout=""
            onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                radioGroupKey(e, (j) => {
                    const next = LAYOUTS[j];
                    if (next !== undefined && next.key !== layout) onPick(next.key);
                });
            }}>
            {LAYOUTS.map(l => (
                <chakra.button key={l.key} type="button" css={seg.item} role="radio"
                    aria-checked={l.key === layout} aria-label={l.label} title={l.label}
                    tabIndex={l.key === layout ? 0 : -1} data-state={l.key === layout ? "on" : undefined}
                    onClick={() => onPick(l.key)}>
                    <FontAwesomeIcon icon={l.icon} />
                </chakra.button>
            ))}
        </Box>
    );
}

// ============================================================================
// The search box — a Library's over its cards, and a paged palette's over its
// record (#1340)
// ============================================================================

/** The widths a Library's toolbar folds its search box to: wide, mid, then narrow, without the key cap. */
export type LibrarySearchSize = "wide" | "mid" | "narrow";

/** Props of {@link LibrarySearchBox}. */
export interface LibrarySearchBoxProps {
    /** The width the toolbar folds it to. */
    size: LibrarySearchSize;
    /** Its input: the field ⌘ / brings the focus to ({@link useLibrarySearchShortcut}). */
    inputRef: RefObject<HTMLInputElement | null>;
    /** Its text. */
    query: string;
    /** Takes its text: typed, cleared by its ×, or by Escape. */
    onQuery: (query: string) => void;
    /** Its placeholder: `Search 27 items…`. */
    placeholder: string;
    /** Its accessible name. */
    label: string;
}

/**
 * A Library's search box, at a width its toolbar folds it to: the magnifier,
 * the field, and its × while it holds text — else the ⌘ / key cap. Escape
 * clears it. A Library's own, over its cards, and a paged palette's, over its
 * record (#1340, ruling 11) — one look, the `library` recipe's.
 *
 * @param props - Its width, its input's ref, its text and what takes it, its placeholder and its name
 * @returns The box
 * @internal
 */
export function LibrarySearchBox({ size, inputRef, query, onQuery, placeholder, label }: LibrarySearchBoxProps) {
    const styles = useSlotRecipe({ key: "library" })() as SlotStyles;
    const kbd = useRecipe({ key: "kbd" });
    return (
        <Box css={styles.searchBox} data-size={size}>
            <Box as="span" css={styles.searchIcon} aria-hidden>
                <FontAwesomeIcon icon={faMagnifyingGlass} />
            </Box>
            <chakra.input
                ref={inputRef}
                css={styles.searchInput}
                placeholder={placeholder}
                aria-label={label}
                aria-keyshortcuts="Meta+/ Control+/"
                value={query}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => onQuery(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Escape" && query !== "") {
                        e.preventDefault();
                        onQuery("");
                    }
                }}
            />
            {query !== "" ? (
                <chakra.button type="button" css={styles.searchClear} aria-label="Clear search" onClick={() => onQuery("")}>
                    <FontAwesomeIcon icon={faXmark} />
                </chakra.button>
            ) : (
                <chakra.kbd css={[kbd({}), styles.searchKbd]} aria-hidden>⌘ /</chakra.kbd>
            )}
        </Box>
    );
}

/**
 * ⌘ / brings a Library's search box the focus: the box of the Library last
 * pointed at or focused, else the first mounted — a Library's and a paged
 * palette's alike.
 *
 * @param searchable - Whether the Library draws a search box
 * @returns The box's input ref, and what the Library's root calls as the pointer enters it or it takes the focus
 * @internal
 */
export function useLibrarySearchShortcut(searchable: boolean): { searchRef: RefObject<HTMLInputElement | null>; claim: () => void } {
    const searchRef = useRef<HTMLInputElement | null>(null);
    const [self] = useState(() => Symbol("library"));
    useEffect(() => {
        if (!searchable) return;
        const onKey = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key !== "/") return;
            searchOwner ??= self;
            const input = searchRef.current;
            if (searchOwner !== self || input === null) return;
            e.preventDefault();
            input.focus();
            input.select();
        };
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("keydown", onKey);
            if (searchOwner === self) searchOwner = undefined;
        };
    }, [searchable, self]);
    const claim = useCallback(() => {
        if (searchable) searchOwner = self;
    }, [searchable, self]);
    return { searchRef, claim };
}

/**
 * A Library's search box as an item of its toolbar: its wide, mid and narrow
 * forms, the last steps of the Library's ladder.
 *
 * @param box - The box at each width
 * @returns The toolbar item
 * @internal
 */
export function librarySearchItem(box: (size: LibrarySearchSize) => ReactNode): ToolbarItem {
    return { key: "search", forms: [box("wide"), box("mid"), box("narrow")], rank: [LIBRARY_RANK.searchMid, LIBRARY_RANK.searchNarrow] };
}

// ============================================================================
// Library core
// ============================================================================

interface LibraryCoreProps extends EastChakraLibraryProps {
    /** The slice rail: its affordances join the toolbar's row. A `search`
     *  among them narrows the fed rows, so the built-in search is not drawn. */
    rail?: { slice: SliceBindValue; kinds: readonly string[] } | undefined;
}

function LibraryCore({ value, storageKey, rail, renderMedia, empty, onCardEnter, facetFilter, search, searchCount, noMatch, noMatchView, extras, clicks, groupMark, narrowing, pending = false }: LibraryCoreProps) {
    const styles = useSlotRecipe({ key: "library" })() as SlotStyles;
    // Counts, in the app's locale (#850).
    const words = useFormatters();

    const groupOptions = value.groupOptions;
    const dimOptions = value.dimOptions;
    const dimOrder = useMemo(() => dimOptions.map(d => d.key), [dimOptions]);

    const { state: toolbar, setState: setToolbar } = usePersistedState<LibraryToolbarState>(`${storageKey}.toolbar`, {
        groupKey: groupOptions[0]?.key ?? null,
        activeDims: [...value.defaultDimensions],
        filters: {},
        layout: getSomeorUndefined(value.layout)?.type,
    }, readLibraryToolbar);
    const [query, setQuery] = useState("");
    const filterOptions = value.filterOptions;
    const activeFilters = useMemo(() => facetFilter?.values ?? toolbar.filters ?? {}, [facetFilter?.values, toolbar.filters]);

    const onCardClickFn = useMemo(() => getSomeorUndefined(value.onCardClick), [value.onCardClick]);
    const handleCardClick = useCallback((key: string) => {
        if (onCardClickFn) queueMicrotask(() => onCardClickFn(key));
    }, [onCardClickFn]);
    // A card's click: the Library's, where its host lets the card take it.
    const clickOf = useCallback((item: LibraryItemValue) => (onCardClickFn !== undefined && (clicks === undefined || clicks(item)) ? handleCardClick : undefined),
        [onCardClickFn, clicks, handleCardClick]);

    const frameSink = useDropSink("library", value.id);

    const setGroup = useCallback((key: string | null) => {
        setToolbar(prev => ({ ...prev, groupKey: key }));
    }, [setToolbar]);
    const toggleDim = useCallback((key: string) => {
        setToolbar(prev => ({
            ...prev,
            activeDims: prev.activeDims.includes(key)
                ? prev.activeDims.filter(k => k !== key)
                : [...prev.activeDims, key],
        }));
    }, [setToolbar]);

    const toggleFilter = useCallback((facet: string, checked: string) => {
        const current = activeFilters[facet] ?? [];
        const next = current.includes(checked) ? current.filter(v => v !== checked) : [...current, checked];
        const filters = { ...activeFilters, [facet]: next };
        if (facetFilter !== undefined) facetFilter.onChange(filters);
        else setToolbar(prev => ({ ...prev, filters }));
    }, [setToolbar, activeFilters, facetFilter]);
    const clearFilters = useCallback(() => {
        if (facetFilter !== undefined) facetFilter.onChange({});
        else setToolbar(prev => ({ ...prev, filters: {} }));
    }, [setToolbar, facetFilter]);

    // Each facet's values, in the order the cards first hold them.
    const facetValues = useMemo(() => {
        const out = new Map<string, string[]>();
        for (const option of filterOptions) {
            const seen = new Set<string>();
            for (const item of value.items) for (const v of item.facets.get(option.key) ?? []) seen.add(v);
            out.set(option.key, [...seen]);
        }
        return out;
    }, [filterOptions, value.items]);

    const lowerQuery = query.trim().toLowerCase();
    // A card hides when the search does not match it, or when a facet with
    // values checked holds none of them.
    const hides = useCallback((item: LibraryItemValue) => {
        if (lowerQuery !== "" && !itemSearchText(item).includes(lowerQuery)) return true;
        for (const option of filterOptions) {
            const checked = activeFilters[option.key] ?? [];
            if (checked.length === 0) continue;
            const held = item.facets.get(option.key) ?? [];
            if (!held.some(v => checked.includes(v))) return true;
        }
        return false;
    }, [lowerQuery, filterOptions, activeFilters]);
    const showAll = useCallback(() => { setQuery(""); clearFilters(); }, [clearFilters]);

    // Group items preserving first-appearance order; null group key = flat.
    // The quick search and the Filter menu HIDE unmatched cards (the footer
    // carries the hidden count + Show all); only the explicit `filtered` face
    // field dims — the host's deliberate Slice.partition de-emphasis.
    // Group-head summaries come from the root-level `groupSummaries` dict.
    const groups = useMemo<LibraryGroup[]>(() => {
        const groupKey = toolbar.groupKey;
        const summaries = groupKey !== null ? value.groupSummaries.get(groupKey) : undefined;
        const out = new Map<string, LibraryGroup>();
        const put = (label: string, item: LibraryItemValue) => {
            let entry = out.get(label);
            if (entry === undefined) {
                entry = { label, summary: summaries?.get(label), items: [] };
                out.set(label, entry);
            }
            entry.items.push(item);
        };
        let facetGrouped = false;
        for (const item of value.items) {
            if (hides(item)) continue;
            if (groupKey === null) {
                put("", item);
                continue;
            }
            const single = item.groups.get(groupKey);
            if (single !== undefined) {
                put(single, item);
                continue;
            }
            const multi = item.facets.get(groupKey);
            if (multi !== undefined) {
                facetGrouped = true;
                if (multi.length > 0) {
                    for (const label of multi) put(label, item);
                } else {
                    put("", item);
                }
                continue;
            }
            put("", item);
        }
        // When grouping by a multi-valued facet (e.g. Tags or Collections), place items with no values at the end under "Other".
        if (facetGrouped && out.size > 1 && out.has("")) {
            const ungrouped = out.get("")!;
            out.delete("");
            const fallbackLabel = out.has("Other") ? "Ungrouped" : "Other";
            out.set(fallbackLabel, { ...ungrouped, label: fallbackLabel, summary: summaries?.get(fallbackLabel) });
        }
        return [...out.values()];
    }, [value.items, value.groupSummaries, toolbar.groupKey, hides]);

    const hiddenCount = useMemo(
        () => value.items.filter(hides).length,
        [value.items, hides],
    );
    // Nothing to show: its host's narrowing left none of what it narrows, in the host's words — above any item the narrowing does not
    // touch; no item at all, in the host's words; or a search or a filter that hides every card, in its words or the Library's.
    // While cards it is to list are read, nothing is said: its pending rows stand where they go (CL13).
    const narrowedOut = narrowing !== undefined && (value.items.length === 0 || narrowing.emptied === true) ? narrowing : undefined;
    const nothing: LibraryEmpty | undefined = pending ? undefined : narrowedOut !== undefined ? narrowedOut.empty : value.items.length === 0 ? empty
        : hiddenCount < value.items.length ? undefined
            : noMatch ?? { title: "No matches", description: lowerQuery !== "" ? `Nothing matches "${query.trim()}".` : "No item holds every value the filter checks." };
    const clearNarrowing = narrowedOut?.onClear;
    const noun = getSomeorUndefined(value.noun);

    const hint = getSomeorUndefined(value.hint);
    const addLabel = getSomeorUndefined(value.addLabel);
    const onAddFn = useMemo(() => getSomeorUndefined(value.onAdd), [value.onAdd]);
    // Its add, which in retained content (#1398, CL8) adds nothing.
    const handleAdd = useCallback((event: React.MouseEvent) => {
        if (onAddFn && !inRetained(event.currentTarget)) queueMicrotask(() => onAddFn());
    }, [onAddFn]);

    // ── Scroll region + virtualization ──────────────────────────────────────
    // With a height/maxHeight constraint the card grid becomes the Library's
    // own scroll region and rows virtualize; unconstrained, the component
    // grows to content height (the pre-#258 behaviour, ancestor scrolls).
    const style = useMemo(() => getSomeorUndefined(value.style), [value.style]);
    // Uniform sizing (#320) — `"fill"` → 100% of the parent box.
    const height = parseCssSize(style ? getSomeorUndefined(style.height) : undefined);
    const maxHeight = parseCssSize(style ? getSomeorUndefined(style.maxHeight) : undefined);
    const scrollable = height !== undefined || maxHeight !== undefined;
    // A gallery's layout: where its author starts it, then the viewer's pick
    // from the toolbar's switch, kept with the rest of the toolbar. An
    // author's layout that moves (an expression) moves it. Without its
    // toolbar there is no switch: the host that drives the layout says it.
    const gallery = getSomeorUndefined(value.variant)?.type === "gallery";
    const authorLayout = getSomeorUndefined(value.layout)?.type;
    const lastAuthorLayout = useRef(authorLayout);
    useEffect(() => {
        if (authorLayout === lastAuthorLayout.current) return;
        lastAuthorLayout.current = authorLayout;
        if (authorLayout !== undefined) setToolbar(prev => ({ ...prev, layout: authorLayout }));
    }, [authorLayout, setToolbar]);
    const layout = (value.toolbar ? toolbar.layout : undefined) ?? authorLayout ?? "grid";
    const pickLayout = useCallback((next: LibraryLayout) => {
        setToolbar(prev => ({ ...prev, layout: next }));
    }, [setToolbar]);
    // Its columns, and where its media sits — at the start in a list,
    // whatever the grid puts it.
    const placement = layout === "list" ? "start" : (style ? getSomeorUndefined(style.mediaPlacement)?.type : undefined) ?? "top";
    const galleryColumns = Number((style ? getSomeorUndefined(style.columns) : undefined) ?? 3n);
    const mediaSize = parseCssSize(style ? getSomeorUndefined(style.mediaSize) : undefined);
    // A gallery's cards are as tall as their media and facts, so it mounts every one.
    const virtualEnabled = !gallery && scrollable && (style ? getSomeorUndefined(style.virtualization) : undefined) !== false;

    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [columns, setColumns] = useState(1);
    useEffect(() => {
        if (!scrollable) return;
        const el = scrollRef.current;
        if (el === null) return;
        const measure = () => setColumns(libraryColumnsFor(el.clientWidth));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [scrollable]);

    const entries = useMemo(
        () => (virtualEnabled ? libraryEntries(groups, columns) : []),
        [virtualEnabled, groups, columns],
    );

    const virtualizer = useVirtualizer({
        count: entries.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: (index) => (entries[index]?.kind === "groupHead" ? 36 : 56),
        paddingStart: VIRTUAL_PAD_START,
        paddingEnd: VIRTUAL_PAD_END,
        overscan: 4,
        // measureElement corrects the estimate — card rows vary with the
        // toggled dimensions; group heads differ from card rows. A row a
        // closed tab or a collapsed pane hides keeps its size: measured there
        // at nothing, it would move the rows and the scroll as it shows again.
        // Its height is its layout's own (`rowLayoutHeight`), whatever transform an
        // ancestor draws it under.
        measureElement: (el, entry, instance) => sizeWhileHidden(el, instance) ?? rowLayoutHeight(el, entry),
    });

    // Persist the top visible ENTRY INDEX, debounced; never a pixel scrollTop
    // (#143 convention — a clamped index survives data and column changes).
    const scrollSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const handleScrollPersist = useCallback(() => {
        if (!virtualEnabled) return;
        if (scrollSaveTimer.current) clearTimeout(scrollSaveTimer.current);
        scrollSaveTimer.current = setTimeout(() => {
            const topIndex = virtualizer.getVirtualItems()[0]?.index ?? 0;
            setToolbar(prev => (prev.scrollIndex === topIndex ? prev : { ...prev, scrollIndex: topIndex }));
        }, 150);
    }, [virtualEnabled, virtualizer, setToolbar]);

    const didRestoreScroll = useRef(false);
    useEffect(() => {
        if (!virtualEnabled || didRestoreScroll.current || entries.length === 0) return;
        didRestoreScroll.current = true;
        const saved = toolbar.scrollIndex ?? 0;
        if (saved <= 0) return;
        const index = Math.min(saved, entries.length - 1);
        // rAF so the scroll container has a measured height before scrolling.
        requestAnimationFrame(() => virtualizer.scrollToIndex(index, { align: "start" }));
    // Restore once, as soon as entries exist; deliberately not re-run on later changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [virtualEnabled, entries.length]);

    const searchable = value.searchable && !(rail?.kinds.includes("search") ?? false);
    // The rail's affordances, as items of the toolbar's one row.
    const railItems = useSliceToolbarItems(rail?.slice, [{ key: "rail", kinds: rail?.kinds ?? [] }]);

    // ⌘ / focuses the search box of the Library last pointed at or focused.
    const { searchRef, claim: claimSearch } = useLibrarySearchShortcut(searchable);

    // The search box at a width the toolbar folds it to — one element in
    // every form, so the field keeps its focus and its text as the row folds.
    // While cards are read, how many it will hold is not known: it counts none.
    const searchBox = (size: LibrarySearchSize) => (
        <LibrarySearchBox size={size} inputRef={searchRef} query={query} onQuery={setQuery}
            placeholder={search ?? (pending ? `Search ${noun?.plural ?? "items"}…`
                : `Search ${words.number(searchCount ?? value.items.length)} ${(searchCount ?? value.items.length) === 1 ? (noun?.singular ?? "item") : (noun?.plural ?? "items")}…`)}
            label={search ?? "Search library"} />
    );
    const checkedFilters = filterOptions.reduce((n, o) => n + (activeFilters[o.key]?.length ?? 0), 0);
    // One row, the shared toolbar's: the rail and the search, then the
    // grouping; at the row's end the caption, the secondary facts, the
    // filter and a gallery's layout switch — folded on one ladder, in the
    // order LIBRARY_RANK gives.
    const toolbarItems: ReadonlyArray<ToolbarItem | false | undefined> = [
        ...railItems,
        searchable && librarySearchItem(searchBox),
        groupOptions.length > 0 && {
            key: "group",
            forms: [
                <LibraryGroupMenu options={groupOptions} active={toolbar.groupKey} onPick={setGroup} compact={false} styles={styles} />,
                <LibraryGroupMenu options={groupOptions} active={toolbar.groupKey} onPick={setGroup} compact styles={styles} />,
            ],
            rank: LIBRARY_RANK.group,
            version: toolbar.groupKey,
        },
        hint !== undefined && {
            key: "hint",
            side: "end",
            forms: [<Box as="span" css={styles.hint}>{hint}</Box>, null],
            rank: LIBRARY_RANK.hint,
            version: hint,
        },
        dimOptions.length > 0 && {
            key: "dims",
            side: "end",
            forms: [
                <LibraryDimMenu options={dimOptions} active={toolbar.activeDims} onToggle={toggleDim} compact={false} styles={styles} />,
                <LibraryDimMenu options={dimOptions} active={toolbar.activeDims} onToggle={toggleDim} compact styles={styles} />,
            ],
            rank: LIBRARY_RANK.menus,
        },
        filterOptions.length > 0 && {
            key: "filter",
            side: "end",
            forms: [
                <LibraryFilterMenu options={filterOptions} values={facetValues} active={activeFilters}
                    onToggle={toggleFilter} onClear={clearFilters} compact={false} styles={styles} />,
                <LibraryFilterMenu options={filterOptions} values={facetValues} active={activeFilters}
                    onToggle={toggleFilter} onClear={clearFilters} compact styles={styles} />,
            ],
            rank: LIBRARY_RANK.menus,
            version: checkedFilters,
        },
        gallery && {
            key: "layout",
            side: "end",
            forms: [<LibraryLayoutSwitch layout={layout} onPick={pickLayout} />],
        },
    ];

    const galleryGridProps = {
        css: styles.galleryGrid,
        "data-layout": layout,
        "data-media": placement,
        style: {
            "--library-columns": String(galleryColumns),
            ...(mediaSize !== undefined ? { "--library-media": mediaSize } : {}),
        } as CSSProperties,
    };
    // A gallery's add action is its dashed last card.
    const addCard = gallery && addLabel !== undefined ? (
        <chakra.button type="button" css={styles.galleryAdd} onClick={handleAdd} data-library-add="">
            <Box as="span" css={styles.galleryAddIcon} aria-hidden>
                <FontAwesomeIcon icon={faPlus} />
            </Box>
            <Box as="span" css={styles.galleryAddLabel}>{addLabel}</Box>
        </chakra.button>
    ) : null;

    const bodyContent = gallery ? (
        groups.length === 0 ? (
            addCard !== null && <Box {...galleryGridProps}>{addCard}</Box>
        ) : groups.map((group, i) => (
            <Box key={group.label || "_flat"} css={styles.group}>
                {group.label !== "" && (
                    <LibraryGroupHead label={group.label} count={group.items.length} summary={group.summary} styles={styles} mark={groupMark?.(group.label)} />
                )}
                <Box {...galleryGridProps}>
                    {(() => {
                        const keys = itemReactKeys(group.items);
                        return group.items.map((item, idx) => (
                            <LibraryGalleryCard
                                key={keys[idx]!}
                                libraryId={value.id}
                                item={item}
                                dimOrder={dimOrder}
                                activeDims={toolbar.activeDims}
                                filtered={item.filtered}
                                styles={styles}
                                onCardClick={clickOf(item)}
                                onCardEnter={onCardEnter}
                                storageKey={storageKey}
                                renderMedia={renderMedia}
                                extras={extras?.(item)}
                            />
                        ));
                    })()}
                    {i === groups.length - 1 && addCard}
                </Box>
            </Box>
        ))
    ) : virtualEnabled ? (
        <Box css={styles.canvas} style={{ height: `${virtualizer.getTotalSize()}px` }}>
            {virtualizer.getVirtualItems().map(virtualItem => {
                const entry = entries[virtualItem.index]!;
                return (
                    <Box
                        key={virtualItem.key}
                        ref={virtualizer.measureElement}
                        data-index={virtualItem.index}
                        css={styles.row}
                        {...(entry.kind === "groupHead" ? { "data-head": "" } : { "data-cards": "" })}
                        {...(virtualItem.index === 0 ? { "data-first": "" } : {})}
                        style={{ transform: `translateY(${virtualItem.start}px)` }}
                    >
                        {entry.kind === "groupHead" ? (
                            <LibraryGroupHead label={entry.label} count={entry.count} summary={entry.summary} styles={styles} mark={groupMark?.(entry.label)} />
                        ) : (
                            <Box css={styles.rowGrid} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                                {(() => {
                                    const keys = itemReactKeys(entry.items);
                                    return entry.items.map((item, idx) => (
                                        <LibraryCard
                                            key={keys[idx]!}
                                            libraryId={value.id}
                                            item={item}
                                            dimOrder={dimOrder}
                                            activeDims={toolbar.activeDims}
                                            filtered={item.filtered}
                                            styles={styles}
                                            onCardClick={clickOf(item)}
                                            onCardEnter={onCardEnter}
                                            extras={extras?.(item)}
                                        />
                                    ));
                                })()}
                            </Box>
                        )}
                    </Box>
                );
            })}
        </Box>
    ) : (
        groups.map(group => (
            <Box key={group.label || "_flat"} css={styles.group}>
                {group.label !== "" && (
                    <LibraryGroupHead label={group.label} count={group.items.length} summary={group.summary} styles={styles} mark={groupMark?.(group.label)} />
                )}
                <Box css={styles.grid}>
                    {(() => {
                        const keys = itemReactKeys(group.items);
                        return group.items.map((item, idx) => (
                            <LibraryCard
                                key={keys[idx]!}
                                libraryId={value.id}
                                item={item}
                                dimOrder={dimOrder}
                                activeDims={toolbar.activeDims}
                                filtered={item.filtered}
                                styles={styles}
                                onCardClick={clickOf(item)}
                                onCardEnter={onCardEnter}
                                extras={extras?.(item)}
                            />
                        ));
                    })()}
                </Box>
            </Box>
        ))
    );

    return (
        <Box
            css={styles.root}
            ref={frameSink}
            data-library={value.id}
            {...(scrollable ? { "data-scrollable": "" } : {})}
            // Without its toolbar the Library is a host's: its cards sit in the host's frame.
            {...(value.toolbar ? {} : { "data-hosted": "" })}
            style={scrollable ? { height, maxHeight } : undefined}
            onPointerEnter={claimSearch}
            onFocus={claimSearch}
        >
            {value.toolbar && toolbarItems.some(Boolean) && (
                <Box css={styles.toolbar} data-slot="toolbar">
                    <Toolbar items={toolbarItems} />
                </Box>
            )}
            <Box
                ref={scrollRef}
                css={scrollable ? [styles.body, virtualScrollbarCss] : styles.body}
                {...(scrollable ? { "data-scrollable": "" } : {})}
                {...(virtualEnabled ? { "data-virtual": "" } : {})}
                onScroll={handleScrollPersist}
            >
                {nothing !== undefined && (noMatchView !== undefined && narrowedOut === undefined && value.items.length > 0 ? noMatchView(query.trim(), showAll) : <LibraryEmptyState said={nothing} onClear={clearNarrowing} />)}
                {bodyContent}
                {pending && <LibraryPendingRows styles={styles} />}
            </Box>
            {(hiddenCount > 0 || (!gallery && addLabel !== undefined)) && (
                // The shared pane foot: what the search and the filter hide, with Show all, and the add at its end.
                <PaneFoot>
                    {hiddenCount > 0 && <PaneFootHidden note={`${words.number(hiddenCount)} hidden by filter`} action="Show all" onAction={showAll} />}
                    {!gallery && addLabel !== undefined && (
                        <Box as="button" css={styles.addAction} onClick={handleAdd} data-library-footer-add="">
                            <FontAwesomeIcon icon={faPlus} />
                            {addLabel}
                        </Box>
                    )}
                </PaneFoot>
            )}
        </Box>
    );
}

// ============================================================================
// Library — slice chrome wrapper
// ============================================================================

/**
 * Renders an East UI Library value — a draggable palette of assignable
 * items. Registers as the DnD **source** under `value.id` (cards start
 * `add` drags; the frame is the return-to-palette sink). The quick search
 * hides unmatched cards (footer: hidden count + Show all); the `filtered`
 * face field dims a card instead — the host's deliberate de-emphasis.
 *
 * Without `slice` it renders the bare palette. With the `slice` chrome
 * option it renders the frame chassis itself — the listed affordances join
 * the Library's one toolbar row, folding on its ladder, and a derived-count
 * footer. Chrome only: the items are whatever the host fed
 * (`Slice.rows(slice)` or `Slice.partition` + `filtered`
 * upstream); the Library never narrows its own data.
 */
export const EastChakraLibrary = memo(function EastChakraLibrary(props: EastChakraLibraryProps) {
    const chrome = getSomeorUndefined(props.value.slice as never) as
        { slice: unknown; affordances: ReadonlyArray<{ type: string }> } | undefined;
    const slice = chrome?.slice as SliceBindValue | undefined;
    useSliceReactivity(slice?.key);
    const frameStyles = useSlotRecipe({ key: "sliceFrame" })() as SlotStyles;
    // The footer's counts, in the app's locale (#850).
    const words = useFormatters();
    if (chrome === undefined || slice === undefined) return <LibraryCore {...props} />;

    const state = slice.read();
    const configuredKinds = chrome.affordances.map(a => a.type);
    const affordanceKinds = railAffordanceKinds(configuredKinds, state);
    const total = Number(slice.totalCount() as bigint);
    const result = Number(slice.resultCount() as bigint);
    const pct = total > 0 ? Math.round((1 - result / total) * 100) : 0;

    return (
        <Box css={{ ...frameStyles.root, height: "100%", minHeight: 0, display: "flex", flexDirection: "column" }}>
            <Box css={{ ...frameStyles.frameBody, flex: "1 1 0%", minHeight: 0, overflow: "hidden" }}>
                <LibraryCore {...props} rail={{ slice, kinds: affordanceKinds }} />
            </Box>
            <Box css={{ ...frameStyles.frameFooter, flexShrink: 0 }}>
                <Box as="span" css={frameStyles.frameFooterStat}>{words.number(result)}</Box>
                <Box as="span">{`items · of ${words.number(total)}`}</Box>
                {pct > 0 && <Box as="span" css={frameStyles.frameFooterDelta}>{`· −${words.percent(pct / 100)}`}</Box>}
            </Box>
        </Box>
    );
}, (prev, next) => libraryEqual(prev.value, next.value) && prev.storageKey === next.storageKey && prev.renderMedia === next.renderMedia
    && prev.empty?.title === next.empty?.title && prev.empty?.description === next.empty?.description && prev.onCardEnter === next.onCardEnter && prev.facetFilter === next.facetFilter
    && prev.search === next.search && prev.noMatchView === next.noMatchView && prev.noMatch?.title === next.noMatch?.title && prev.noMatch?.description === next.noMatch?.description
    && prev.extras === next.extras && prev.clicks === next.clicks && prev.groupMark === next.groupMark
    && prev.narrowing?.empty.title === next.narrowing?.empty.title && prev.narrowing?.empty.description === next.narrowing?.empty.description
    && prev.narrowing?.onClear === next.narrowing?.onClear && prev.narrowing?.emptied === next.narrowing?.emptied
    && prev.pending === next.pending);
