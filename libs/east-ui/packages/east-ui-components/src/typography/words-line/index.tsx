/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One line of words, cut at a whole word: where its box is too narrow for all of them, the line ends at the last whole
 * word that leaves room for `…` after it — never inside a word, as a line clamp or `text-overflow` cuts it wherever the
 * room ends (the design system: no text cut inside a word). A pinned band's lead and its title (`PinnedBand`).
 *
 * The words stay whole in the page, once — what a screen reader reads, what a copy takes, what a test reads — drawn
 * clipped at the cut with the ellipsis after them, the whole their hover. Its box is as wide as its words where its host
 * lets it hug them, or as its host sizes it: what it shows never changes its width, so it is measured again only as its
 * words, its width or the fonts change (`useMeasureAgain`), before the browser paints. Where the page lays nothing out
 * — jsdom — every word shows.
 *
 * Styles are the `wordsLine` recipe's.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { chakra, type HTMLChakraProps, type SystemStyleObject } from "@chakra-ui/react";
import { useMeasureAgain } from "../../hooks/useMeasureAgain.js";
import { useSlotStyles } from "../../theme/slot-styles.js";

/** The room under which a measure is taken as a fit: a fraction of a pixel the browser rounds. */
const SLACK = 0.5;

/**
 * Where a line of words is cut, given where each word ends: at the end of the last word that leaves room for the
 * ellipsis after it, `0` where none does — the ellipsis alone — or nowhere where every word fits.
 *
 * @param ends - Where each word ends, from the line's start, in order, px
 * @param room - The line's room, px
 * @param ellipsis - The ellipsis's width, px
 * @returns Where the line is cut, px; `undefined` where every word fits
 */
export function wordsCut(ends: readonly number[], room: number, ellipsis: number): number | undefined {
    const whole = ends[ends.length - 1];
    if (whole === undefined || whole <= room + SLACK) return undefined;
    for (let i = ends.length - 2; i >= 0; i--) {
        if (ends[i]! + ellipsis <= room + SLACK) return ends[i];
    }
    return 0;
}

/**
 * Where a drawn line is cut in its box ({@link wordsCut}): its words' ends read from the page as it lays them out, in
 * the line's own type — its case and its letter spacing — and the ellipsis's width in it, measured in the box and let go.
 *
 * @param box - The line's box: its room
 * @param line - The line, whole
 * @returns Where it is cut, px; `undefined` where every word fits, or where the page lays nothing out
 */
function measureCut(box: HTMLElement, line: HTMLElement): number | undefined {
    const text = line.firstChild;
    const room = box.clientWidth;
    const drawn = line.getBoundingClientRect();
    if (!(text instanceof Text) || room <= 0 || drawn.width <= room + SLACK) return undefined;
    const range = box.ownerDocument.createRange();
    if (typeof range.getBoundingClientRect !== "function") return undefined;
    const ends: number[] = [];
    for (const word of text.data.matchAll(/\S+/g)) {
        range.setStart(text, 0);
        range.setEnd(text, (word.index ?? 0) + word[0].length);
        ends.push(range.getBoundingClientRect().right - drawn.left);
    }
    const probe = box.ownerDocument.createElement("span");
    probe.textContent = "…";
    probe.setAttribute("aria-hidden", "true");
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    box.appendChild(probe);
    const ellipsis = probe.getBoundingClientRect().width;
    probe.remove();
    return wordsCut(ends, room, ellipsis);
}

/** Props of {@link WordsLine}. */
export interface WordsLineProps extends Omit<HTMLChakraProps<"span">, "children" | "css" | "style"> {
    /** The words. */
    text: string;
    /** A host's styles over the line's box: its type, and how it sizes in its host. */
    css?: SystemStyleObject | undefined;
}

/**
 * One line of words, cut at a whole word — see the module docs.
 *
 * @param props - The words, a host's styles, and the box's attributes ({@link WordsLineProps})
 * @returns The line
 */
export function WordsLine({ text, css, ...attributes }: WordsLineProps) {
    const styles = useSlotStyles("wordsLine");
    const box = useRef<HTMLSpanElement | null>(null);
    const line = useRef<HTMLSpanElement | null>(null);
    const [cut, setCut] = useState<number | undefined>(undefined);
    const { measuring, measured } = useMeasureAgain(box, text);
    useLayoutEffect(() => {
        if (!measuring) return;
        setCut(box.current === null || line.current === null ? undefined : measureCut(box.current, line.current));
        measured();
    }, [measuring, measured]);
    const cutAt = cut === undefined ? undefined : { "--words-cut": `${cut}px` } as CSSProperties;
    return (
        <chakra.span ref={box} css={css === undefined ? styles.root : [styles.root, css]} data-words-line="" data-cut={cut === undefined ? undefined : ""}
            title={cut === undefined ? undefined : text} style={cutAt} {...attributes}>
            <chakra.span ref={line} css={styles.words}>{text}</chakra.span>
        </chakra.span>
    );
}
