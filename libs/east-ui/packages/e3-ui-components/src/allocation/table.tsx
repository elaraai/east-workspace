/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a panel's table (`panel-table.tsx`) draws its cells with (`Allocation
 * Spec.md` §8, A45, A48): the dashed placeholder of a cell with nothing in it,
 * what it says during a drag or a pick, a Chooser in the shared anchored
 * popover, and the placeholder row of a day not read — which, of a day whose
 * read failed, says so once, in the first of those rows in view, with Retry
 * (#1398, CL2, CL11). Every size is the `allocationBuilder` recipe's.
 *
 * @packageDocumentation
 */

import { type ReactElement } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faChevronUp, faInbox, faLinkSlash, faXmark } from "@fortawesome/free-solid-svg-icons";
import { SliceEditPopover } from "@elaraai/east-ui-components";
import { Chooser, LoadingFailedLine, PlaceholderShape, useRowsTop, type ChooserSection, type PlaceholderKind } from "@elaraai/east-ui-components/internal";
import type { PeriodRead } from "../shared/loading.js";
import { type TableBand } from "./table-rows.js";
import { a, lower, one, useNouns } from "./nouns.js";
import type { AllocationStyles } from "./model.js";

/** What a placeholder row draws in each of the Table's columns, in their order (#1398): Time, Lane, Request, Quantity, the app's, Resource, Load, Status. */
function unreadColumns(shown: number): PlaceholderKind[] {
    return ["date", "label", "chip", "number", ...Array.from({ length: shown }, (): PlaceholderKind => "text"), "chip", "aggregate", "enum"];
}

/**
 * The line a failed day says so in (#1398, CL11): the first placeholder row at or below the row at the top of the view,
 * else the last one above it.
 *
 * @param lines - The Table's lines
 * @param top - The line at the top of the view; `undefined` before the lines are placed
 * @returns The line's index; `undefined` with no placeholder row
 */
export function firstUnreadInView(lines: readonly { readonly kind: string }[], top: number | undefined): number | undefined {
    const from = Math.max(0, top ?? 0);
    for (let i = from; i < lines.length; i++) if (lines[i]!.kind === "unread") return i;
    for (let i = Math.min(from, lines.length) - 1; i >= 0; i--) if (lines[i]!.kind === "unread") return i;
    return undefined;
}

/**
 * A band's placeholder row of a day not read, or whose read failed (#1398, CL2, CL11): a placeholder in each column — or,
 * the first of them in view of a failed day, the failure said across the row. It reads which line is at the top of the
 * view itself, drawn again only as it becomes or stops being the one that says it (CL9). A table with other columns than the
 * Table's says what each holds (`kinds`: a panel's, `panel-table.tsx`).
 */
export function UnreadRow({ styles, band, index, lines, read, shown, kinds = unreadColumns(shown) }: {
    styles: AllocationStyles; band: Pick<TableBand, "key">; index: number; lines: readonly { readonly kind: string }[]; read: PeriodRead; shown: number;
    kinds?: readonly PlaceholderKind[] | undefined;
}) {
    const says = useRowsTop(top => read.state === "failed" && index === firstUnreadInView(lines, top));
    const failure = says && read.state === "failed" ? read : undefined;
    return <Box css={styles.tableRow} data-allocation-unread-row={band.key} data-columns={shown === 0 ? "none" : undefined}
        aria-hidden={failure === undefined ? true : undefined}>
        {failure !== undefined
            ? <Box css={styles.tableReadLine} data-allocation-read-line="failed"><LoadingFailedLine message={failure.message} retry={{ onRetry: failure.retry }} /></Box>
            : kinds.map((kind, i) => <Box key={i} as="span" css={styles.tableUnreadCell} data-align={kind === "number" ? "end" : undefined}>
                {read.state === "pending" && <PlaceholderShape kind={kind} index={index + i} />}
            </Box>)}
    </Box>;
}

/**
 * What an empty cell says during a drag or a pick (A45): it takes the drop
 * (`fits`, its words under the pointer), it refuses it (`doesn't fit`, the
 * reason as its tooltip and, under the pointer, the reason itself), or — a
 * pick — a click books it there.
 */
export interface Say { state: "fits" | "refused" | "pick"; drop: string; reason: string | undefined; pick: string | undefined }

/** A chip's row: what a drag of a locked booking's is refused at. */
export const rowOf = (chip: Element): Element | null => chip.closest("[data-allocation-row]");

/** A verdict as a cell says it; nothing while the fit's answer is on its way, or where nothing drops. */
export function sayOf(verdict: { allowed: boolean; pending: boolean; caption: string; reason?: string | undefined }, drop: string, pick: string | undefined): Say | undefined {
    if (verdict.pending || (!verdict.allowed && verdict.caption === "")) return undefined;
    if (!verdict.allowed) return { state: "refused", drop, reason: verdict.reason ?? verdict.caption, pick: undefined };
    return pick === undefined ? { state: "fits", drop, reason: undefined, pick: undefined } : { state: "pick", drop, reason: undefined, pick };
}

/**
 * A dashed placeholder (A45): `no request` (`no request · reserved`) or `no
 * resource`, in the board's nouns; editable, it is its cell's Chooser's
 * button, the chevron at its end. During a drag it says what a drop does. A
 * panel's table (`panel-table.tsx`) gives its own words, at rest and as its title.
 */
export function Placeholder({ styles, side, reserved, open, button, say, onBook, source, words, ...trigger }: {
    styles: AllocationStyles; side: "request" | "resource"; reserved: boolean; open: boolean; button: boolean;
    /** What it says at rest, and its title, in place of its own. */
    words?: { readonly idle: string; readonly choose: string } | undefined;
    /** What it says during a drag or a pick (A45). */
    say?: Say | undefined;
    /** With a request picked, its click books it here (A11). */
    onBook?: (() => void) | undefined;
    /** The source a loaded reservation came from, at its end (east-workspace#2079). */
    source?: ReactElement | undefined;
}) {
    const nouns = useNouns();
    const idle = words?.idle ?? (side === "request" ? `no ${one(nouns.request)}${reserved ? ` · ${lower(nouns.reserved)}` : ""}` : `no ${one(nouns.resource)}`);
    const choose = words?.choose ?? (side === "request" ? `Choose ${a(nouns.request)}, or drag one here from ${nouns.request.other}` : `Choose ${a(nouns.resource)}, or drag one here from ${nouns.resource.other}`);
    // Refused, its reason is its tooltip (A45).
    const title = say?.state === "refused" && say.reason !== undefined ? say.reason : say?.state === "pick" && say.pick !== undefined ? say.pick : choose;
    const inside = <>
        <Box as="span" css={styles.tableChipIcon} data-icon-role="idle"><FontAwesomeIcon icon={side === "request" ? faInbox : faLinkSlash} /></Box>
        <Box as="span" css={styles.tableChipIcon} data-icon-role="refused"><FontAwesomeIcon icon={faXmark} /></Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="idle">{idle}</Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="drop">{say?.drop ?? "drop to move here"}</Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="refused">doesn’t fit</Box>
        {say?.reason !== undefined && <Box as="span" css={styles.tablePlaceholderText} data-say="reason">{say.reason}</Box>}
        {say?.pick !== undefined && <Box as="span" css={styles.tablePlaceholderText} data-say="pick">{say.pick}</Box>}
        {button && onBook === undefined && <Box as="span" css={styles.tableChipIcon} data-icon-role="chevron"><FontAwesomeIcon icon={open ? faChevronUp : faChevronDown} /></Box>}
        {source}
    </>;
    if (onBook !== undefined) {
        return <chakra.button type="button" css={styles.tablePlaceholder} data-allocation-placeholder={side} data-verdict={say?.state} title={title} aria-label={title}
            onClick={event => { event.stopPropagation(); onBook(); }}>{inside}</chakra.button>;
    }
    return button
        ? <chakra.button type="button" {...trigger} css={styles.tablePlaceholder} data-allocation-placeholder={side} data-verdict={say?.state} data-open={open ? "" : undefined} title={title} aria-label={title} aria-haspopup="listbox">{inside}</chakra.button>
        : <Box css={styles.tablePlaceholder} data-allocation-placeholder={side} data-verdict={say?.state} title={title}>{inside}</Box>;
}

/**
 * A Chooser in the shared anchored popover (A48): its trigger, the sections
 * its question was answered with, and what a choice does; its search takes the
 * focus as it opens.
 *
 * @param args - Its identity (`data-allocation-choices`), its label, its trigger, whether it is open, its sections, its search's words and what a choice does
 * @returns The popover
 */
export function ChooserPopover({ id, label, trigger, open, onOpenChange, sections, placeholder, onChoose }: {
    id: string; label: string; trigger: ReactElement; open: boolean; onOpenChange: (open: boolean) => void;
    sections: ChooserSection[]; placeholder: string; onChoose: (key: string) => void;
}) {
    return <SliceEditPopover trigger={trigger} open={open} onOpenChange={onOpenChange} flush label={label}
        initialFocusEl={() => document.querySelector<HTMLElement>(`[data-allocation-choices="${id}"] input`)}>
        <Box data-allocation-choices={id}>
            {open && <Chooser sections={sections} placeholder={placeholder} onChoose={onChoose} />}
        </Box>
    </SliceEditPopover>;
}
