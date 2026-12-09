/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The split link cell (B§4.3 — `Sheet Spec.md` §5 row 6): the halves on a
 * `minmax(0,1fr) 16px minmax(0,1fr)` grid inside the cell's padding, the
 * arrow (a minus for an in-place driver) on the first 20 px line, chips
 * mono 10.5 on `bg.muted` with the register's meta only when a half holds a
 * single chip — a counted member prints its kind with the count as the meta,
 * worded in the kind it resolves to (`CNC router · 4 machines`) — dashed chips for text / placeholder / a proposal, the faint
 * FROM / TO labels on an empty live half, a lock tag on a locked one — warn
 * when it holds content — and a flagged member's warn treatment with its
 * message as the title. Each half's chips stand on one line, `+n` for those
 * past its room — its hover naming each as the cell prints it, a counted
 * member with its count (`ChipLine`, east-workspace#1741); Details' halves
 * wrap instead, every member drawn.
 */

import { memo } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRightLong, faMinus } from "@fortawesome/free-solid-svg-icons";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import { memberChipLabel, memberIsDashed, memberLabel } from "../model.js";
import { memberMeta, type LinkVocabulary } from "../link/grammar.js";
import { halfWarns, type LinkHalves } from "../link/sides.js";
import type { LinkFlags } from "../link/checks.js";
import type { SheetLinkValue, SheetMemberValue } from "../values.js";
import { useSheetWords, type SheetWords } from "../words.js";
import { ChipLine } from "./ChipLine.js";

type Styles = Record<string, Record<string, unknown>>;

export interface LinkChipProps {
    styles: Styles;
    member: SheetMemberValue;
    /** The register's line, shown when the half holds a single chip. */
    meta: string;
    /** A proposal or a prediction — dashed. */
    ghost: boolean;
    /** The checks' messages on this member. */
    flags: readonly string[];
    /** A counted member's count, worded (`4 machines`) — drawn as the chip's meta in place of the register's line. */
    count?: string | undefined;
}

/**
 * A counted member's count in the words of the kind it resolves to — the
 * host's kind names (`4 machines`); the bare number when the vocabulary says
 * nothing about it. In the sheet's words (#861).
 *
 * @param member - The member
 * @param vocab - The column's vocabulary
 * @param w - The sheet's words
 * @returns The count's text, or `undefined` for a member that is not counted
 */
export function countText(member: SheetMemberValue, vocab: LinkVocabulary | undefined, w: SheetWords): string | undefined {
    if (member.type !== "counted") return undefined;
    const n = Number(member.value.n);
    const kind = vocab?.byKey.get(member.value.key.toLowerCase())?.kind;
    const noun = kind !== undefined ? vocab?.kinds.find((k) => k.kind === kind)?.resolvesTo : undefined;
    return w.m.countedMembers({ n, count: w.number(n), kind: noun });
}

/** One chip. */
export const LinkChip = memo(function LinkChip({ styles, member, meta, ghost, flags, count }: LinkChipProps) {
    const classOf = useSlotClass();
    const dashed = ghost || memberIsDashed(member);
    const flagged = flags.length > 0;
    return (
        <span
            className={classOf(dashed ? styles.chipDashed : styles.chip)}
            data-slot="chip"
            data-member={member.type}
            data-flag={flagged ? "" : undefined}
            title={flagged ? flags.join(" · ") : undefined}
            style={flagged ? { color: "var(--chakra-colors-status-warn)", background: "var(--chakra-colors-bg-warning-subtle)", borderColor: "var(--chakra-colors-status-warn)" } : undefined}
        >
            <span className={classOf(styles.chipText)} data-slot="chipText">{memberChipLabel(member)}</span>
            {count !== undefined
                ? <span className={classOf(styles.chipMeta)} data-slot="chipCount">{count}</span>
                : meta !== "" && <span className={classOf(styles.chipMeta)}>{meta}</span>}
        </span>
    );
});

export interface LinkHalfProps {
    styles: Styles;
    half: "from" | "to";
    members: readonly SheetMemberValue[];
    state: LinkHalves["from"];
    vocab: LinkVocabulary | undefined;
    flags: readonly (readonly string[])[];
    ghost: boolean;
    /** The driver's name for the lock tag's title — `undefined` when the row names none. */
    driverName: string | undefined;
    /** Its chips on as many lines as they take, none folded: Details'. */
    wrap?: boolean | undefined;
}

/** One half: the lock tag or the hint, then the chips. */
export const LinkHalfView = memo(function LinkHalfView({ styles, half, members, state, vocab, flags, ghost, driverName, wrap }: LinkHalfProps) {
    const classOf = useSlotClass();
    // The half's words (#861).
    const words = useSheetWords();
    const { m } = words;
    const warn = halfWarns(state, members);
    const title = !state.live
        ? m.halfNone({ driver: driverName ?? m.thisRow(), half, lock: state.lock !== "" ? state.lock : undefined })
        : m.halfTitle({ half });
    const chips = members.map((member, i) => {
        const label = memberChipLabel(member);
        const meta = members.length === 1 && vocab !== undefined ? memberMeta(member, vocab, words) : "";
        const count = countText(member, vocab, words);
        return {
            key: `${label}\u0001${meta}\u0001${count ?? ""}`,
            // As the cell prints it — `4 × CNC router`: the chip's own words leave the count to its meta.
            words: memberLabel(member),
            node: <LinkChip styles={styles} member={member} meta={meta} ghost={ghost} flags={flags[i] ?? []} count={count} />,
        };
    });
    return (
        <div className={classOf(styles.half)} data-half={half} data-locked={!state.live ? "" : undefined} title={title}>
            {!state.live && state.lock !== "" && (
                <span className={classOf(warn ? styles.lockWarn : styles.lockTag)} data-slot={warn ? "lockWarn" : "lockTag"}>{state.lock}</span>
            )}
            {state.live && members.length === 0 && <span className={classOf(styles.halfLabel)} data-slot="halfLabel">{m.halfLabel({ half })}</span>}
            {chips.length > 0 && <ChipLine styles={styles} chips={chips} end={half === "from"} wrap={wrap} />}
        </div>
    );
});

export interface LinkCellProps {
    styles: Styles;
    link: SheetLinkValue;
    halves: LinkHalves;
    vocab: LinkVocabulary | undefined;
    flags: LinkFlags;
    /** A proposal — every chip dashed. */
    ghost: boolean;
    /** The row's driver member's name — `undefined` when it names none. */
    driverName: string | undefined;
    /** Each half's chips on as many lines as they take, none folded: Details'. */
    wrap?: boolean | undefined;
}

/** Renders the split cell. */
export const LinkCell = memo(function LinkCell({ styles, link, halves, vocab, flags, ghost, driverName, wrap }: LinkCellProps) {
    const classOf = useSlotClass();
    return (
        <div className={classOf(styles.linkGrid)} data-slot="linkCell" data-sides={halves.sides} data-ghost={ghost ? "" : undefined}>
            <LinkHalfView styles={styles} half="from" members={link.from} state={halves.from} vocab={vocab} flags={flags.from} ghost={ghost} driverName={driverName} wrap={wrap} />
            <span className={classOf(styles.arrow)} aria-hidden="true" data-slot="arrow">
                <FontAwesomeIcon icon={halves.isIn ? faMinus : faArrowRightLong} />
            </span>
            <LinkHalfView styles={styles} half="to" members={link.to} state={halves.to} vocab={vocab} flags={flags.to} ghost={ghost} driverName={driverName} wrap={wrap} />
        </div>
    );
});
