/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraDeck` — renderer for the Deck grouped card collection (#359).
 *
 * Every card carries an EXPLICIT status colour from the deck's status
 * registry: a solid saturated status tag (+ matched dot, optionally
 * pulsing), a faint status-tinted face wash and a status-coloured fill
 * bar — so state reads at a glance while the surface stays in the
 * quiet, bordered, shadow-free house style. Status colours are the
 * standard tokens or custom CSS colours; the tint is derived. Metrics
 * render RAW values through the shared format module's one interpreter
 * (`tickFormatter` — the same code path as chart ticks, #850), in the app's
 * locale, so a deck metric and an axis format identically.
 *
 * The VIEW state is an anchored POPOVER CARD on the Chakra popover
 * machine (virtual anchor + Positioner): `onClick` / `onHover` content
 * renders beneath a head INHERITED from the card face. `Deck.Readout`,
 * `Deck.Rows` and `Deck.Note` are the recipe-styled popover-body
 * vocabulary. Filtering and search flow through the SLICE interface
 * (rail cluster + derived-count footer, like Table).
 *
 * The cards, their groups and their heads are the shared part `DeckCards`
 * (`cards.tsx`), which a Studio visual's deck draws too (#1879); this draws
 * the toolbar, the popovers, the footer and the legend around it.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, Fragment } from "react";
import { Box, Popover as ChakraPopover, Portal, chakra, useRecipe, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import { equivalentFor, type ValueTypeOf } from "@elaraai/east";
import { Deck, Slice as SliceInternal } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";
import { EastChakraComponent } from "../../component";
import { usePersistedState } from "../../hooks/usePersistedState";
import { keptRead } from "../../platform/kept.js";
import { useHoverCapable } from "../../contracts/adaptive.js";
import { parseCssSize } from "../../style/parse-size.js";
import { useFormatters } from "../../format/index.js";
import { SliceRailCluster } from "../../slice/rail";
import { railAffordanceKinds } from "../../slice/rail-kinds.js";
import { useSliceReactivity } from "../../slice/use-slice-reactivity";
import { DeckCards, StatusTag, resolveStatus, scalarText, solidIcon, statusVars, type DeckCardAttrs, type DeckCardsGroup, type ResolvedStatus } from "./cards.js";

const deckEqual = equivalentFor(Deck.Types.Deck);
const readoutEqual = equivalentFor(Deck.Types.Readout);
const rowsEqual = equivalentFor(Deck.Types.Rows);
const noteEqual = equivalentFor(Deck.Types.Note);

/** East Deck value type. */
export type DeckValue = ValueTypeOf<typeof Deck.Types.Deck>;

/** East Deck item value type. */
export type DeckItemValue = ValueTypeOf<typeof Deck.Types.Item>;

/** East Deck readout payload value type. */
export type DeckReadoutValue = ValueTypeOf<typeof Deck.Types.Readout>;

/** East Deck rows payload value type. */
export type DeckRowsValue = ValueTypeOf<typeof Deck.Types.Rows>;

/** East Deck note payload value type. */
export type DeckNoteValue = ValueTypeOf<typeof Deck.Types.Note>;

export interface EastChakraDeckProps {
    value: DeckValue;
    storageKey: string;
}

type SlotStyles = Record<string, SystemStyleObject>;

/** Hover-peek intent delay (ms) — long enough to skip pass-through. */
const PEEK_DELAY = 300;

// ============================================================================
// Popover card (the VIEW state — head inherited from the card face)
// ============================================================================

function DeckPopover({ item, st, body, mode, getAnchorRect, onDismiss, contentRef, styles, storageKey }: {
    item: DeckItemValue;
    st: ResolvedStatus | undefined;
    body: object;
    mode: "click" | "hover";
    getAnchorRect: () => DOMRect | null;
    onDismiss: () => void;
    contentRef: React.MutableRefObject<HTMLDivElement | null> | undefined;
    styles: SlotStyles;
    storageKey: string;
}) {
    const icon = solidIcon(getSomeorUndefined(item.icon));
    const sublabel = getSomeorUndefined(item.sublabel);
    return (
        <ChakraPopover.Root
            open
            onOpenChange={(e: { open: boolean }) => { if (!e.open) onDismiss(); }}
            positioning={{ placement: "right-start", getAnchorRect }}
            autoFocus={mode === "click"}
            modal={false}
        >
            <Portal>
                <ChakraPopover.Positioner>
                    <ChakraPopover.Content
                        css={styles.pop}
                        data-mode={mode}
                        data-status={st !== undefined ? "" : undefined}
                        aria-label={item.title}
                        style={statusVars(st)}
                        {...(contentRef !== undefined ? { ref: contentRef } : {})}
                        onKeyDown={(e: React.KeyboardEvent) => {
                            if (mode === "click" && e.key === "Escape") { e.preventDefault(); onDismiss(); }
                        }}
                    >
                        <Box css={styles.popHead}>
                            {icon !== undefined && (
                                <Box css={styles.cardIcon}><FontAwesomeIcon icon={icon} /></Box>
                            )}
                            <Box css={styles.cardId}>
                                <Box as="span" css={styles.cardName}>{item.title}</Box>
                                {sublabel !== undefined && <Box as="span" css={styles.cardSub}>{sublabel}</Box>}
                            </Box>
                            {st !== undefined && <StatusTag st={st} styles={styles} />}
                            {mode === "click" && (
                                <chakra.button type="button" css={styles.popClose} aria-label="Close"
                                    onClick={onDismiss}>
                                    <FontAwesomeIcon icon={faXmark} />
                                </chakra.button>
                            )}
                        </Box>
                        <Box css={styles.popBody}>
                            <EastChakraComponent value={body as never} storageKey={`${storageKey}.${mode}.${item.key}`} />
                        </Box>
                    </ChakraPopover.Content>
                </ChakraPopover.Positioner>
            </Portal>
        </ChakraPopover.Root>
    );
}

// ============================================================================
// Popover building blocks (Deck.Readout / Deck.Rows / Deck.Note)
// ============================================================================

/**
 * Renders a Deck readout rail — a bordered grid of big mono values.
 *
 * @param props - component props
 * @param props.value - the decoded `Deck.Types.Readout` payload
 * @returns the readout element
 */
export const EastChakraDeckReadout = memo(function EastChakraDeckReadout({ value }: { value: DeckReadoutValue }) {
    const styles = useSlotRecipe({ key: "deck" })() as SlotStyles;
    const words = useFormatters();
    return (
        <Box css={styles.readout}>
            {value.cells.map((cell, i) => {
                const raw = getSomeorUndefined(cell.value);
                const unit = getSomeorUndefined(cell.unit);
                return (
                    <Box key={i} css={styles.readoutCell}>
                        <Box css={styles.readoutK}>{cell.label}</Box>
                        <Box css={styles.readoutV}
                            data-warn={cell.warn ? "" : undefined}
                            data-muted={raw === undefined ? "" : undefined}>
                            {scalarText(raw, cell.format, cell.text, words)}
                            {unit !== undefined && <Box as="span" css={styles.readoutU}>{unit}</Box>}
                        </Box>
                    </Box>
                );
            })}
        </Box>
    );
}, (prev, next) => readoutEqual(prev.value, next.value));

/**
 * Renders Deck detail rows — mono-uppercase keys with body-voice values.
 *
 * @param props - component props
 * @param props.value - the decoded `Deck.Types.Rows` payload
 * @returns the rows element
 */
export const EastChakraDeckRows = memo(function EastChakraDeckRows({ value }: { value: DeckRowsValue }) {
    const styles = useSlotRecipe({ key: "deck" })() as SlotStyles;
    return (
        <Box css={styles.drows}>
            {value.rows.map((row, i) => (
                <Box key={i} css={styles.drow}>
                    <Box as="span" css={styles.drowK}>{row.label}</Box>
                    <Box as="span" css={styles.drowV}>{row.value}</Box>
                </Box>
            ))}
        </Box>
    );
}, (prev, next) => rowsEqual(prev.value, next.value));

/**
 * Renders a Deck note — the dashed-top mono footnote.
 *
 * @param props - component props
 * @param props.value - the decoded `Deck.Types.Note` payload
 * @returns the note element
 */
export const EastChakraDeckNote = memo(function EastChakraDeckNote({ value }: { value: DeckNoteValue }) {
    const styles = useSlotRecipe({ key: "deck" })() as SlotStyles;
    return <Box css={styles.note}>{value.text}</Box>;
}, (prev, next) => noteEqual(prev.value, next.value));

// ============================================================================
// Core
// ============================================================================

interface DeckToolbarState {
    groupKey: string | null;
    collapsed: string[];
}

/** The toolbar's state, as storage keeps it. */
const readDeckToolbar = keptRead.record<DeckToolbarState>({ groupKey: keptRead.nullable(keptRead.string), collapsed: keptRead.array(keptRead.string) });

interface DeckGroup {
    label: string;
    summary: string | undefined;
    items: DeckItemValue[];
}

function DeckCore({ value, storageKey }: EastChakraDeckProps) {
    const styles = useSlotRecipe({ key: "deck" })() as SlotStyles;
    const chip = useRecipe({ key: "chip" });

    const groupOptions = value.groupOptions;
    const { state: toolbar, setState: setToolbar } = usePersistedState<DeckToolbarState>(`${storageKey}.toolbar`, {
        groupKey: groupOptions[0]?.key ?? null,
        collapsed: [],
    }, readDeckToolbar);

    const setGroup = useCallback((key: string | null) => {
        setToolbar(prev => ({ ...prev, groupKey: key, collapsed: [] }));
    }, [setToolbar]);
    const toggleCollapsed = useCallback((label: string) => {
        setToolbar(prev => ({
            ...prev,
            collapsed: prev.collapsed.includes(label)
                ? prev.collapsed.filter(l => l !== label)
                : [...prev.collapsed, label],
        }));
    }, [setToolbar]);

    // Group items preserving first-appearance order; null group key = flat.
    const groups = useMemo<DeckGroup[]>(() => {
        const groupKey = toolbar.groupKey;
        const summaries = groupKey !== null ? value.groupSummaries.get(groupKey) : undefined;
        const out = new Map<string, DeckGroup>();
        for (const item of value.items) {
            const label = (groupKey !== null ? item.groups.get(groupKey) : undefined) ?? "";
            let entry = out.get(label);
            if (entry === undefined) {
                entry = { label, summary: summaries?.get(label), items: [] };
                out.set(label, entry);
            }
            entry.items.push(item);
        }
        return [...out.values()];
    }, [value.items, value.groupSummaries, toolbar.groupKey]);

    // The groups as the shared cards draw them: each folded by its label, and headed by its status where it is one.
    const cardGroups = useMemo(() => groups.map((group): DeckCardsGroup => ({
        key: group.label,
        label: group.label,
        status: group.label !== "" ? group.label : undefined,
        summary: group.summary,
        items: group.items,
    })), [groups]);

    const onCardClickFn = useMemo(() => getSomeorUndefined(value.onCardClick), [value.onCardClick]);
    const onOpenFn = useMemo(() => getSomeorUndefined(value.onOpen), [value.onOpen]);
    const onCloseFn = useMemo(() => getSomeorUndefined(value.onClose), [value.onClose]);
    const statusOf = useCallback(
        (item: DeckItemValue): ResolvedStatus | undefined => resolveStatus(value.statuses, getSomeorUndefined(item.status)),
        [value.statuses]);

    // Card elements — the popover machine's virtual anchor source.
    const cardEls = useRef(new Map<string, HTMLElement>());
    const registerEl = useCallback((key: string, el: HTMLElement | null) => {
        if (el === null) cardEls.current.delete(key);
        else cardEls.current.set(key, el);
    }, []);
    const anchorRectFor = useCallback((key: string) => () => {
        const el = cardEls.current.get(key);
        return el !== undefined ? el.getBoundingClientRect() : null;
    }, []);

    // Click popover — sticky; the machine owns Esc / outside dismissal.
    const [open, setOpen] = useState<string | null>(null);
    const openItem = useMemo(
        () => (open !== null ? value.items.find(i => i.key === open) : undefined),
        [value.items, open]);
    const openBody = openItem !== undefined ? getSomeorUndefined(openItem.detail) : undefined;
    // Idempotent: the machine's dismissal AND the explicit close paths can
    // both fire for one close — onClose must report once.
    const close = useCallback(() => {
        if (open === null) return;
        setOpen(null);
        if (onCloseFn) queueMicrotask(() => { void onCloseFn(); });
    }, [open, onCloseFn]);
    const activate = useCallback((item: DeckItemValue) => {
        if (getSomeorUndefined(item.detail) !== undefined) {
            setOpen(item.key);
            if (onOpenFn) queueMicrotask(() => { void onOpenFn(item.key); });
        }
        if (onCardClickFn) queueMicrotask(() => onCardClickFn(item.key));
    }, [onOpenFn, onCardClickFn]);
    // Outside-dismissal fallback alongside the machine's interact-outside
    // (harmless double-fire — close is idempotent).
    const popContentRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (open === null) return;
        const onDown = (e: Event) => {
            const content = popContentRef.current;
            if (content !== null && !content.contains(e.target as Node)) close();
        };
        document.addEventListener("pointerdown", onDown);
        return () => document.removeEventListener("pointerdown", onDown);
    }, [open, close]);

    // Hover peek — hover-capable pointers only; delayed to skip pass-through.
    const hoverCapable = useHoverCapable();
    const [peek, setPeek] = useState<string | null>(null);
    const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hoverStart = useCallback((item: DeckItemValue) => {
        if (!hoverCapable || getSomeorUndefined(item.hover) === undefined) return;
        if (peekTimer.current !== null) clearTimeout(peekTimer.current);
        peekTimer.current = setTimeout(() => { setPeek(item.key); }, PEEK_DELAY);
    }, [hoverCapable]);
    const hoverEnd = useCallback(() => {
        if (peekTimer.current !== null) clearTimeout(peekTimer.current);
        peekTimer.current = null;
        setPeek(null);
    }, []);
    useEffect(() => () => { if (peekTimer.current !== null) clearTimeout(peekTimer.current); }, []);
    const peekItem = useMemo(
        () => (peek !== null ? value.items.find(i => i.key === peek) : undefined),
        [value.items, peek]);
    const peekBody = peekItem !== undefined ? getSomeorUndefined(peekItem.hover) : undefined;

    // Each card's own element: the popover's anchor, a tap target where it opens a view or reports its tap, and a hover peek.
    const cardAttrs = useCallback((item: DeckItemValue): DeckCardAttrs => {
        const activatable = onCardClickFn !== undefined || getSomeorUndefined(item.detail) !== undefined;
        return {
            ref: (el: HTMLElement | null) => registerEl(item.key, el),
            "data-clickable": activatable ? "" : undefined,
            "data-open": open === item.key ? "" : undefined,
            onMouseEnter: () => hoverStart(item),
            onMouseLeave: hoverEnd,
            ...(activatable ? {
                role: "button",
                tabIndex: 0,
                onClick: () => activate(item),
                onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        activate(item);
                    }
                },
            } : {}),
        };
    }, [onCardClickFn, registerEl, open, hoverStart, hoverEnd, activate]);

    const layout = getSomeorUndefined(value.layout)?.type ?? "grid";
    const style = useMemo(() => getSomeorUndefined(value.style), [value.style]);
    const height = parseCssSize(style ? getSomeorUndefined(style.height) : undefined);
    const maxHeight = parseCssSize(style ? getSomeorUndefined(style.maxHeight) : undefined);
    const minCardWidth = parseCssSize(style ? getSomeorUndefined(style.minCardWidth) : undefined) ?? "240px";
    const scrollable = height !== undefined || maxHeight !== undefined;

    return (
        <Box
            css={styles.root}
            data-scrollable={scrollable ? "" : undefined}
            style={{
                ...(height !== undefined ? { height } : {}),
                ...(maxHeight !== undefined ? { maxHeight } : {}),
            }}
        >
            {groupOptions.length > 0 && (
                <Box css={styles.toolbar}>
                    <Box css={styles.segGroup}>
                        <Box as="span" css={styles.segLabel}>Group by</Box>
                        {[...groupOptions, { key: null as string | null, label: "None" }].map(g => (
                            <Box
                                key={g.key ?? "∅"}
                                as="button"
                                css={{ ...chip({ tone: toolbar.groupKey === g.key ? "brand" : "neutral", size: "sm" }), cursor: "pointer" }}
                                onClick={() => setGroup(g.key)}
                            >
                                {g.label}
                            </Box>
                        ))}
                    </Box>
                </Box>
            )}
            <DeckCards groups={cardGroups} statuses={value.statuses} layout={layout} minCardWidth={minCardWidth} scrollable={scrollable}
                collapsed={toolbar.collapsed} onToggle={toggleCollapsed} cardAttrs={cardAttrs} storageKey={storageKey} />
            {value.footer.length > 0 && (
                <Box css={styles.footRow}>
                    {value.footer.map((f, i) => (
                        <Fragment key={i}>
                            {i > 0 && <Box as="span" css={styles.footSep}>·</Box>}
                            <Box as="span" css={styles.footK}>{f.label}</Box>
                            <Box as="span" css={styles.footV}>{f.value}</Box>
                        </Fragment>
                    ))}
                </Box>
            )}
            {value.legend && value.statuses.size > 0 && (
                <Box css={styles.legend}>
                    {[...value.statuses.keys()].map(key => {
                        const st = resolveStatus(value.statuses, key);
                        if (st === undefined) return null;
                        return (
                            <Box key={key} css={styles.legendItem}>
                                <Box as="span" css={styles.legendSw} style={{ background: st.color }} />
                                <Box as="span" css={styles.legendLb}>{st.label}</Box>
                                {st.hint !== undefined && <Box as="span" css={styles.legendDs}>{st.hint}</Box>}
                            </Box>
                        );
                    })}
                </Box>
            )}
            {peekItem !== undefined && peekBody !== undefined && peek !== null && open === null && (
                <DeckPopover
                    item={peekItem} st={statusOf(peekItem)} body={peekBody} mode="hover"
                    getAnchorRect={anchorRectFor(peekItem.key)} onDismiss={hoverEnd}
                    contentRef={undefined} styles={styles} storageKey={storageKey}
                />
            )}
            {openItem !== undefined && openBody !== undefined && open !== null && (
                <DeckPopover
                    item={openItem} st={statusOf(openItem)} body={openBody} mode="click"
                    getAnchorRect={anchorRectFor(openItem.key)} onDismiss={close}
                    contentRef={popContentRef} styles={styles} storageKey={storageKey}
                />
            )}
        </Box>
    );
}

// ============================================================================
// Slice wrapper
// ============================================================================

/**
 * Renders an East UI Deck value — the grouped card collection. With slice
 * chrome bound, mounts the shared rail cluster + derived-count footer
 * (the Library convention) — filtering and search flow through it.
 */
export const EastChakraDeck = memo(function EastChakraDeck(props: EastChakraDeckProps) {
    const chrome = getSomeorUndefined(props.value.slice as never) as
        { slice: unknown; affordances: ReadonlyArray<{ type: string }> } | undefined;
    const slice = chrome?.slice as ValueTypeOf<typeof SliceInternal.Types.Bind> | undefined;
    useSliceReactivity(slice?.key);
    const frameStyles = useSlotRecipe({ key: "sliceFrame" })() as SlotStyles;
    // The footer's counts, in the app's locale (#850).
    const words = useFormatters();
    if (chrome === undefined || slice === undefined) return <DeckCore {...props} />;

    const state = slice.read();
    const configuredKinds = chrome.affordances.map(a => a.type);
    const affordanceKinds = railAffordanceKinds(configuredKinds, state);
    const total = Number(slice.totalCount() as bigint);
    const result = Number(slice.resultCount() as bigint);
    const pct = total > 0 ? Math.round((1 - result / total) * 100) : 0;

    return (
        <Box css={{ ...frameStyles.root, height: "100%", minHeight: 0, display: "flex", flexDirection: "column" }}>
            <Box css={{ ...frameStyles.frameEyebrow, flexShrink: 0 }}>
                <SliceRailCluster slice={slice} affordanceKinds={affordanceKinds} />
            </Box>
            <Box css={{ ...frameStyles.frameBody, flex: "1 1 0%", minHeight: 0, overflow: "hidden" }}>
                <DeckCore {...props} />
            </Box>
            <Box css={{ ...frameStyles.frameFooter, flexShrink: 0 }}>
                <Box as="span" css={frameStyles.frameFooterStat}>{words.number(result)}</Box>
                <Box as="span">{`cards · of ${words.number(total)}`}</Box>
                {pct > 0 && <Box as="span" css={frameStyles.frameFooterDelta}>{`· −${words.percent(pct / 100)}`}</Box>}
            </Box>
        </Box>
    );
}, (prev, next) => deckEqual(prev.value, next.value) && prev.storageKey === next.storageKey);
