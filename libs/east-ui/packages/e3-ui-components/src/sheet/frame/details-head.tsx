/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The parts of one place's Details every host draws alike — the Sheet's (SB47, SB49) and the Record's (IN2, IN3): its
 * head and its issues. The head names the place (the designer's Details steps card, 8 Dec 2026): a band that pins — its
 * eyebrow on one line, cut at a whole word; its marks, a draft's chip, the lock of a place owned upstream and what the
 * host adds, a band's line count; and, where its host offers them, the steps to the row before and after it at the
 * band's end — then its name under the band. The band is the shared `PinnedBand`: while it has scrolled out of the
 * pane's body it stands pinned at the body's top as a compact bar, the name after the eyebrow, the steps where they
 * stood, and what comes into view stops clear of it. Its marks stand on the band, which keeps their row at its own
 * height, so a chip arriving with the first edit moves nothing under it (#1584). The steps are single chevrons up and
 * down, off where no row stands that way — `aria-disabled`, so a step onto the first row or the last keeps the keyboard
 * on the chevron that has gone off — and the keyboard stays on the step pressed as the next row's Details are drawn in
 * place of these, whether the band was pinned or not. In a phone's drawer the head is drawn at touch size (SH12), with no
 * band, no steps and none of the host's marks. A place that takes no edit — one a load wrote, or one the app's own rule
 * locks — says why in a notice under its head (east-workspace#2079), with no padlock, which is a place's owned upstream.
 * The issues list each field an issue names and what is wrong.
 *
 * Styles are the `sheetInspector` recipe's — its eyebrow's, its marks', its steps' and its name's the inspector's shared
 * parts (`inspector.ts`) — the band's the `pinnedBand` recipe's, the notice the shared banner, and a step is the shared
 * `iconButton`, its small ghost square.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from "react";
import { Box, chakra, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faChevronUp, faLock } from "@fortawesome/free-solid-svg-icons";
import { BannerView } from "@elaraai/east-ui-components";
import { PinnedBand, WordsLine } from "@elaraai/east-ui-components/internal";
import { lockText } from "../../shared/lock.js";
import type { SheetWords } from "../words.js";
import type { TargetIssue } from "./inspector.js";

type Styles = Record<string, SystemStyleObject>;

/** A step of Details: to the row before (`-1`) or after (`1`). */
export type DetailsStepBy = -1 | 1;

/**
 * Which step took the keyboard last, for the head drawn for the row it stepped to: held by the host where its Details
 * outlive the row they show — each row's head is drawn afresh, and the step pressed goes with the one before.
 */
export type DetailsStepFocus = MutableRefObject<DetailsStepBy | undefined>;

/** The steps to the row before and after the place Details show (a hand test, 8 Dec 2026), as a host offers them. */
export interface DetailsSteps {
    /** Steps: the ring moved a row, as ↑ and ↓ move it — the Sheet's `inspect.step`. */
    onStep: (by: DetailsStepBy) => void;
    /** Whether a row stands before, and after: a step with none is off, and a press of it does nothing. */
    can: { previous: boolean; next: boolean };
    /** Each step's name, and its hover. */
    words: { previous: string; next: string };
    /** Which step took the keyboard last, held by the host. */
    focus: DetailsStepFocus;
}

/** A draft's chip: New, or Pending, and its words. */
export interface DetailsChip {
    /** Never applied, or changed since the record held it. */
    state: "new" | "pending";
    /** Its words. */
    text: string;
}

/**
 * A place's draft's chip in the Sheet's words — New for one never applied, else Pending, or the host's words for it —
 * or none for a place its drafts leave as the record holds it.
 *
 * @param isNew - The place was never applied
 * @param pending - Its drafts change it
 * @param words - The sheet's words
 * @param pendingText - The host's words for Pending, where it says more — how many fields
 * @returns The chip, or none
 */
export function draftChip(isNew: boolean, pending: boolean, words: SheetWords, pendingText?: string): DetailsChip | undefined {
    if (isNew) return { state: "new", text: words.m.inspectorChip({ state: "new" }) };
    if (pending) return { state: "pending", text: pendingText ?? words.m.inspectorChip({ state: "pending" }) };
    return undefined;
}

/** Props of {@link DetailsHead}. */
export interface DetailsHeadProps {
    /** The `sheetInspector` recipe's slots. */
    styles: Styles;
    /** In a phone's drawer: the head at touch size (SH12), with no steps and none of the host's marks. */
    phone: boolean;
    /** The eyebrow: what the place is — `row 3`, `line 2 of WO-2201`. */
    what: string;
    /** Its name. */
    name: ReactNode;
    /** A draft's chip ({@link draftChip}); none while its drafts leave it as the record holds it. */
    chip: DetailsChip | undefined;
    /** Owned upstream: its stamped cells are read only, and its head carries a padlock — which one that takes no edit has not ({@link DetailsLock}). */
    owned: boolean;
    /** The padlock's words. */
    ownedWords: string;
    /**
     * The view takes edits: a phone's head keeps a chip's row while there is none (#1584), so the first edit moves nothing
     * under it — the band keeps its marks' row at its own height whatever.
     */
    writes: boolean;
    /** What the host adds after the chip and the padlock: a band's line count. */
    marks?: ReactNode;
    /** The steps to the row before and after, where the host offers them; absent, none. */
    steps?: DetailsSteps | undefined;
}

/**
 * One place's head — see the module docs.
 *
 * @param props - The styles, the place's words and marks, and the steps a host offers ({@link DetailsHeadProps})
 * @returns The head
 */
export function DetailsHead({ styles, phone, what, name, chip, owned, ownedWords, writes, marks, steps }: DetailsHeadProps) {
    const iconButton = useRecipe({ key: "iconButton" });
    const previousRef = useRef<HTMLButtonElement | null>(null);
    const nextRef = useRef<HTMLButtonElement | null>(null);
    // The step pressed keeps the keyboard: this head, drawn for the row it stepped to, gives it to the same step.
    useLayoutEffect(() => {
        const by = steps?.focus.current;
        if (steps === undefined || by === undefined) return;
        steps.focus.current = undefined;
        (by < 0 ? previousRef : nextRef).current?.focus({ preventScroll: true });
    }, [steps]);
    const writing = writes ? "" : undefined;
    if (phone) {
        return (
            <Box css={styles.phoneHead} data-writes={writing}>
                <Box as="span" css={styles.phoneEyebrow} data-inspector-what="">{what}</Box>
                <Box as="span" css={styles.phoneName} data-inspector-id="">{name}</Box>
                {chip !== undefined && <Box as="span" css={styles.phoneChip} data-state={chip.state}>{chip.text}</Box>}
                {owned && <Box as="span" css={styles.lock} data-inspector-lock=""><FontAwesomeIcon icon={faLock} aria-hidden />{ownedWords}</Box>}
            </Box>
        );
    }
    // A step off stays where the keyboard can rest on it, saying it is off: pressed, it does nothing.
    const step = (by: DetailsStepBy, ref: typeof previousRef) => {
        if (steps === undefined) return null;
        const can = by < 0 ? steps.can.previous : steps.can.next;
        const label = by < 0 ? steps.words.previous : steps.words.next;
        return (
            <chakra.button ref={ref} type="button" css={iconButton({ variant: "ghost", size: "2xs" })} aria-label={label} title={label}
                aria-disabled={can ? undefined : true} data-inspector-step={by < 0 ? "previous" : "next"}
                onClick={() => {
                    if (!can) return;
                    steps.focus.current = by;
                    steps.onStep(by);
                }}>
                <FontAwesomeIcon icon={by < 0 ? faChevronUp : faChevronDown} />
            </chakra.button>
        );
    };
    return (
        <>
            <PinnedBand lead={<WordsLine css={styles.eyebrow} text={what} data-inspector-what="" />} title={name}>
                <Box as="span" css={styles.bandMarks} data-inspector-marks="">
                    {chip !== undefined && <Box as="span" css={styles.chip} data-state={chip.state}>{chip.text}</Box>}
                    {owned && (
                        <Box as="span" css={styles.lock} role="img" aria-label={ownedWords} title={ownedWords} data-inspector-lock="">
                            <FontAwesomeIcon icon={faLock} />
                        </Box>
                    )}
                    {marks}
                </Box>
                {steps !== undefined && (
                    <Box css={styles.steps} data-inspector-steps="">
                        {step(-1, previousRef)}
                        {step(1, nextRef)}
                    </Box>
                )}
            </PinnedBand>
            <Box css={styles.headTitle} data-inspector-id="">{name}</Box>
        </>
    );
}

/**
 * Why a place takes no edit (east-workspace#2079), under its head: its lock's reason, and what the lock stops — the
 * notice every builder's Details draw for a row a load wrote, or one the app's own rule locks.
 *
 * @param props - The `sheetInspector` recipe's slots, the sheet's words, and the place's lock's reason
 * @returns The notice, or nothing for a place that takes edits
 */
export function DetailsLock({ styles, words, locked }: { styles: Styles; words: SheetWords; locked: string | undefined }) {
    if (locked === undefined) return null;
    return (
        <Box css={styles.lockNotice} data-inspector-locked="">
            <BannerView status="neutral" title={lockText(locked, words.m)} description={words.m.lockStops()} />
        </Box>
    );
}

/**
 * A place's issues (SB47, IN3): each the field it names, where it names one, and what is wrong in the sheet's words —
 * nothing while it has none.
 *
 * @param props - The `sheetInspector` recipe's slots, the sheet's words, and the place's issues
 * @returns The issues' section, or nothing
 */
export function DetailsIssues({ styles, words, issues }: { styles: Styles; words: SheetWords; issues: readonly TargetIssue[] }) {
    if (issues.length === 0) return null;
    const { m } = words;
    return (
        <Box css={styles.issues} data-inspector-issues="">
            <Box css={styles.sectionHead}>{m.inspectorSection({ section: "issues", n: issues.length, count: words.number(issues.length) })}</Box>
            {issues.map((issue) => (
                <Box key={issue.key} css={styles.issue}>
                    {issue.field !== undefined && <Box as="span" css={styles.issueField}>{issue.field}</Box>}
                    <Box as="span" css={styles.issueText} data-kind={issue.kind}>{issue.text}</Box>
                </Box>
            ))}
        </Box>
    );
}
