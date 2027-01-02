/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The editing session's banners (#1184) — everything the session has to say
 * beyond its history bar's buttons, on the shared Banner (`BannerView`, its
 * band form): every host that draws the bar draws these, under its toolbar,
 * and the bar repeats none of it. In the order a builder lists them: changes that conflict with newer
 * ones, whose Choose opens the history bar's conflicts; an Apply's conflicts, naming each
 * issue's place; an Apply whose change the source refused, with its reasons;
 * one that is not in for anything else, with why, and "press Save" where no
 * automatic Save sends it again; one without an answer for ten
 * seconds, which the page goes on asking about; one of which it isn't known
 * whether it is in, with Retry; an Apply whose result could not be read back, with
 * Retry; drafts the source moved under, with Discard; and drafts a reload
 * would lose — the tab's storage refused them — or kept drafts a reload could
 * not restore (keep.ts). Each follows the session, and leaves when what it
 * reports does. A host whose one history
 * holds several sessions (`EditHistory`, #1194) draws each session's banners,
 * each titled with its source's name.
 *
 * @packageDocumentation
 */
import { useMemo, useSyncExternalStore } from "react";
import { Box, Button, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faNotEqual } from "@fortawesome/free-solid-svg-icons";
import { BannerView } from "../feedback/banner/index.js";
import { FOCUSABLE } from "../primitives/focusable.js";
import type { HistoryAction } from "./HistoryBar.js";
import type { EditIssue, EditSession } from "./session.js";
import { useConflictsOpener } from "./conflicts.js";
import { useDraftsKeeping } from "./keep.js";
import { useLate } from "./late.js";
import { sessionErrorText, type EditingWords } from "./messages.js";

type Styles = Record<string, Record<string, unknown>>;

/** How many of an Apply's issues a banner names before it counts the rest. */
const SHOWN_ISSUES = 3;

/**
 * Props of {@link SessionBanners}.
 *
 * @typeParam W - The collection's projection of an entry
 */
export interface SessionBannersProps<W> {
    /** The editing session. */
    session: EditSession<W>;
    /** The collection's words. */
    words: EditingWords;
    /**
     * Runs a history action, as the history bar does — the collection first
     * commits what it has open: Retry sends the same request again (`apply`)
     * or reads the result again (`refresh`), and Discard drops the drafts.
     */
    onAction: (action: HistoryAction) => void;
    /**
     * Where an issue is, in the collection's words — its row (`J-0002`,
     * `row 4`); empty for the source as a whole. The issue's entry by default.
     */
    where?: ((issue: EditIssue) => string) | undefined;
    /** An issue's text as the collection shows it — its own issues read back in its words; as written by default. */
    issueText?: ((message: string) => string) | undefined;
    /**
     * The source's name, for a host whose history holds several (#1194): each
     * banner's title then names the source it reports on — `Print job: Not
     * saved — 1 conflict with newer changes`. Left out, the titles name none.
     */
    name?: string | undefined;
    /**
     * Its conflicts banner alone — for a session no history bar holds, beside
     * the one a bar does: another flow's, say, whose drafts its own bar acts
     * on once it is open. Every banner by default.
     */
    conflictsOnly?: boolean | undefined;
    /**
     * What the conflicts banner's Choose does while no history bar holds the
     * session: open what holds it. A bar's conflicts popover, while one holds
     * it; no Choose without either.
     */
    onChoose?: (() => void) | undefined;
}

/**
 * Where the focus goes in a builder's frame once what held it has gone: its
 * main's first control — the grid, the canvas, the first step — else its
 * toolbar's. Nothing moves while the focus is still on something.
 *
 * @param frame - The builder's frame
 */
function keepFocusIn(frame: Element): void {
    const at = document.activeElement;
    if (at !== null && at !== document.body && at.isConnected) return;
    const first = (slot: string) => frame.querySelector(`[data-frame-slot="${slot}"]`)?.querySelector<HTMLElement>(FOCUSABLE) ?? null;
    (first("main") ?? first("toolbar"))?.focus({ preventScroll: true });
}

/**
 * The session's banners — see the module docs. They follow the session
 * itself, so they stay current wherever the host draws them.
 *
 * @typeParam W - The collection's projection of an entry
 * @param props - The session, the collection's words, its history actions, and how it names an issue
 * @returns The banners that apply now, each wrapped in an element naming its kind (`data-session-banner`)
 */
export function SessionBanners<W>({ session, words, onAction, where, issueText, name, conflictsOnly = false, onChoose }: SessionBannersProps<W>) {
    useSyncExternalStore(session.subscribe, session.getSnapshot);
    const choose = useConflictsOpener(session) ?? onChoose;
    const keeping = useDraftsKeeping(session);
    const recipe = useSlotRecipe({ key: "editHistory" });
    const styles = useMemo(() => recipe({}) as unknown as Styles, [recipe]);
    const { m } = words;
    // A banner's title, naming the source it reports on when the host names it.
    const titled = (title: string) => (name === undefined ? title : m.bannerSource({ source: name, title }));
    const { status, error, stale } = session;
    const late = useLate(status === "applying");
    const issues = (list: readonly EditIssue[]) => {
        const shown = list.slice(0, SHOWN_ISSUES);
        const more = list.length - shown.length;
        return (
            <Box as="ul" css={styles.bannerIssues}>
                {shown.map((issue, i) => (
                    <Box as="li" key={i} css={styles.bannerIssue}>
                        {m.bannerIssue({ where: where?.(issue) ?? issue.entry, message: issueText?.(issue.message) ?? issue.message })}
                    </Box>
                ))}
                {more > 0 && <Box as="li" css={styles.bannerIssue}>{m.bannerMore({ n: more, count: words.number(more) })}</Box>}
            </Box>
        );
    };
    // One Default button at a banner's end. What it does may take the banner away, and the focus with it: the focus then
    // goes to the frame's main, never to the page.
    const action = (label: string, run: HistoryAction) => (
        <Button size="md" variant="outline" data-banner-action={run} onClick={(event) => {
            const frame = event.currentTarget.closest("[data-builder-frame]");
            onAction(run);
            if (frame !== null) requestAnimationFrame(() => keepFocusIn(frame));
        }}>{label}</Button>
    );
    const word = (kind: Parameters<typeof m.bannerWord>[0]["kind"]) => m.bannerWord({ kind });
    const errorText = error === undefined ? undefined : sessionErrorText(error, words);
    const unsettled = session.unsettled;
    // A Save that is refused, not in, or not known, over which somebody has changed the row since: one change, and one
    // banner. The conflict is chosen first, since neither Save nor Retry sends anything before that; a Save not known is
    // said again after it. One still out keeps its Retry, which asks again.
    const met = unsettled > 0 && !session.locked;
    return (
        <>
            {unsettled > 0 && (
                <Box data-session-banner="conflicts">
                    {/* No live role of its own: the conflicts button's live region says it, once. */}
                    <BannerView status="guard" form="band" live={false} mark={<FontAwesomeIcon icon={faNotEqual} />} word={word("conflict")}
                        title={titled(m.bannerConflicts({ n: unsettled, count: words.number(unsettled) }))}
                        actions={choose === undefined ? undefined
                            : <Button size="md" variant="outline" data-banner-action="choose" onClick={choose}>{m.conflictsChoose()}</Button>} />
                </Box>
            )}
            {!conflictsOnly && <>
            {status === "conflict" && (
                <Box data-session-banner="conflict">
                    <BannerView status="error" form="band" word={word("conflict")} title={titled(m.bannerConflict({ n: session.issues.length, count: words.number(session.issues.length) }))}
                        description={issues(session.issues)} />
                </Box>
            )}
            {status === "idle" && errorText !== undefined && (
                <Box data-session-banner="prepare">
                    <BannerView status="error" form="band" word={word("rejected")} title={titled(m.bannerRejected())} description={errorText} actions={action(m.retryRequest(), "apply")} />
                </Box>
            )}
            {status === "rejected" && !met && (
                <Box data-session-banner="rejected">
                    <BannerView status="error" form="band" word={word("rejected")} title={titled(m.bannerRejected())} description={issues(session.issues)} />
                </Box>
            )}
            {status === "notSaved" && !met && (
                <Box data-session-banner="notSaved">
                    <BannerView status="error" form="band" word={word("notSaved")} title={titled(m.bannerNotSaved({ why: session.why, press: !session.goesByItself }))} />
                </Box>
            )}
            {status === "applying" && late && (
                <Box data-session-banner="noAnswer">
                    <BannerView status="guard" form="band" word={word("unconfirmed")} title={titled(m.bannerNoAnswer())} />
                </Box>
            )}
            {status === "unknown" && !met && (
                <Box data-session-banner="unknown">
                    <BannerView status="guard" form="band" word={word("unconfirmed")} title={titled(m.bannerUnknown())} description={errorText} actions={action(m.retryRequest(), "apply")} />
                </Box>
            )}
            {status === "reconciling" && errorText !== undefined && (
                <Box data-session-banner="confirm">
                    <BannerView status="guard" form="band" word={word("unconfirmed")} title={titled(m.bannerConfirmFailed())} description={errorText} actions={action(m.retryRefresh(), "refresh")} />
                </Box>
            )}
            {stale && (
                <Box data-session-banner="stale">
                    <BannerView status="stale" form="band" word={word("stale")} title={titled(m.bannerStale())} actions={action(m.discard(), "discard")} />
                </Box>
            )}
            {keeping.state === "unkept" && (
                <Box data-session-banner="unkept">
                    <BannerView status="guard" form="band" word={word("unkept")} title={titled(m.bannerUnkept({ reason: keeping.reason }))} />
                </Box>
            )}
            {keeping.state === "lost" && (
                <Box data-session-banner="lost">
                    <BannerView status="guard" form="band" word={word("unkept")} title={titled(m.bannerLost({ reason: keeping.reason }))} />
                </Box>
            )}
            </>}
        </>
    );
}
