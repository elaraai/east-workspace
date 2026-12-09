/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Sheet's Library in a phone's view (`Mobile Sheet Spec.md` SH11, R7): no
 * drag there, so each tab says what a tap does and lists a 44px row a card. A
 * tap on an author's card sets it on the selected row or band, as its drop
 * does, its row marked `current` while the target holds it; a tap on a template
 * adds it below the selected row, as its ⏎ does. A tap on a column closes the
 * view and pages the window to it, its eye still hiding it. A group of columns
 * — the Record's Columns pane's (east-workspace#1844, A6-15) — heads its own on
 * a row of its own, its count after its label and its eye showing or hiding
 * them all; no tap goes to a group. Where its host says so the eyes are
 * switches (`switches`), named alike whatever their state, which `aria-checked`
 * says — a group's a checkbox, which says `mixed` too — and otherwise buttons
 * named by what a press does, the Sheet's. A tab with nothing to list,
 * whatever its filters, keeps the Library's own empty state.
 *
 * @packageDocumentation
 */

import { useContext, type ReactNode } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight, faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";
import { FrameDrawer, FramePane, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { getSomeorUndefined, type LibraryItemValue } from "@elaraai/east-ui-components";
import { useSheetPhoneLibrary } from "../index.js";
import { useSheetWords } from "../words.js";

/** Props of {@link PhoneCards}. */
export interface PhoneCardsProps {
    /** The tab's library: what its cards drop from. */
    library: string;
    /** What the hint says: a tap sets an author's card, or adds a template. */
    verb: "set" | "add";
    /** Its cards, as the Library lists them. */
    items: readonly LibraryItemValue[];
    /** The Library, drawn on a wider frame and for an empty tab. */
    children: ReactNode;
}

/** An author's tab's or the templates' cards in a phone's view — see the module docs. */
export function PhoneCards({ library, verb, items, children }: PhoneCardsProps) {
    const { m } = useSheetWords();
    const phone = useContext(FrameDrawer);
    const styles = useSlotStyles("sheet");
    const cards = useSheetPhoneLibrary();
    if (!phone || items.length === 0) return <>{children}</>;
    const target = cards.targetOf(library);
    return (
        <Box css={styles.phoneList} data-sheet-phone-list="">
            <Box css={styles.phoneHint} data-sheet-phone-hint="">{verb === "set" ? m.libraryPhoneSet({ target }) : m.libraryPhoneAdd({ target })}</Box>
            {items.map((item) => {
                const meta = getSomeorUndefined(item.sublabel);
                return (
                    <Box key={item.key} css={styles.phoneRow} data-sheet-phone-row={item.key}>
                        <chakra.button type="button" css={styles.phoneRowMain} aria-disabled={target === undefined ? true : undefined}
                            onClick={() => { if (target !== undefined) cards.tap(library, item.key); }}>
                            <Box as="span" css={styles.phoneRowLabel}>{item.label}</Box>
                            {cards.holds(library, item.key) && <Box as="span" css={styles.phoneRowMark} data-sheet-phone-current="">{m.libraryPhoneCurrent()}</Box>}
                            {meta !== undefined && <Box as="span" css={styles.phoneRowMeta}>{meta}</Box>}
                        </chakra.button>
                    </Box>
                );
            })}
        </Box>
    );
}

/** A column of the phone's Columns tab. */
export interface PhoneColumn {
    readonly role: "column";
    key: string;
    header: string;
    /** Its kind, in words. */
    kind: string;
    /** The viewer hides it. */
    hidden: boolean;
    /** What its eye says. */
    eye: string;
    /** Its eye stays where it is: the last column shown, or one its host never hides. */
    stays: boolean;
}

/** A group of columns heading its own in the phone's Columns tab: its eye shows or hides them all. */
export interface PhoneColumnGroup {
    readonly role: "group";
    /** Its id among the groups. */
    id: string;
    label: string;
    /** Its count, in words: `2 of 4`. */
    count: string;
    /** Whether it shows every column it holds, none, or some. */
    eye: "on" | "off" | "mixed";
    /** What its eye says, whatever its state. */
    name: string;
    /** Its eye stays where it is: a press would hide every column shown. */
    stays: boolean;
}

/** A row of the phone's Columns tab: a column, or a group of columns heading its own. */
export type PhoneColumnRow = PhoneColumn | PhoneColumnGroup;

/** Props of {@link PhoneColumns}. */
export interface PhoneColumnsProps {
    /** The declared columns, in their order, each group of them before its own. */
    columns: readonly PhoneColumnRow[];
    /** The column the sheet pins on a phone, by its key. */
    pin: string | undefined;
    /** Hides a column, or shows it again. */
    onToggle: (key: string) => void;
    /** Shows a group's columns, or hides them, by the group's id. */
    onToggleGroup?: ((id: string) => void) | undefined;
    /** The eyes are switches, each named alike whatever its state, which `aria-checked` says: the Record's (A6-3). */
    switches?: boolean | undefined;
    /** The Library, drawn on a wider frame. */
    children: ReactNode;
}

/** The Columns tab in a phone's view — see the module docs. */
export function PhoneColumns({ columns, pin, onToggle, onToggleGroup, switches, children }: PhoneColumnsProps) {
    const { m } = useSheetWords();
    const phone = useContext(FrameDrawer);
    const styles = useSlotStyles("sheet");
    const { goToColumn } = useSheetPhoneLibrary();
    // The view the list is drawn in, closed by the frame as its collapse closes it.
    const pane = useContext(FramePane);
    if (!phone) return <>{children}</>;
    const pinned = columns.find((row): row is PhoneColumn => row.role === "column" && row.key === pin)?.header;
    const go = (col: PhoneColumn) => {
        pane?.close();
        if (col.key === pin) return;
        // A column it hides comes back first, and is gone to once the grid has drawn it.
        if (col.hidden) {
            onToggle(col.key);
            requestAnimationFrame(() => goToColumn(col.key));
        } else goToColumn(col.key);
    };
    return (
        <Box css={styles.phoneList} data-sheet-phone-list="">
            <Box css={styles.phoneHint} data-sheet-phone-hint="">{m.libraryPhoneColumns({ pinned })}</Box>
            {columns.map((row) => (row.role === "group" ? (
                <Box key={`group:${row.id}`} css={styles.phoneRow} data-sheet-phone-group={row.id} data-group="" data-off={row.eye === "off" ? "" : undefined}>
                    <Box css={styles.phoneRowMain}>
                        <Box as="span" css={styles.phoneRowLabel}>{row.label}</Box>
                        <Box as="span" css={styles.phoneRowMeta}>{row.count}</Box>
                    </Box>
                    <chakra.button type="button" css={styles.phoneRowEye} role="checkbox" aria-checked={row.eye === "mixed" ? "mixed" : row.eye === "on"}
                        aria-label={row.name} title={row.name} aria-disabled={row.stays ? true : undefined} data-sheet-phone-eye=""
                        onClick={() => { if (!row.stays) onToggleGroup?.(row.id); }}>
                        <FontAwesomeIcon icon={row.eye === "off" ? faEyeSlash : faEye} aria-hidden />
                    </chakra.button>
                </Box>
            ) : (
                <Box key={`column:${row.key}`} css={styles.phoneRow} data-sheet-phone-row={row.key} data-off={row.hidden ? "" : undefined}>
                    <chakra.button type="button" css={styles.phoneRowMain} aria-label={m.libraryPhoneGo({ header: row.header })} onClick={() => go(row)}>
                        <Box as="span" css={styles.phoneRowLabel}>{row.header}</Box>
                        <Box as="span" css={styles.phoneRowMeta}>{m.libraryPhoneKind({ kind: row.kind, pinned: row.key === pin })}</Box>
                        <FontAwesomeIcon icon={faArrowRight} aria-hidden />
                    </chakra.button>
                    <chakra.button type="button" css={styles.phoneRowEye} aria-label={row.eye} title={row.eye} aria-disabled={row.stays ? true : undefined} data-sheet-phone-eye=""
                        {...(switches === true ? { role: "switch", "aria-checked": !row.hidden } : {})}
                        onClick={() => { if (!row.stays) onToggle(row.key); }}>
                        <FontAwesomeIcon icon={row.hidden ? faEyeSlash : faEye} aria-hidden />
                    </chakra.button>
                </Box>
            )))}
        </Box>
    );
}
