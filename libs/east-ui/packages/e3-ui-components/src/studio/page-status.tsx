/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where an entry of the pages record stands, for an author — Live, Live ·
 * edited, Draft, or a template — in the words and the mark the builder's
 * toolbar says it in: what the builder, the frame a page library shows a page
 * in, and its cards each say (east-workspace#1893).
 *
 * @packageDocumentation
 */

import { Box, HStack as ChakraHStack, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import type { ValueTypeOf } from "@elaraai/east";
import type { StudioEntryType } from "@elaraai/e3-ui/internal";
import type { ToolbarItem } from "@elaraai/east-ui-components";
import type { StudioMessages } from "./messages.js";
import type { StudioEast } from "./studio-east.js";

/** One entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;

/** Where an entry stands: its word, the tone of its mark, and whether the mark is a ring. */
export interface PageStanding {
    /** Its word: `Live`, `Live · edited`, `Draft`, `Template`. */
    readonly label: string;
    /** Its mark's tone. */
    readonly tone: "success" | "warning" | "neutral";
    /** Whether its mark is a ring, with no fill: never published. */
    readonly ring: boolean;
}

/**
 * Where an entry stands: a template; a page never published, a draft; a
 * published page whose draft is its live layout, live; one drafted since,
 * live and edited.
 *
 * @param entry - The entry
 * @param east - The Studio's compiled East
 * @param sourceNames - Each listed source's name, by its key
 * @param componentNames - Each listed component's name, by its key
 * @param m - The words
 * @returns Its word and its mark
 */
export function pageStanding(entry: Entry, east: StudioEast, sourceNames: Map<string, string>, componentNames: Map<string, string>, m: StudioMessages): PageStanding {
    if (entry.kind.type === "template") return { label: m.statusTemplate(), tone: "neutral", ring: false };
    if (entry.live.type === "none") return { label: m.statusDraft(), tone: "neutral", ring: true };
    return east.changes(entry.live.value.page, entry.draft, sourceNames, componentNames).length === 0
        ? { label: m.statusLive(), tone: "success", ring: false }
        : { label: m.statusLiveEdited(), tone: "warning", ring: false };
}

/** An entry's standing, drawn: its mark and its word, the shared `status` recipe's. */
function PageStatus({ standing }: { standing: PageStanding }) {
    const styles = useSlotRecipe({ key: "status" })({ status: standing.tone, size: "md", ring: standing.ring }) as Record<string, SystemStyleObject>;
    return (
        <ChakraHStack css={styles.root} data-studio-status={standing.tone}>
            <Box as="span" css={styles.indicator} />
            <Box css={styles.label}>{standing.label}</Box>
        </ChakraHStack>
    );
}

/**
 * An entry's standing as an item of a toolbar's start: its mark and its word,
 * which a row short of room lets go.
 *
 * @param standing - Where the entry stands
 * @param rank - Its fold step's rank
 * @returns The item
 */
export function pageStatusItem(standing: PageStanding, rank: number): ToolbarItem {
    return { key: "status", side: "start", version: standing.label, rank, forms: [<PageStatus standing={standing} />, null] };
}
