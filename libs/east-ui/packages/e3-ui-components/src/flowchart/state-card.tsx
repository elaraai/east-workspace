/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A state's card on the Flowchart's canvas, and a ghost's — an end no state is
 * keyed by — in the `flowchart` recipe's slots: its key over its label, its ×n,
 * its ↻ n and its source's tag, or, where its details draw on it, its head over
 * its reads (`details-card.tsx`). The canvas places it, says what is selected,
 * locked and in conflict, and hears what is done to it ({@link StateCardActs}).
 *
 * - **Drawn again only as what it shows moves**: the canvas is drawn again at
 *   every pointer, draft and read, its rows made anew each time; a card
 *   compares what it draws, so a Save, another person's change and a colouring
 *   chosen draw the cards they change, and no other.
 * - **Its colour**, while Colour by is on (east-workspace#2172): its look
 *   (`../shared/color/look.ts`), worn by the `itemColor` recipe's parts. A
 *   compact card is filled whole, selected or not; one with details in its head
 *   alone, and, selected, where its state fills it, by its swatch alone. A card
 *   in which a library card lands keeps that fill too. Its colour in words ends
 *   its hover text and, as a card is no button, what a screen reader reads of
 *   it. A ghost has no row, so no colour.
 * - **How strongly it shows** — the dim ladder, a narrowing's context, a drag —
 *   is set on the card, and on a coloured one as `--item-rest`, which the
 *   legend's dimming is taken of.
 *
 * @packageDocumentation
 */

import { memo, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { Box, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons";
import { useRefusedDrag, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { ColorWords } from "../shared/color/describe.js";
import type { ItemLook } from "../shared/color/look.js";
import type { RowOrigin } from "../shared/lock.js";
import { SourceTag } from "../shared/source-tag.js";
import type { FlowchartCard, FlowchartKindDetails } from "./details.js";
import { FlowchartCardContent } from "./details-card.js";
import type { FlowchartWords } from "./messages.js";
import type { ModelNode } from "./model.js";
import { tagLineOf, titleHoldsTag, type TaggedCard } from "./tag-fit.js";

type Styles = Record<string, SystemStyleObject>;

/** A locked state or lane, as the canvas draws it. */
export interface FlowchartLockedRow {
    /** Why it is locked, in the Flowchart's words: what resting the pointer on it says. */
    readonly why: string;
    /** Where it came from, if a load wrote it (`../shared/lock.ts`): what its tag says; none, for one only the app's own rule locks. */
    readonly origin: RowOrigin | undefined;
    /** Why it takes no drag, where only its lock stops one: what a drag of it says. */
    readonly refuses: string | undefined;
}

/** What is done to a state's card, each by the state's key: the same functions however often the canvas is drawn. */
export interface StateCardActs {
    /** The pointer rests on it. */
    readonly enter: (key: string) => void;
    /** The pointer leaves it. */
    readonly leave: () => void;
    /** It is pressed, where it takes a drag. */
    readonly press: (key: string, event: PointerEvent) => void;
    /** It is clicked. */
    readonly choose: (key: string, event: MouseEvent) => void;
    /** It is double-clicked, where it takes a rename. */
    readonly rename: (key: string) => void;
    /** Its ↻ n is clicked. */
    readonly chooseInPlace: (key: string) => void;
}

/** Props of {@link StateCard}. */
export interface StateCardProps {
    /** The `flowchart` recipe's slots. */
    readonly styles: Styles;
    /** The Flowchart's words. */
    readonly words: FlowchartWords;
    /** The state, or the ghost. */
    readonly node: ModelNode;
    /** Its key, as its card prints it. */
    readonly code: string;
    /** Where it stands on the drawing, in its px. */
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    /** How strongly it shows at rest: 1, or the dim ladder's step. */
    readonly strength: number;
    /** Whether a change of its strength is eased. */
    readonly eased: boolean;
    /** Whether it is selected. */
    readonly selected: boolean;
    /** Whether one of its in-place transitions is. */
    readonly inPlaceSelected: boolean;
    /** Why it is locked, if it is. */
    readonly locked: FlowchartLockedRow | undefined;
    /** Whether it holds a conflict not yet chosen. */
    readonly conflicted: boolean;
    /** Whether its row holds a number outside its field's bounds. */
    readonly bounded: boolean;
    /** Whether the card a drag carries lands on it. */
    readonly dropTarget: boolean;
    /** Whether the canvas moves states by their cards: a locked one says why it is not moved. */
    readonly drags: boolean;
    /** Whether the canvas renames states in place. */
    readonly renames: boolean;
    /** The states' details; `undefined` where none draw on the cards. */
    readonly kind: FlowchartKindDetails | undefined;
    /** Its reads, where its details draw on it: the same object while they say the same. */
    readonly card: FlowchartCard | undefined;
    /** Its colour; `undefined` with none on, and for a ghost. */
    readonly look: ItemLook | undefined;
    readonly acts: StateCardActs;
}

let stateCardRenderProbe: ((key: string) => void) | undefined;
/**
 * Test hook: called with a state's key each time its card is drawn.
 *
 * @param fn - What hears it; `undefined` for nothing
 */
export function setStateCardRenderProbe(fn: ((key: string) => void) | undefined): void {
    stateCardRenderProbe = fn;
}

/** What a card draws of its state, each compared as the value it is. */
const NODE_DRAWN = ["key", "label", "members", "ghost", "dimmed"] as const satisfies readonly (keyof ModelNode)[];
/** What a card says of its lock. */
const LOCK_DRAWN = ["why", "origin", "refuses"] as const satisfies readonly (keyof FlowchartLockedRow)[];

/** Whether a card draws as it did: its state and its lock, which the canvas makes anew, by what it draws of each; the rest as they are. */
function drawnAlike(a: StateCardProps, b: StateCardProps): boolean {
    return (Object.keys(a) as (keyof StateCardProps)[]).every((prop) => {
        if (prop === "node") return NODE_DRAWN.every((of) => Object.is(a.node[of], b.node[of])) && Object.is(a.node.inPlaceKeys.length, b.node.inPlaceKeys.length);
        if (prop === "locked") return Object.is(a.locked, b.locked) || (a.locked !== undefined && b.locked !== undefined && LOCK_DRAWN.every((of) => Object.is(a.locked![of], b.locked![of])));
        return Object.is(a[prop], b[prop]);
    });
}

/**
 * A state's card, or a ghost's (see the module docs).
 *
 * @param props - What it draws, where, and what is done to it
 * @returns The card
 */
export const StateCard = memo(function StateCard({
    styles, words, node, code, x, y, w, h, strength, eased, selected, inPlaceSelected, locked, conflicted, bounded, dropTarget, drags, renames, kind, card, look, acts,
}: StateCardProps) {
    const { key } = node;
    stateCardRenderProbe?.(key);
    const worn = useSlotStyles("itemColor");
    const live = !node.dimmed;
    // A ghost is an end no state is keyed by: selected, never moved or renamed.
    const moves = drags && live && !node.ghost;
    const refused = useRefusedDrag(moves ? locked?.refuses : undefined);
    const swatch = look?.swatch === undefined ? null : <Box as="span" css={worn.swatch} {...look.swatch} />;
    // Its source's tag, if a load wrote it, on the line whose words leave it room (`tag-fit.ts`).
    const says: TaggedCard = {
        key: code, label: node.label, members: node.members === undefined ? undefined : words.number(node.members),
        inPlace: live && node.inPlaceKeys.length > 0 ? words.number(node.inPlaceKeys.length) : undefined, swatch: swatch !== null,
    };
    const tagLine = locked?.origin === undefined ? undefined : card === undefined ? tagLineOf(says) : titleHoldsTag(says) ? "key" as const : undefined;
    const tag = tagLine === undefined ? null : <SourceTag origin={locked?.origin} says={locked?.why} size={tagLine === "label" ? "bare" : "item"} />;
    const members = node.members === undefined ? null : (
        <Box as="span" css={card === undefined ? styles.nodeBadge : styles.cardChip} data-flowchart-members="" data-item-ground={card === undefined ? undefined : ""}>×{words.number(node.members)}</Box>
    );
    // Folded self-loops have no route to click — the ↻ badge is their selection surface. A click selects (cycling when
    // several fold here) so Del deletes it as it deletes any transition, and the inspector shows its Details.
    const inPlace = live && node.inPlaceKeys.length > 0 ? (
        <Box as="span" css={styles.nodeBadge}
            data-flowchart-inplace={key}
            data-selected={inPlaceSelected || undefined}
            data-item-ground={inPlaceSelected && look !== undefined ? "" : undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); acts.chooseInPlace(key); }}
        >
            <FontAwesomeIcon icon={faRotateRight} style={{ fontSize: "8px" }} /> {node.inPlaceKeys.length}
        </Box>
    ) : null;
    const at = { left: x, top: y, width: w, height: h, transition: eased ? "opacity 150ms ease" : undefined };
    const style: CSSProperties = look === undefined ? { ...at, opacity: strength } : { ...at, "--item-rest": strength, ...look.props.style } as CSSProperties;
    const paper = node.ghost ? styles.ghostNode : styles.node;
    return (
        <Box
            data-flowchart-node={key}
            css={look === undefined ? paper : [paper, card === undefined ? worn.card : worn.dim]}
            {...look?.props}
            data-details={card === undefined ? undefined : ""}
            data-selected={selected || undefined}
            data-locked={locked === undefined ? undefined : ""}
            title={locked === undefined || look?.said === undefined ? locked?.why ?? look?.said : `${locked.why}\n${look.said}`}
            data-context={live ? undefined : ""}
            data-conflict={conflicted ? "" : undefined}
            data-bounds={bounded ? "" : undefined}
            data-drop-target={dropTarget ? "" : undefined}
            style={style}
            onPointerEnter={live ? () => acts.enter(key) : undefined}
            onPointerLeave={live ? acts.leave : undefined}
            onPointerDown={moves && locked === undefined ? (e) => acts.press(key, e) : undefined}
            onClick={live ? (e) => acts.choose(key, e) : undefined}
            onDoubleClick={live && !node.ghost && locked === undefined && renames ? () => acts.rename(key) : undefined}
            {...refused}
        >
            {card !== undefined && kind !== undefined ? (
                <FlowchartCardContent styles={styles} kind={kind} card={card} words={words} swatch={swatch} said={look?.said}
                    name={node.label ?? code} code={node.label === undefined ? undefined : code} badges={<>{members}{inPlace}{tag}</>} />
            ) : (
                <>
                    <Box css={styles.nodeCode}>
                        {swatch}
                        <Box as="span" css={styles.nodeKey} data-flowchart-code="">{code}</Box>
                        {members}
                        {inPlace}
                        {tagLine === "key" && tag}
                    </Box>
                    {node.label !== undefined && (tagLine === "label"
                        ? <Box css={styles.nodeLine}><Box css={styles.nodeLabel}>{node.label}</Box>{tag}</Box>
                        : <Box css={styles.nodeLabel}>{node.label}</Box>)}
                </>
            )}
            <ColorWords said={look?.said} />
        </Box>
    );
}, drawnAlike);

/** Props of {@link StateClone}. */
export interface StateCloneProps {
    /** The `flowchart` recipe's slots. */
    readonly styles: Styles;
    /** The state's label; `undefined` for none. */
    readonly label: string | undefined;
    /** Its key, as its card prints it. */
    readonly code: string;
    /** Its colour; `undefined` with none on. */
    readonly look: ItemLook | undefined;
    /** Where it stands on the drawing, in its px. */
    readonly x: number;
    readonly y: number;
}

/**
 * The state a drag carries, beside the pointer: its compact card, in its
 * colour.
 *
 * @param props - What it draws, and where
 * @returns The clone
 */
export function StateClone({ styles, label, code, look, x, y }: StateCloneProps) {
    const worn = useSlotStyles("itemColor");
    const at = { left: x, top: y };
    return (
        <Box css={look === undefined ? styles.moveClone : [styles.moveClone, worn.card]} {...look?.props} style={look === undefined ? at : { ...at, ...look.props.style }}
            data-flowchart-clone="">
            <Box css={styles.nodeCode}>
                {look?.swatch !== undefined && <Box as="span" css={worn.swatch} {...look.swatch} />}
                <Box as="span" css={styles.nodeKey}>{code}</Box>
            </Box>
            {label !== undefined && <Box css={styles.nodeLabel}>{label}</Box>}
        </Box>
    );
}
