/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The foot under a list in a builder's pane: what the list leaves out and how
 * to bring it back — `2 hidden by filter · SHOW ALL` — and any note or action
 * of its host's beside it, on one line under the list's rule. One part, the
 * `paneFoot` recipe's, for a Library's foot, a paged palette's, the
 * Schematic's Index's notes and the Record's Columns pane's
 * (east-workspace#1844, A6-9): each host words it, and none keeps a copy of its
 * look.
 *
 * @packageDocumentation
 */

import { type ReactNode } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { useSlotStyles } from "../../theme/slot-styles.js";

/** The data attributes a host marks a part of the foot with — what its tests and its own recipe find it by. */
export type PaneFootAttributes = { readonly [name: `data-${string}`]: string | undefined };

/**
 * The foot's band: its children on one line, under the list's rule.
 *
 * @param props - What it holds — a note, what a list hides, a host's action at its end — and a host's data attributes
 * @returns The band
 */
export function PaneFoot({ children, ...attributes }: { readonly children: ReactNode } & PaneFootAttributes) {
    const styles = useSlotStyles("paneFoot");
    return <Box css={styles.root} data-pane-foot="" {...attributes}>{children}</Box>;
}

/**
 * A note in the foot, in the mono meta voice: what the list cannot hold, in its host's words.
 *
 * @param props - Its words, and a host's data attributes
 * @returns The note
 */
export function PaneFootNote({ children, ...attributes }: { readonly children: ReactNode } & PaneFootAttributes) {
    const styles = useSlotStyles("paneFoot");
    return <Box as="span" css={styles.note} {...attributes}>{children}</Box>;
}

/** Props of {@link PaneFootHidden}. */
export interface PaneFootHiddenProps {
    /** What the list hides, in its host's words: `2 hidden by filter`. */
    readonly note: string;
    /** The action's words: `Show all`. */
    readonly action: string;
    /** Brings back everything the list hides, in one step. */
    readonly onAction: () => void;
    /** The action's tooltip, where its words alone do not say what it brings back: `Show all columns`. */
    readonly title?: string | undefined;
}

/**
 * What a list hides and how to bring it back, as one note — `2 hidden by
 * filter · SHOW ALL` — its action a button in the note's line.
 *
 * @param props - What it hides, the action's words, what it does and its tooltip
 * @returns The note
 */
export function PaneFootHidden({ note, action, onAction, title }: PaneFootHiddenProps) {
    const styles = useSlotStyles("paneFoot");
    return (
        <PaneFootNote>
            {note} ·{" "}
            <chakra.button type="button" css={styles.action} onClick={onAction} {...(title !== undefined ? { title } : {})}>{action}</chakra.button>
        </PaneFootNote>
    );
}
