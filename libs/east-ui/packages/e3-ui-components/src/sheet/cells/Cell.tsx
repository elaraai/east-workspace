/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One read-only cell by kind (B§11): text · mono (date, stamped) · num + unit
 * (quantity, integer) · enum dot + word · a set's members on one line, `+n`
 * for those past its room (`ChipLine`, east-workspace#1741) — or, in Details,
 * every member on as many lines as they take (`wrap`) · the split link
 * cell (`LinkCell`) · a custom kind's `print`. A date read at a level (#844) prints `dd/mm/yy`
 * (and its time at the time level) with the resolution as a tag — unless its
 * column declares a `format`, which it prints alone, as the author's pattern
 * says its precision (`HH:mm` is `11:55`); once its
 * actual is known it prints when the work happened instead, the tag saying
 * how that stands against the wanted date. A ghost (a pending fill, P4) draws in
 * `fg.subtle` over the brand hatch; the next Tab target carries the dotted
 * underline.
 */

import { memo } from "react";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import { useSheetWords } from "../words.js";
import { EMPTY_LINK, cellIsBlank, cellText, memberIsDashed, memberLabel, type SheetColumnMeta } from "../model.js";
import { ChipLine } from "./ChipLine.js";
import { LinkCell } from "./LinkCell.js";
import { CalculatedCell } from "./CalculatedCell.js";
import { actualAgainst, formatWhen, type WhenLevel } from "../parse/date.js";
import type { LinkVocabulary } from "../link/grammar.js";
import type { LinkHalves } from "../link/sides.js";
import { NO_FLAGS, type LinkFlags } from "../link/checks.js";
import type { SheetCellValue, SheetRegisterMemberValue } from "../values.js";

type Styles = Record<string, Record<string, unknown>>;

/** What a link cell needs beyond its value. */
export interface LinkCellContext {
    halves: LinkHalves;
    vocab: LinkVocabulary | undefined;
    flags: LinkFlags;
    /** The row's driver member's name — `undefined` when it names none. */
    driverName: string | undefined;
}

export interface SheetCellContentProps {
    styles: Styles;
    meta: SheetColumnMeta;
    cell: SheetCellValue | undefined;
    /** Whether the row is blank — a stamped / enum column prints `—` only on a non-blank row. */
    rowBlank: boolean;
    /** The unit for a quantity cell (from the driver). */
    unit: string | undefined;
    /** The register member the cell names (an enum's, a reference's, a lookup's): its label is what the cell shows, an enum's tone its dot. */
    member: SheetRegisterMemberValue | undefined;
    /** A pending fill — drawn as a ghost when the cell is blank (P4). */
    ghost: SheetCellValue | undefined;
    /** The link cell's halves, vocabulary and flags. */
    link: LinkCellContext | undefined;
    /** A date cell's level for its row, and the actual instant once the work has happened (#844). */
    when?: { level: WhenLevel; actual?: Date | undefined } | undefined;
    /** A run of the optimiser changed the cell (#1409, R25): its value carries `data-op-value`, and fades in as the cell lands. */
    marked?: boolean | undefined;
    /** A set's or a link's members on as many lines as they take, none folded into `+n`: Details', where the grid's cell keeps one line. */
    wrap?: boolean | undefined;
    /** Whether a calculated cell is currently editable (shows the calculator edit cue). */
    editable?: boolean | undefined;
}

/** Renders a cell's content. */
export const SheetCellContent = memo(function SheetCellContent({ styles, meta, cell, rowBlank, unit, member, ghost, link, when, marked, wrap, editable }: SheetCellContentProps) {
    const classOf = useSlotClass();
    // Numbers in the viewer's language — the one its edit box reads back (#852) — and the sheet's words (#861).
    const words = useSheetWords();
    const mark = marked === true ? "" : undefined;
    const blank = cellIsBlank(cell);
    const shown = blank && ghost !== undefined ? ghost : cell;
    const isGhost = blank && ghost !== undefined;
    // A cell naming a register member shows the member's label; its key is what it holds, copies and pastes.
    const named = !isGhost && member !== undefined && member.label !== "" && shown?.type === "String" && member.key === shown.value ? member.label : undefined;
    if (shown?.type === "Invalid") return <span className={classOf(styles.cellText)} data-op-value={mark} data-slot="cellText">{shown.value}</span>;
    switch (meta.kind) {
        case "date":
        case "stamped": {
            // Once the work has happened the cell prints when, to the minute; the tag says how that stands against the wanted date.
            if (meta.kind === "date" && when?.actual !== undefined && !isGhost) {
                const a = formatWhen(when.actual, "time", words);
                const vs = shown?.type === "DateTime" ? actualAgainst(shown.value, when.level, when.actual, words)
                    : { tag: words.m.actualTag({ tone: "on", n: 0, count: words.number(0), unit: "d" }), tone: "on" as const };
                return (
                    <>
                        <span className={classOf(styles.cellMono)} data-op-value={mark} data-mono="" data-actual="">{a.text}</span>
                        <span className={classOf(styles.cellRes)} data-op-value={mark} data-slot="whenRes" data-actual={vs.tone}>{vs.tag}</span>
                    </>
                );
            }
            if (cellIsBlank(shown)) {
                return meta.kind === "stamped" && !rowBlank ? <span className={classOf(styles.cellGhost)} data-op-value={mark}>—</span> : null;
            }
            // At a level the date prints `dd/mm/yy` (its time at the time level) and the resolution as a tag at the cell's right edge.
            if (meta.kind === "date" && when !== undefined && shown?.type === "DateTime" && meta.dateFormat === undefined) {
                const w = formatWhen(shown.value, when.level, words);
                return (
                    <>
                        <span className={classOf(isGhost ? styles.cellGhost : styles.cellMono)} data-op-value={mark} data-mono="" data-level={when.level}>{w.text}</span>
                        <span className={classOf(styles.cellRes)} data-op-value={mark} data-slot="whenRes" data-level={when.level}>{w.suffix}</span>
                    </>
                );
            }
            return <span className={classOf(isGhost ? styles.cellGhost : styles.cellMono)} data-op-value={mark} data-mono="">{cellText(shown, meta, words)}</span>;
        }
        case "quantity":
        case "integer": {
            if (cellIsBlank(shown)) return null;
            return (
                <>
                    <span className={classOf(isGhost ? styles.cellGhost : styles.cellNum)} data-op-value={mark} data-num="">{cellText(shown, meta, words)}</span>
                    {unit !== undefined && <span className={classOf(styles.cellUnit)} data-op-value={mark}>{unit}</span>}
                </>
            );
        }
        case "enum": {
            if (cellIsBlank(shown)) return rowBlank ? null : <span className={classOf(styles.cellGhost)} data-op-value={mark}>—</span>;
            const tone = member !== undefined ? getSomeorUndefined(member.tone)?.type : undefined;
            if (isGhost) return <span className={classOf(styles.cellGhost)} data-op-value={mark}>{cellText(shown, meta, words)}</span>;
            return (
                <>
                    <span className={classOf(styles.cellDot)} data-op-value={mark} data-tone={tone} />
                    <span className={classOf(styles.cellWord)} data-op-value={mark}>{named ?? cellText(shown, meta, words)}</span>
                </>
            );
        }
        case "set": {
            if (shown === undefined || shown.type !== "Link") {
                if (shown !== undefined && !cellIsBlank(shown)) return <span className={classOf(styles.cellText)} data-op-value={mark}>{cellText(shown, meta, words)}</span>;
                return null;
            }
            const chipClass = classOf(styles.chip);
            const chipDashedClass = classOf(styles.chipDashed);
            const chipTextClass = classOf(styles.chipText);
            const chips = shown.value.to.map((m) => {
                const label = memberLabel(m);
                return {
                    key: label,
                    words: label,
                    node: (
                        <span className={memberIsDashed(m) || isGhost ? chipDashedClass : chipClass} data-slot="chip" data-member={m.type}>
                            <span className={chipTextClass} data-slot="chipText">{label}</span>
                        </span>
                    ),
                };
            });
            return (
                <div className={classOf(styles.half)} data-op-value={mark} data-half="to">
                    <ChipLine styles={styles} chips={chips} wrap={wrap} />
                </div>
            );
        }
        case "link": {
            // The two halves are always drawn once the row has content, so an
            // empty cell still says what it wants; blank rows stay blank.
            if (shown !== undefined && shown.type !== "Link" && !cellIsBlank(shown)) {
                return <span className={classOf(styles.cellText)} data-op-value={mark}>{cellText(shown, meta, words)}</span>;
            }
            if (rowBlank || link === undefined) return null;
            const value = shown !== undefined && shown.type === "Link" ? shown.value : EMPTY_LINK;
            return (
                <LinkCell
                    styles={styles}
                    link={value}
                    halves={link.halves}
                    vocab={link.vocab}
                    flags={isGhost ? NO_FLAGS : link.flags}
                    ghost={isGhost}
                    driverName={link.driverName}
                    wrap={wrap}
                />
            );
        }
        case "calculated": {
            return (
                <CalculatedCell
                    styles={styles}
                    meta={meta}
                    cell={shown}
                    rowBlank={rowBlank}
                    editable={editable === true && !isGhost}
                    unit={unit}
                    marked={marked}
                />
            );
        }
        default: {
            if (cellIsBlank(shown)) return null;
            return <span className={classOf(isGhost ? styles.cellGhost : styles.cellText)} data-op-value={mark}>{named ?? cellText(shown, meta, words)}</span>;
        }
    }
});
