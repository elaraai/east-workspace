/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a scroll body is showing, kept at the body's top as a compact bar while the head that names it has scrolled out
 * (the designer's Details steps card, 8 Dec 2026): a head's band that pins, and a bar for a head drawn as its host draws
 * it. Either switches, with no motion between.
 *
 * `PinnedBand` is the top line of a head — an inspector's eyebrow, its marks and its controls — which, while its own
 * place has scrolled wholly out of the body, stands pinned at the body's top as the bar: its lead, the title it is given,
 * then what it holds, each where it stands in the band; and as soon as any of its place is in view again, stands in its
 * place. It is one element, pinned or not: its controls are the same buttons, so the keyboard stays on the one it is on
 * as the band pins and lets go; and a host whose head is drawn afresh — a row's Details, stepped to the next row — hands
 * the keyboard to the same control in the band drawn for the next. Pinned, it keeps its place in the flow and stands over
 * what scrolls under it, so nothing moves as it pins or lets go. Its lead and its title share the room its marks and its
 * controls leave: both whole where both fit, and where they do not the one that needs more than its even share is cut,
 * at a whole word — a bar's the same.
 *
 * `PinnedBar` is the bar for a head that keeps its own look — a schedule builder's, a Flowchart's or a Schematic's —
 * drawn right after it: it takes no room and shows nothing while any of the head is in view; while the head has scrolled
 * wholly out of the body it stands at the body's top over what scrolls under it, the head's eyebrow and its title on its
 * line, each cut at a whole word — a copy a screen reader passes over, the head itself still in the page, as the band's
 * title is; and as soon as any of the head is in view again it is gone. In a phone's drawer (`FrameDrawer`) there is
 * none, as a band's head there is drawn with none.
 *
 * A pane's body (`DockPane`'s, `data-dock-body`) that holds either keeps what comes into view clear of it — its scroll
 * padding the bar's cover, which a band's own controls are spared while it is pinned, so a Tab onto one scrolls nothing —
 * and draws what it holds in a stacking context of its own, so the bar stands over the form — on the theme's `sticky`
 * layer, whatever layers a part of the form has of its own — and under nothing outside the body. A bar pins within the box that holds it, so that box spans what scrolls: an inspector's root grows with what
 * it holds where it holds one.
 *
 * Whether it is pinned is read where the band's place ends, or the head's — a mark of no height after it — against the
 * nearest element that scrolls it: as it is drawn, so one drawn over a body scrolled past it already pins before it
 * paints; then by an `IntersectionObserver` rooted there as the body scrolls. A body not laid out — another tab's, or a
 * pane's while its geometry moves — says nothing of it, and it stands as it last stood. Where the page has no observer —
 * jsdom — it is read as it is drawn alone.
 *
 * Styles are the `pinnedBand` recipe's: the bar's height, its padding and its gaps, its look pinned, and its lead's and
 * its title's type.
 *
 * @packageDocumentation
 */

import { useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { chakra, type SystemStyleObject } from "@chakra-ui/react";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { WordsLine } from "../../typography/words-line/index.js";
import { FrameDrawer } from "../builder-frame/drawer-context.js";

/** Props of {@link PinnedBand}. */
export interface PinnedBandProps {
    /** What the band holds at its start, pinned or not: an eyebrow. */
    lead: ReactNode;
    /**
     * What it shows after its lead while it is pinned — the head's title, scrolled out of view under it — on one line,
     * cut at a whole word where it is words.
     */
    title: ReactNode;
    /** What it holds after: marks, and controls at its end. */
    children?: ReactNode;
    /** A host's styles over the band's. */
    css?: SystemStyleObject | undefined;
}

/** Props of {@link PinnedBar}. */
export interface PinnedBarProps {
    /** What the bar shows at its start: the head's eyebrow — what the place is — on one line, cut at a whole word. */
    lead?: string | undefined;
    /** What it shows after its lead: the head's title, on one line, cut at a whole word. */
    title: string;
}

/** The overflow of an element that holds a pinned band as it scrolls: one that scrolls what it holds, or clips it. */
const HOLDS = /^(auto|scroll|overlay|hidden)$/;

/**
 * The nearest element around one that scrolls it: what a band pins within, and what its place is read against.
 *
 * @param el - The element
 * @returns The element that scrolls it, or `null` for the page's viewport
 */
function scrollRootOf(el: Element): Element | null {
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
        if (HOLDS.test(getComputedStyle(at).overflowY)) return at;
    }
    return null;
}

/**
 * Whether a band or a bar is pinned: the place it stands for, read where it ends, scrolled wholly out above the top of
 * what scrolls it — see the module docs.
 *
 * @param end - The mark of no height where the place ends
 * @returns Whether it is pinned
 */
function usePinned(end: RefObject<HTMLElement | null>): boolean {
    const [pinned, setPinned] = useState(false);
    useLayoutEffect(() => {
        const mark = end.current;
        if (mark === null) return undefined;
        const root = scrollRootOf(mark);
        // As it is drawn: over a body scrolled past its place already — the next row's Details, the body kept where the
        // last row's left it — it pins before it paints.
        const top = root === null ? 0 : root.getBoundingClientRect().top + root.clientTop;
        const laidOut = root === null ? window.innerHeight > 0 : root.clientHeight > 0;
        if (laidOut) setPinned(mark.getBoundingClientRect().top < top);
        if (typeof IntersectionObserver === "undefined") return undefined;
        const observer = new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            const bounds = entry?.rootBounds ?? null;
            // A body not laid out says nothing of it: it stands as it last stood.
            if (entry === undefined || bounds === null || bounds.height === 0) return;
            // Out of the body, the mark is past its top or past its bottom, and the observer speaks once as it leaves: a
            // place that left by a fraction of a pixel — a head 100.5 tall, the body scrolled to 101 — is out above, as one
            // a screen past is, and no later scroll says so again. So which half of the body it left by is all that is asked.
            setPinned(!entry.isIntersecting && entry.boundingClientRect.top < bounds.top + bounds.height / 2);
        }, { root, threshold: 0 });
        observer.observe(mark);
        return () => observer.disconnect();
    }, [end]);
    return pinned;
}

/**
 * A head's band that pins at the top of its scroll body while its place has scrolled out — see the module docs.
 *
 * @param props - Its lead, its title while pinned, what it holds and a host's styles ({@link PinnedBandProps})
 * @returns The band, and the mark where its place ends
 */
export function PinnedBand({ lead, title, children, css }: PinnedBandProps) {
    const styles = useSlotStyles("pinnedBand");
    const end = useRef<HTMLDivElement | null>(null);
    const pinned = usePinned(end);
    // Its title while pinned: a copy of what scrolled under it, which a screen reader has read in its place.
    const pinnedTitle = !pinned ? null : typeof title === "string"
        ? <WordsLine css={styles.title} text={title} aria-hidden data-pinned-title="" />
        : <chakra.span css={styles.title} aria-hidden data-pinned-title="">{title}</chakra.span>;
    return (
        <>
            <chakra.div css={css === undefined ? styles.band : [styles.band, css]} data-pinned-band="" data-pinned={pinned ? "" : undefined}>
                <chakra.span css={styles.words} data-pinned-words="">
                    {lead}
                    {pinnedTitle}
                </chakra.span>
                {children}
            </chakra.div>
            <chakra.div ref={end} css={styles.end} aria-hidden data-pinned-band-end="" />
        </>
    );
}

/**
 * The compact bar of a head drawn as its host draws it, pinned at the top of its scroll body while the head has scrolled
 * wholly out — see the module docs. Drawn right after the head, in the box that holds it.
 *
 * @param props - The head's eyebrow and its title ({@link PinnedBarProps})
 * @returns The mark where the head ends and the bar's anchor; nothing in a phone's drawer
 */
export function PinnedBar({ lead, title }: PinnedBarProps) {
    const inDrawer = useContext(FrameDrawer);
    return inDrawer ? null : <HeadBar lead={lead} title={title} />;
}

/** {@link PinnedBar} beside a pane: the mark where the head ends, and the bar's anchor. */
function HeadBar({ lead, title }: PinnedBarProps) {
    const styles = useSlotStyles("pinnedBand");
    const end = useRef<HTMLDivElement | null>(null);
    const pinned = usePinned(end);
    return (
        <>
            <chakra.div ref={end} css={styles.end} aria-hidden data-pinned-band-end="" />
            <chakra.div css={styles.anchor} aria-hidden data-pinned-band="" data-pinned-bar="" data-pinned={pinned ? "" : undefined}>
                {pinned && (
                    <chakra.div css={styles.bar}>
                        <chakra.span css={styles.words} data-pinned-words="">
                            {lead !== undefined && lead !== "" && <WordsLine css={styles.lead} text={lead} data-pinned-lead="" />}
                            <WordsLine css={styles.title} text={title} data-pinned-title="" />
                        </chakra.span>
                    </chakra.div>
                )}
            </chakra.div>
        </>
    );
}
