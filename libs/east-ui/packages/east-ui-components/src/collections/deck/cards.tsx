/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Deck's cards (#359), as a part two hosts draw (#1879): east-ui's `Deck`
 * (`EastChakraDeck`, around its toolbar, its popovers, its footer and its
 * legend) and a Studio visual's deck, whose tile reads its cards from e3.
 *
 * {@link DeckCards} draws groups of cards — each group under a head that
 * folds it, its count and its status's swatch where it is a status's — as a
 * wrapping grid or a list, in a body that scrolls inside its host where the
 * host is of a set height. {@link DeckCard} is one card: its face (title,
 * sublabel, status tag, metrics, facts, fill bar) painted by its status from
 * the deck's registry, each name cut with an ellipsis and whole on hover. A
 * card's own element takes its host's attributes ({@link DeckCardAttrs}) — a
 * Deck's tap and hover, a Studio card's selection — and is a button only
 * where they make it one; `data-open` or `data-selected` ring it in its
 * status's colour.
 *
 * @packageDocumentation
 */

import type { KeyboardEvent, MouseEvent } from "react";
import { Box, chakra, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { findIconDefinition, type IconName } from "@fortawesome/fontawesome-svg-core";
import { faChevronDown, faChevronRight } from "@fortawesome/free-solid-svg-icons";
import type { ValueTypeOf } from "@elaraai/east";
import type { Deck } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";
import { EastChakraComponent } from "../../component";
import { tickFormatter } from "../../charts/spec/tick-format.js";
import { useFormatters, type Formatters } from "../../format/index.js";
import { useSlotStyles } from "../../theme/slot-styles.js";

/** A Deck item, decoded: one card. */
export type DeckItemValue = ValueTypeOf<typeof Deck.Types.Item>;

/** A Deck's status registry, decoded: each status key's look. */
export type DeckStatusesValue = ValueTypeOf<typeof Deck.Types.Statuses>;

/** A slot recipe's styles, by slot. */
export type DeckSlotStyles = Record<string, SystemStyleObject>;

/**
 * Standard status tokens → their theme colour variables: the design system's
 * valence bases, `info` its own blue (`status.info`, never the brand's: #1879),
 * and `neutral` the quiet ink.
 */
const TOKEN_CSS: Record<string, string> = {
    success: "var(--chakra-colors-status-pos)",
    warning: "var(--chakra-colors-status-warn)",
    danger: "var(--chakra-colors-status-neg)",
    info: "var(--chakra-colors-status-info)",
    neutral: "var(--chakra-colors-fg-subtle)",
};

/** A status as a card draws it: its words, its colour and its wash, whether it pulses, and its hint. */
export interface ResolvedStatus {
    /** Its words: the tag's. */
    readonly label: string;
    /** The bold indicator colour (tag / dot / fill bar / hover border). */
    readonly color: string;
    /** The faint face wash derived from it. */
    readonly tint: string;
    /** Whether its tag's dot pulses. */
    readonly pulse: boolean;
    /** What a group head or a legend says of it. */
    readonly hint: string | undefined;
}

/**
 * A card's status key resolved against the deck's registry.
 *
 * @param statuses - The registry
 * @param key - The status key; `undefined` for none
 * @returns How it is drawn; `undefined` for no key, or one the registry does not hold
 */
export function resolveStatus(statuses: DeckStatusesValue, key: string | undefined): ResolvedStatus | undefined {
    if (key === undefined) return undefined;
    const s = statuses.get(key);
    if (s === undefined) return undefined;
    const color = s.color.type === "token" ? (TOKEN_CSS[s.color.value.type] ?? TOKEN_CSS["neutral"]!) : s.color.value;
    return {
        label: s.label,
        color,
        tint: `color-mix(in srgb, ${color} 8%, var(--chakra-colors-bg-surface))`,
        pulse: s.pulse,
        hint: getSomeorUndefined(s.hint),
    };
}

/**
 * The status CSS variables a status paints onto a card or a popover.
 *
 * @param st - The status; `undefined` for none
 * @returns The variables; `undefined` for none
 */
export function statusVars(st: ResolvedStatus | undefined): Record<string, string> | undefined {
    return st !== undefined ? { "--dc": st.color, "--dt": st.tint } : undefined;
}

/**
 * A Font Awesome solid icon, by its name.
 *
 * @param name - Its name; `undefined` for none
 * @returns The icon; `undefined` for none, or a name the set does not hold
 */
export function solidIcon(name: string | undefined) {
    if (name === undefined) return undefined;
    const def = findIconDefinition({ prefix: "fas", iconName: name as IconName });
    return def ?? undefined;
}

/**
 * A scalar as a card prints it — its pre-rendered text, else its raw value in
 * its shared format or as a number — in the app's locale. A value of none with
 * no text of its own is an em dash; with one — a Studio deck's `no data`
 * (#1879) — its text.
 *
 * @param value - The raw value; `undefined` prints its text, else an em dash
 * @param format - Its shared display format
 * @param text - Its pre-rendered text
 * @param words - The app's formatters
 * @returns The text
 */
export function scalarText(
    value: number | undefined,
    format: ValueTypeOf<typeof Deck.Types.Metric>["format"],
    text: ValueTypeOf<typeof Deck.Types.Metric>["text"],
    words: Formatters,
): string {
    const pre = getSomeorUndefined(text);
    if (pre !== undefined) return pre;
    if (value === undefined) return "—";
    const spec = getSomeorUndefined(format);
    if (spec !== undefined) return tickFormatter(spec, "linear", words.locale)(value);
    return words.number(value);
}

/**
 * The solid status tag — the explicit colour indicator.
 *
 * @param props - The status, and the deck's styles
 * @returns The tag
 */
export function StatusTag({ st, styles }: { readonly st: ResolvedStatus; readonly styles: DeckSlotStyles }) {
    return (
        <Box as="span" css={styles.stag} data-pulse={st.pulse ? "" : undefined}>
            <Box as="span" css={styles.sdot} data-part="sdot" />
            {st.label}
        </Box>
    );
}

/**
 * What a card's own element takes from its host: a reference to it, a
 * button's role, place in the tab order and pressed state, its clicks, keys
 * and hovers, and the data attributes its host marks it with
 * (`data-clickable`, `data-open`, `data-selected`).
 */
export interface DeckCardAttrs {
    /** Told the card's element as it mounts, and `null` as it goes. */
    readonly ref?: ((el: HTMLElement | null) => void) | undefined;
    /** Its role: `button` where a press does something. */
    readonly role?: string | undefined;
    /** Its place in the tab order. */
    readonly tabIndex?: number | undefined;
    /** Whether it is pressed: a selected card. */
    readonly "aria-pressed"?: boolean | undefined;
    /** A press. */
    readonly onClick?: ((event: MouseEvent) => void) | undefined;
    /** A key: Enter and Space press it. */
    readonly onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
    /** The pointer coming over it. */
    readonly onMouseEnter?: (() => void) | undefined;
    /** The pointer leaving it. */
    readonly onMouseLeave?: (() => void) | undefined;
    /** Its host's marks: `data-clickable`, `data-open`, `data-selected`, a host's own. */
    readonly [mark: `data-${string}`]: string | undefined;
}

/** Props of {@link DeckCard}. */
export interface DeckCardProps {
    /** The card. */
    readonly item: DeckItemValue;
    /** Its status, resolved; `undefined` for none. */
    readonly st: ResolvedStatus | undefined;
    /** The deck's styles. */
    readonly styles: DeckSlotStyles;
    /** The library's styles: a fact's meter, chips and text. */
    readonly libStyles: DeckSlotStyles;
    /** What its own element takes from its host. */
    readonly attrs: DeckCardAttrs;
    /** Where a custom face keeps its state. */
    readonly storageKey: string;
}

/**
 * One card: its icon, its title over its sublabel — each cut with an
 * ellipsis, whole on hover — its status tag, its metrics, its facts, a
 * custom face and its fill bar, its face washed and its tag, its fill and
 * its ring drawn in its status's colour.
 *
 * @param props - The card, its status, the styles, its host's attributes and where a custom face keeps its state
 * @returns The card
 */
export function DeckCard({ item, st, styles, libStyles, attrs, storageKey }: DeckCardProps) {
    const icon = solidIcon(getSomeorUndefined(item.icon));
    const sublabel = getSomeorUndefined(item.sublabel);
    const words = useFormatters();
    const face = getSomeorUndefined(item.face);
    const fill = getSomeorUndefined(item.fill);
    const fillPct = fill !== undefined && Number.isFinite(fill.value) && Number.isFinite(fill.max) && fill.max > 0
        ? Math.min(100, Math.max(0, (fill.value / fill.max) * 100))
        : 0;

    return (
        <Box
            {...attrs}
            css={styles.card}
            data-filtered={item.filtered ? "" : undefined}
            data-status={st !== undefined ? "" : undefined}
            style={statusVars(st)}
        >
            {icon !== undefined && (
                <Box css={styles.cardIcon}><FontAwesomeIcon icon={icon} /></Box>
            )}
            <Box css={styles.cardBody}>
                <Box css={styles.cardHead}>
                    <Box css={styles.cardId}>
                        <Box as="span" css={styles.cardName} title={item.title} data-deck-card-title="">{item.title}</Box>
                        {sublabel !== undefined && <Box as="span" css={styles.cardSub} title={sublabel} data-deck-card-sublabel="">{sublabel}</Box>}
                    </Box>
                    {st !== undefined && <StatusTag st={st} styles={styles} />}
                </Box>
                {item.metrics.length > 0 && (
                    <Box css={styles.metricsRow}>
                        {item.metrics.map((m, i) => {
                            const raw = getSomeorUndefined(m.value);
                            return (
                                <Box key={i} css={styles.metricCell}>
                                    <Box as="span" css={styles.metricK}>{m.label}</Box>
                                    <Box as="span" css={styles.metricV}
                                        data-warn={m.warn ? "" : undefined}
                                        data-muted={raw === undefined ? "" : undefined}>
                                        {scalarText(raw, m.format, m.text, words)}
                                    </Box>
                                </Box>
                            );
                        })}
                    </Box>
                )}
                {item.facts.map((fact, i) => {
                    const v = fact.value;
                    if (v.type === "meter") {
                        const pct = Number.isFinite(v.value.value) && Number.isFinite(v.value.max) && v.value.max > 0
                            ? Math.min(100, Math.max(0, (v.value.value / v.value.max) * 100))
                            : 0;
                        const text = getSomeorUndefined(v.value.text);
                        return (
                            <Box key={i} css={libStyles.meter}>
                                <Box css={libStyles.meterTrack}><Box css={libStyles.meterFill} style={{ width: `${pct}%` }} /></Box>
                                {text !== undefined && <Box as="span" css={libStyles.meterText}>{text}</Box>}
                            </Box>
                        );
                    }
                    if (v.type === "chips") {
                        return (
                            <Box key={i} css={libStyles.chips}>
                                {v.value.map((chipText, j) => <Box key={j} as="span" css={libStyles.chip}>{chipText}</Box>)}
                            </Box>
                        );
                    }
                    return <Box key={i} as="span" css={libStyles.dimText}>{v.value}</Box>;
                })}
                {face !== undefined && (
                    <Box css={styles.face}>
                        <EastChakraComponent value={face} storageKey={`${storageKey}.face.${item.key}`} />
                    </Box>
                )}
                {fill !== undefined && (
                    <Box css={styles.fillRow}>
                        <Box css={styles.fillTrack}><Box css={styles.fillBar} style={{ width: `${fillPct}%` }} /></Box>
                        <Box as="span" css={styles.fillPct}>
                            {getSomeorUndefined(fill.text)
                                ?? (getSomeorUndefined(fill.format) !== undefined
                                    ? tickFormatter(getSomeorUndefined(fill.format), "linear", words.locale)(fill.value)
                                    : words.percent(fillPct / 100))}
                        </Box>
                    </Box>
                )}
            </Box>
        </Box>
    );
}

/**
 * One group of a deck's cards.
 *
 * @property key - What its fold is kept by; `""` draws its cards under no head: a deck not grouped
 * @property label - What its head says
 * @property status - A key of the registry its head takes a swatch, its words and a hint from — a deck grouped by its status; none unless given
 * @property summary - What its head says at its end; its status's hint unless given
 * @property items - Its cards, in order
 */
export interface DeckCardsGroup {
    /** What its fold is kept by; `""` draws its cards under no head. */
    readonly key: string;
    /** What its head says. */
    readonly label: string;
    /** A key of the registry its head takes a swatch, its words and a hint from; none unless given. */
    readonly status?: string | undefined;
    /** What its head says at its end; its status's hint unless given. */
    readonly summary?: string | undefined;
    /** Its cards, in order. */
    readonly items: readonly DeckItemValue[];
}

/** Props of {@link DeckCards}. */
export interface DeckCardsProps {
    /** The groups, in order. */
    readonly groups: readonly DeckCardsGroup[];
    /** The status registry a card's status key, and a group's, resolve against. */
    readonly statuses: DeckStatusesValue;
    /** A wrapping grid of cards, or full-width rows. */
    readonly layout: "grid" | "list";
    /** The grid's card floor, as a CSS length: `minmax(min(floor, 100%), 1fr)`. */
    readonly minCardWidth: string;
    /** Whether its body scrolls inside its host — a host of a set height. */
    readonly scrollable: boolean;
    /** The keys of the groups folded shut. */
    readonly collapsed: readonly string[];
    /** Told a group's head pressed, by its key. */
    readonly onToggle: (key: string) => void;
    /** What each card's own element takes from its host. */
    readonly cardAttrs: (item: DeckItemValue) => DeckCardAttrs;
    /** Where a custom face keeps its state. */
    readonly storageKey: string;
}

/**
 * A deck's cards, by group: a head a group — its fold's chevron, a status's
 * swatch, its words, its count and its summary, the whole row the button that
 * folds it — over its cards as a wrapping grid, one column on a phone, or a
 * list; a group of key `""` draws its cards under no head. In a body that
 * scrolls inside its host where `scrollable` says so.
 *
 * @param props - The groups, the registry, the layout, the card floor, whether it scrolls, the folds and the cards' attributes
 * @returns The deck's body
 */
export function DeckCards({ groups, statuses, layout, minCardWidth, scrollable, collapsed, onToggle, cardAttrs, storageKey }: DeckCardsProps) {
    const styles = useSlotStyles("deck");
    const libStyles = useSlotStyles("library");
    const words = useFormatters();
    return (
        <Box css={styles.body} data-scrollable={scrollable ? "" : undefined} data-deck-cards="">
            {groups.map(group => {
                const folded = group.key !== "" && collapsed.includes(group.key);
                // A group head picks up the registry's swatch and hint where it is a status's.
                const groupSt = resolveStatus(statuses, group.status);
                const summary = group.summary ?? groupSt?.hint;
                return (
                    <Box key={group.key || "∅"} css={styles.group} data-deck-group={group.key}>
                        {group.key !== "" && (
                            <chakra.button
                                type="button"
                                css={styles.groupHead}
                                aria-expanded={!folded}
                                onClick={() => onToggle(group.key)}
                            >
                                <Box as="span" css={styles.groupChevron}>
                                    <FontAwesomeIcon icon={folded ? faChevronRight : faChevronDown} />
                                </Box>
                                {groupSt !== undefined && (
                                    <Box as="span" css={styles.groupSwatch} style={{ background: groupSt.color }} />
                                )}
                                <Box as="span" css={styles.groupLabel}>{groupSt?.label ?? group.label}</Box>
                                <Box as="span" css={styles.groupCount}>{words.number(group.items.length)}</Box>
                                {summary !== undefined && <Box as="span" css={styles.groupSummary}>{summary}</Box>}
                            </chakra.button>
                        )}
                        {!folded && (
                            <Box
                                css={layout === "list" ? styles.list : styles.grid}
                                style={layout === "grid" ? { gridTemplateColumns: `repeat(auto-fill, minmax(min(${minCardWidth}, 100%), 1fr))` } : undefined}
                            >
                                {group.items.map(item => (
                                    <DeckCard
                                        key={item.key}
                                        item={item}
                                        st={resolveStatus(statuses, getSomeorUndefined(item.status))}
                                        styles={styles}
                                        libStyles={libStyles}
                                        attrs={cardAttrs(item)}
                                        storageKey={storageKey}
                                    />
                                ))}
                            </Box>
                        )}
                    </Box>
                );
            })}
        </Box>
    );
}
