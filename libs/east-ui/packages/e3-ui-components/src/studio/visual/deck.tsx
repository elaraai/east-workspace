/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A deck's tile (#1879): {@link deckModel}'s cards, drawn with east-ui's
 * Deck look — the shared `DeckCards`: a card an item, its title, its caption,
 * its status tag in its colour (pulsing where it pulses), its metrics and its
 * fill bar; grouped under heads that fold, each its count, as a wrapping grid
 * — one column in a narrow tile — or a list; in a body that scrolls inside
 * its placement's height. A group's fold is kept for the viewer under the
 * tile's storage key. Where its visual's click does something a card is a
 * button, which tells the item it stands for, as a list's row does: a click
 * selects, ⌘-click adds, Enter and Space press it, and a selected card is
 * ringed in its status's colour and pressed (`aria-pressed`). Where it holds
 * fewer items than its source has, a line under it says how many of how many.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo } from "react";
import { Box } from "@chakra-ui/react";
import { StringType, equalFor, variant } from "@elaraai/east";
import { usePersistedState } from "@elaraai/east-ui-components";
import { DeckCards, PageFoot, keptRead, useSlotStyles, type DeckCardAttrs, type DeckCardsGroup, type DeckItemValue } from "@elaraai/east-ui-components/internal";
import type { VisualAnswer } from "../../query/visual/ask.js";
import type { ClickedGroup } from "../../query/visual/clicks.js";
import type { VisualAsk } from "../../query/visual/print.js";
import { useQueryWords } from "../../query/words.js";
import { useStudioMessages } from "../messages.js";
import { rowClickProps, useVisualClicks } from "./clicks.js";
import { deckModel, type DeckView } from "./deck-cards.js";
import { VisualMeta } from "./meta.js";
import { ShownNote } from "./notes.js";
import type { VisualSource } from "./values.js";

/** The groups folded shut, as the viewer's browser keeps them. */
const readFolds = keptRead.array(keptRead.string);
const stringEqual = equalFor(StringType);
/** No group folded. */
const NO_FOLDS: string[] = [];
/** A card's floor in the grid: the Deck's own. */
const CARD_FLOOR = "240px";

/** Props of {@link DeckVisual}: the deck, its asks and their answers, its source, and where it keeps its folds. */
export interface DeckVisualProps {
    /** The deck. */
    readonly deck: DeckView;
    /** Its asks, as the printer gave them. */
    readonly asks: readonly VisualAsk[];
    /** Their answers. */
    readonly answers: readonly VisualAnswer[];
    /** Its source, as the surface lists it. */
    readonly source: VisualSource;
    /** Where it keeps its groups' folds. */
    readonly storageKey: string;
}

/**
 * A deck's tile: its cards by group, and what it holds of how many.
 *
 * @param props - The deck, its asks and answers, its source and where it keeps its folds
 * @returns The tile's body; nothing until its program answers
 */
export function DeckVisual({ deck, asks, answers, source, storageKey }: DeckVisualProps) {
    const m = useStudioMessages();
    const words = useQueryWords();
    const styles = useSlotStyles("studioVisual");
    const model = useMemo(() => deckModel(deck, asks, answers, source, words, m), [deck, asks, answers, source, words, m]);
    // A card is a button where its visual's click does something: it tells the item it stands for.
    const clicks = useVisualClicks();
    const clicked = useMemo(() => new Map<string, readonly ClickedGroup[]>((model?.groups ?? []).flatMap((group) => group.cards.map((card) => [card.item.key, card.clicked] as const))), [model]);
    const cardAttrs = useCallback((item: DeckItemValue): DeckCardAttrs => ({ ...rowClickProps(clicks, clicked.get(item.key)), "data-studio-deck-card": item.key }), [clicks, clicked]);
    const groups = useMemo(() => (model?.groups ?? []).map((group): DeckCardsGroup => ({
        key: group.key, label: group.label, status: group.status, items: group.cards.map((card) => card.item),
    })), [model]);
    const { state: folded, setState: setFolded } = usePersistedState<string[]>(`${storageKey}.deck`, NO_FOLDS, readFolds);
    const onToggle = useCallback((key: string) => {
        setFolded((was) => (was.some((held) => stringEqual(held, key)) ? was.filter((held) => !stringEqual(held, key)) : [...was, key]));
    }, [setFolded]);
    if (model === undefined) return null;
    return (
        <Box css={styles.root} data-studio-deck="" data-layout={model.layout}>
            <VisualMeta view={variant("deck", deck)} source={source} shown={model.shown} />
            <DeckCards groups={groups} statuses={model.statuses} layout={model.layout} minCardWidth={CARD_FLOOR} scrollable
                collapsed={folded} onToggle={onToggle} cardAttrs={cardAttrs} storageKey={storageKey} />
            {model.shown !== undefined && <PageFoot><ShownNote shown={model.shown} /></PageFoot>}
        </Box>
    );
}
