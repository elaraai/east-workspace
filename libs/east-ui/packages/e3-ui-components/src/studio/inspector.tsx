/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `StudioInspector` — the builder's inspector's Layout tab (#996, #1672), a
 * body of its pane after the canvas, under the pane's tab row. It draws the
 * selected placement East computed — its name, and its layout — and sends
 * every layout edit through `onRequest`, which asks the canvas for it; the
 * canvas takes it as one gesture of the page's session, and the placement
 * comes back drawn anew. What the placement holds is the Configure tab's
 * (`configure.tsx`), which shares the head ({@link InspectorHead}) and what
 * the pane says with nothing selected ({@link InspectorEmpty}).
 *
 * A page is rows and columns that nest (#1962), and the tab holds the same
 * controls for every tile and every group, wherever it sits:
 *
 * - **Within** — the groups it sits in, outermost first, each a button that
 *   selects it (`onSelect`): a group is selected from here alone. A placement
 *   on the page itself names the page, disabled.
 * - **Width** and **Height** — Share, Fixed, Content or Fill, which asks for
 *   the size's kind (`widthAs`, `heightAs`); and, under a Share or a Fixed
 *   size, its amount with its unit, `33%` or `320 px`, a field as wide as the
 *   strip over it, which asks for the size (`width`, `height`). A size of
 *   Content or of Fill — the room left in its row or its column — holds no
 *   amount, so it has no field. A share steps by 5 and a fixed size
 *   by a grid cell (↑ / ↓). Under a fixed width, that a screen too narrow
 *   takes it down; under a fixed height, that a shorter screen scrolls.
 * - **Arrangement** — Across or Down (`direction`) and Make shares equal
 *   (`equal`): a group's own, disabled for a tile, which says why.
 *
 * Its layout is the `studioInspector` recipe's; its controls are the theme's
 * shared ones — the segment strip ({@link SegStrip}), the `input` as the
 * Configure tab's number fields draw it, and the outline button.
 *
 * In a phone's frame (`Studio Mobile Spec.md` ST24–ST26) its rows stay and its
 * layout is at touch size: Within with Move, which starts placing a tile; each
 * size's kind four 48 segments, over its amount as the tile bar's stepper
 * where it holds one; the arrangement two 48 segments over Make shares equal. With nothing
 * selected, a checklist that says tap.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useId, useState, type KeyboardEvent } from "react";
import { Box, Button as ChakraButton, chakra, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowsLeftRight, faArrowsUpDown, faCompress, faEquals, faExpand, faMinus, faPercent, faPlus, faRulerHorizontal, faUpDownLeftRight,
    type IconDefinition,
} from "@fortawesome/free-solid-svg-icons";
import { FloatType, IntegerType, equalFor, lessFor, variant, type ValueTypeOf } from "@elaraai/east";
import { SnapGrid } from "@elaraai/east-ui/internal";
import { StudioInspectorPayloadType, kindStruct } from "@elaraai/e3-ui/internal";
import { useFormatters, type Formatters } from "@elaraai/east-ui-components";
import { FIXED_MOST, SHARE_LEAST, SNAP_GRID_CELL, useSlotStyles } from "@elaraai/east-ui-components/internal";

import { useStudioMessages, type StudioMessages } from "./messages.js";
import { SegStrip } from "./seg.js";

/** The inspector, as the builder draws it. */
export type StudioInspectorValue = ValueTypeOf<typeof StudioInspectorPayloadType>;
/** The selected placement, as East computed it. */
export type Selection = Extract<StudioInspectorValue["selection"], { type: "some" }>["value"];
/** A change asked of the canvas. */
type Change = Parameters<StudioInspectorValue["onRequest"]>[0]["change"];
/** A width or a height, decoded. */
type Size = ValueTypeOf<typeof SnapGrid.Types.Size>;
/** A size's kind. */
type Kind = Size["type"];
/** The axis a size is of. */
type Axis = "width" | "height";

const sizeEqual = equalFor(SnapGrid.Types.Size);
const floatLess = lessFor(FloatType);
const intLess = lessFor(IntegerType);

/** What a share steps by, in percent. */
const SHARE_STEP = 5;
/** The most a share is, in percent: the whole room. */
const SHARE_MOST = 100;
/** The kinds of size, in the strip's order, with their icons on a phone. */
const KINDS = [
    { kind: "share", icon: faPercent, name: (m: StudioMessages) => m.sizeShare() },
    { kind: "fixed", icon: faRulerHorizontal, name: (m: StudioMessages) => m.sizeFixed() },
    { kind: "content", icon: faCompress, name: (m: StudioMessages) => m.sizeContent() },
    { kind: "fill", icon: faExpand, name: (m: StudioMessages) => m.sizeFill() },
] as const satisfies readonly { kind: Kind; icon: IconDefinition; name: (m: StudioMessages) => string }[];
/** The directions a group lays out its placements, in the strip's order, with their icons on a phone. */
const DIRECTIONS = [
    { direction: "across", icon: faArrowsLeftRight, name: (m: StudioMessages) => m.across() },
    { direction: "down", icon: faArrowsUpDown, name: (m: StudioMessages) => m.down() },
] as const;

/** Whether a size holds an amount: a share's percent or a fixed size's px. A size of content or of fill holds none. */
const holdsAmount = (size: Size): boolean => size.type === "share" || size.type === "fixed";

/**
 * A size's amount as its field and its stepper say it: `33%`, `320 px`, or the
 * word for its content's or for the room left.
 *
 * @param size - The size
 * @param m - The words
 * @param words - The locale's formatters
 * @returns The words
 */
function amountWords(size: Size, m: StudioMessages, words: Formatters): string {
    switch (size.type) {
        case "share": return m.percent({ percent: words.bare(Math.round(size.value)) });
        case "fixed": return m.px({ px: words.bare(Number(size.value)) });
        case "content": return m.sizeContent();
        case "fill": return m.sizeFill();
    }
}

/**
 * A size a step from another: a share 5 percent, a fixed size a grid cell, each
 * kept between its least and its most.
 *
 * @param size - The size
 * @param by - The steps: `1` larger, `-1` smaller
 * @returns The size; the size given where it holds no amount
 */
function stepped(size: Size, by: 1 | -1): Size {
    switch (size.type) {
        case "share": return variant("share", Math.min(SHARE_MOST, Math.max(SHARE_LEAST, size.value + by * SHARE_STEP)));
        case "fixed": return variant("fixed", BigInt(Math.min(FIXED_MOST, Math.max(SNAP_GRID_CELL, Number(size.value) + by * SNAP_GRID_CELL))));
        case "content": return size;
        case "fill": return size;
    }
}

/**
 * The size an amount typed asks for, of the size's own kind, kept between its
 * least and its most.
 *
 * @param size - The size as it stands
 * @param typed - What was typed: a number, its decimal point a point or a comma
 * @returns The size; `undefined` where nothing is asked — no number, or a size of content or of fill
 */
function typedSize(size: Size, typed: string): Size | undefined {
    const amount = Number.parseFloat(typed.replace(",", "."));
    if (!Number.isFinite(amount)) return undefined;
    switch (size.type) {
        case "share": return variant("share", Math.min(SHARE_MOST, Math.max(SHARE_LEAST, amount)));
        case "fixed": return variant("fixed", BigInt(Math.min(FIXED_MOST, Math.max(SNAP_GRID_CELL, Math.round(amount)))));
        case "content": return undefined;
        case "fill": return undefined;
    }
}

/** Whether a size holds an amount a step can make smaller, and larger. */
function steps(size: Size): { smaller: boolean; larger: boolean } {
    switch (size.type) {
        case "share": return { smaller: floatLess(SHARE_LEAST, size.value), larger: floatLess(size.value, SHARE_MOST) };
        case "fixed": return { smaller: intLess(BigInt(SNAP_GRID_CELL), size.value), larger: intLess(size.value, BigInt(FIXED_MOST)) };
        case "content": return { smaller: false, larger: false };
        case "fill": return { smaller: false, larger: false };
    }
}

/** Props of {@link StudioInspector}. */
export interface StudioInspectorProps {
    /** The selected placement, and where a layout edit goes. */
    value: StudioInspectorValue;
    /** In a phone's frame: whether the placement's width or height is drafted, and what Move does. */
    phone?: { dirtyWidth: boolean; dirtyHeight: boolean; onMove: (key: string) => void } | undefined;
}

/** In a phone's frame: whether the placement's width or height is drafted, and what Move does. */
export type InspectorPhone = NonNullable<StudioInspectorProps["phone"]>;

/**
 * A share's or a fixed size's amount, as a field: its number with its unit
 * while it is not being typed in, its number alone while it is. Enter or
 * leaving it asks for the amount typed; Esc puts the amount back; ↑ / ↓ step
 * it. A size of content or of fill holds no amount and is given no field.
 */
function AmountField({ id, axis, size, onSize, css }: { id: string; axis: Axis; size: Size; onSize: (size: Size) => void; css: SystemStyleObject[] }) {
    const m = useStudioMessages();
    const words = useFormatters();
    const shown = amountWords(size, m, words);
    const bare = size.type === "share" ? words.bare(Math.round(size.value * 100) / 100) : size.type === "fixed" ? words.bare(size.value) : "";
    // What is typed, while the field is being typed in; `undefined` while it shows the amount.
    const [typed, setTyped] = useState<string | undefined>(undefined);
    useEffect(() => { setTyped(undefined); }, [size]);
    const ask = (next: Size | undefined) => {
        if (next !== undefined && !sizeEqual(next, size)) onSize(next);
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
            e.preventDefault();
            if (typed !== undefined) ask(typedSize(size, typed));
        } else if (e.key === "Escape") {
            e.preventDefault();
            setTyped(bare);
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            ask(stepped(size, e.key === "ArrowUp" ? 1 : -1));
        }
    };
    return (
        <chakra.input
            id={id}
            css={css}
            value={typed ?? shown}
            inputMode="decimal"
            autoComplete="off"
            data-inspector-amount={axis}
            onFocus={() => setTyped(bare)}
            onChange={(e) => setTyped(e.target.value.replace(/[^0-9.,]/g, ""))}
            onBlur={() => {
                if (typed !== undefined) ask(typedSize(size, typed));
                setTyped(undefined);
            }}
            onKeyDown={onKeyDown}
        />
    );
}

/**
 * What the inspector's pane says with nothing selected, under either of its
 * tabs: what to do — on a phone, a checklist that says tap.
 *
 * @param props - Whether it is drawn in a phone's frame
 * @returns The pane's body
 */
export function InspectorEmpty({ phone }: { phone: boolean }) {
    const styles = useSlotStyles("studioInspector");
    const ps = useSlotStyles("studioPhone");
    const m = useStudioMessages();
    return (
        <Box css={styles.root} data-studio-inspector="">
            {phone ? (
                <Box css={ps.inspectorEmpty} data-inspector="empty">
                    <Box as="span" css={ps.inspectorEmptyGlyph} aria-hidden />
                    <Box as="span" css={ps.inspectorEmptyTitle}>{m.nothingSelected()}</Box>
                    <Box as="ul" css={ps.inspectorEmptyList}><li>{m.phoneNothingFirst()}</li><li>{m.phoneNothingThen()}</li></Box>
                </Box>
            ) : (
                <Box css={styles.empty} data-inspector="empty">
                    <Box as="span" css={styles.emptyTitle}>{m.nothingSelected()}</Box>
                    <Box as="span" css={styles.emptyHint}>{m.nothingSelectedHint()}</Box>
                </Box>
            )}
        </Box>
    );
}

/**
 * The selected placement's head, over either of the inspector's tabs: what it
 * holds as its label, its name, for a visual what it is — its view, its kind
 * and its source's key, `chart · column · orders` — and in a phone's frame
 * where it stands: the groups it sits in, outermost first, or the page.
 *
 * @param props - The selected placement, and whether it is drawn in a phone's frame
 * @returns The head
 */
export function InspectorHead({ selection, phone }: { selection: Selection; phone: InspectorPhone | undefined }) {
    const styles = useSlotStyles("studioInspector");
    const ps = useSlotStyles("studioPhone");
    const m = useStudioMessages();
    const content = selection.content;
    const held = selection.cell.content;
    const within = selection.layout.within;
    // A visual, as its keys say it: its view, its kind where its view has more than one, and its source.
    const is = held.type !== "visual" ? undefined : [...new Set([held.value.view.type, kindStruct(held.value.view)?.kind ?? held.value.view.type, held.value.source])].join(" · ");
    const label = content.type === "component" ? m.selectedComponent() : content.type === "visual" ? m.selectedVisual()
        : content.type === "group" ? m.selectedGroup() : m.selectedText();
    return (
        <Box css={styles.selection} data-inspector="selection">
            <Box as="span" css={styles.lbl}>{label}</Box>
            <Box as="span" css={styles.name} data-inspector-name="">{selection.name}</Box>
            {is !== undefined && <Box as="span" css={styles.meta} data-inspector-is="">{is}</Box>}
            {phone !== undefined && (
                <Box as="span" css={ps.meta} data-inspector-where="">{within.length === 0 ? m.withinPage() : within.map((group) => group.name).join(" · ")}</Box>
            )}
        </Box>
    );
}

/**
 * Renders the inspector's Layout tab — see the module docs.
 *
 * @param props - The selected placement, and where a layout edit goes
 * @returns The tab's body
 */
export const StudioInspector = memo(function StudioInspector({ value, phone }: StudioInspectorProps) {
    const styles = useSlotStyles("studioInspector");
    const ps = useSlotStyles("studioPhone");
    const grid = useSlotStyles("snapGridPhone");
    // The field the Configure tab's numbers are typed in: the input at its own size, its words from its start.
    const input = useRecipe({ key: "input" })({}) as SystemStyleObject;
    const m = useStudioMessages();
    const words = useFormatters();
    const widthId = useId();
    const heightId = useId();
    const selection = value.selection.type === "some" ? value.selection.value : undefined;
    const onRequest = value.onRequest;
    const onSelect = value.onSelect;
    const key = selection?.key;
    const ask = useCallback((change: Change) => {
        if (key === undefined) return;
        try {
            onRequest({ key, change });
        } catch (err) {
            console.error("[Studio.Builder] the inspector's layout request failed:", err);
        }
    }, [key, onRequest]);
    const select = useCallback((group: string) => {
        try {
            onSelect(group);
        } catch (err) {
            console.error("[Studio.Builder] the inspector's selection failed:", err);
        }
    }, [onSelect]);

    if (selection === undefined) return <InspectorEmpty phone={phone !== undefined} />;

    const layout = selection.layout;
    const within = layout.within;
    const direction = layout.direction.type === "some" ? layout.direction.value.type : undefined;
    const group = direction !== undefined;
    const sizeOf = (axis: Axis): Size => (axis === "width" ? layout.width : layout.height);
    const askSize = (axis: Axis, size: Size) => ask(axis === "width" ? variant("width", size) : variant("height", size));
    const askKind = (axis: Axis, kind: Kind) => {
        const as = variant(kind, null);
        ask(axis === "width" ? variant("widthAs", as) : variant("heightAs", as));
    };
    const askDirection = (next: "across" | "down") => ask(variant("direction", variant(next, null)));
    const label = (axis: Axis) => (axis === "width" ? m.width() : m.height());
    const note = (axis: Axis) => (sizeOf(axis).type !== "fixed" ? undefined : axis === "width" ? m.fixedWidthNote() : m.fixedHeightNote());

    if (phone !== undefined) {
        const sizeRows = (axis: Axis) => {
            const size = sizeOf(axis);
            const can = steps(size);
            const said = note(axis);
            const kind = KINDS.find((k) => k.kind === size.type);
            return (
                <>
                    <Box css={ps.layoutRow}>
                        <Box as="span" css={ps.layoutLabel}>{label(axis)}</Box>
                        <Box css={ps.alignSeg} role="group" aria-label={label(axis)} data-inspector-kind={axis}>
                            {KINDS.map((k) => (
                                <chakra.button key={k.kind} type="button" css={ps.alignItem} data-state={size.type === k.kind ? "on" : "off"} aria-pressed={size.type === k.kind}
                                    aria-label={k.name(m)} data-seg={k.kind} onClick={() => { if (size.type !== k.kind) askKind(axis, k.kind); }}><FontAwesomeIcon icon={k.icon} /></chakra.button>
                            ))}
                        </Box>
                    </Box>
                    {/* A size of content or of fill holds no amount: no stepper. */}
                    {holdsAmount(size) && (
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{kind?.name(m)}</Box>
                            <Box css={grid.stepper} role="group" aria-label={label(axis)}>
                                <chakra.button type="button" css={grid.stepperButton} aria-label={m.decreaseSize({ axis })} disabled={!can.smaller}
                                    onClick={() => askSize(axis, stepped(size, -1))}><FontAwesomeIcon icon={faMinus} /></chakra.button>
                                <Box as="output" css={grid.stepperValue} data-dirty={(axis === "width" ? phone.dirtyWidth : phone.dirtyHeight) ? "" : undefined}
                                    data-inspector-amount={axis}>{amountWords(size, m, words)}</Box>
                                <chakra.button type="button" css={grid.stepperButton} aria-label={m.increaseSize({ axis })} disabled={!can.larger}
                                    onClick={() => askSize(axis, stepped(size, 1))}><FontAwesomeIcon icon={faPlus} /></chakra.button>
                            </Box>
                        </Box>
                    )}
                    {said !== undefined && <Box as="span" css={styles.fldHint} data-inspector-note={axis}>{said}</Box>}
                </>
            );
        };
        return (
            <Box css={styles.root} data-studio-inspector="">
                <InspectorHead selection={selection} phone={phone} />
                <Box css={styles.layout} data-inspector="layout">
                    <Box as="span" css={styles.eyebrow}>{m.layout()}</Box>
                    <Box css={ps.layoutRows} data-inspector-phone="">
                        <Box css={ps.layoutRow} data-inspector-within="">
                            <Box as="span" css={ps.layoutLabel}>{m.within()}</Box>
                            <Box css={ps.rowControl}>
                                {within.length === 0
                                    ? <chakra.button type="button" css={ps.move} disabled data-inspector-group="">{m.withinPage()}</chakra.button>
                                    : within.map((g) => (
                                        <chakra.button key={g.key} type="button" css={ps.move} data-inspector-group={g.key} onClick={() => select(g.key)}>{g.name}</chakra.button>
                                    ))}
                                {/* A group is not moved: it goes when its tiles do. */}
                                <chakra.button type="button" css={ps.move} disabled={group} data-inspector-move="" onClick={() => phone.onMove(selection.key)}>
                                    <FontAwesomeIcon icon={faUpDownLeftRight} aria-hidden />{m.phoneMove()}
                                </chakra.button>
                            </Box>
                        </Box>
                        {sizeRows("width")}
                        {sizeRows("height")}
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{m.arrangement()}</Box>
                            <Box css={ps.alignSeg} role="group" aria-label={m.arrangement()} data-inspector-arrangement="">
                                {DIRECTIONS.map((d) => (
                                    <chakra.button key={d.direction} type="button" css={ps.alignItem} data-state={direction === d.direction ? "on" : "off"} aria-pressed={direction === d.direction}
                                        aria-label={d.name(m)} disabled={!group} data-seg={d.direction}
                                        onClick={() => { if (direction !== d.direction) askDirection(d.direction); }}><FontAwesomeIcon icon={d.icon} /></chakra.button>
                                ))}
                            </Box>
                        </Box>
                        <Box css={ps.layoutRow}>
                            <chakra.button type="button" css={ps.move} disabled={!group} data-inspector-equal="" onClick={() => ask(variant("equal", null))}>
                                <FontAwesomeIcon icon={faEquals} aria-hidden />{m.equalShares()}
                            </chakra.button>
                        </Box>
                        {!group && <Box as="span" css={styles.fldHint} data-inspector-arrangement-note="">{m.arrangementGroupOnly()}</Box>}
                    </Box>
                </Box>
            </Box>
        );
    }

    const sizeField = (axis: Axis, id: string) => {
        const size = sizeOf(axis);
        const said = note(axis);
        // A size of content or of fill holds no amount: no field, and the label names no control.
        const amount = holdsAmount(size);
        return (
            <Box css={styles.fld} data-inspector-size={axis}>
                <chakra.label css={styles.fldLabel} htmlFor={amount ? id : undefined}>{label(axis)}</chakra.label>
                <SegStrip label={label(axis)} name={`${axis}-kind`} options={KINDS.map((k) => ({ key: k.kind, label: k.name(m) }))} current={size.type}
                    onPick={(picked) => {
                        const kind = KINDS.find((k) => k.kind === picked)?.kind;
                        if (kind !== undefined) askKind(axis, kind);
                    }} />
                {amount && <AmountField id={id} axis={axis} size={size} onSize={(next) => askSize(axis, next)} css={[input, styles.heightField!]} />}
                {said !== undefined && <Box as="span" css={styles.fldHint} data-inspector-note={axis}>{said}</Box>}
            </Box>
        );
    };

    return (
        <Box css={styles.root} data-studio-inspector="">
            <InspectorHead selection={selection} phone={phone} />
            <Box css={styles.layout} data-inspector="layout">
                <Box as="span" css={styles.eyebrow}>{m.layout()}</Box>
                <Box css={styles.fld} data-inspector-within="">
                    <Box as="span" css={styles.fldLabel}>{m.within()}</Box>
                    {/* The page itself is no group to select: named, disabled. */}
                    <SegStrip label={m.within()} name="within" current={undefined} onPick={select}
                        options={within.length === 0 ? [{ key: "", label: m.withinPage(), disabled: true }] : within.map((g) => ({ key: g.key, label: g.name }))} />
                </Box>
                {sizeField("width", widthId)}
                {sizeField("height", heightId)}
                <Box css={styles.fld} data-inspector-arrangement="">
                    <Box as="span" css={styles.fldLabel}>{m.arrangement()}</Box>
                    <SegStrip label={m.arrangement()} name="arrangement" current={direction}
                        options={DIRECTIONS.map((d) => ({ key: d.direction, label: d.name(m), disabled: !group }))}
                        onPick={(picked) => {
                            const next = DIRECTIONS.find((d) => d.direction === picked)?.direction;
                            if (next !== undefined) askDirection(next);
                        }} />
                    <ChakraButton type="button" variant="outline" size="xs" css={styles.stop} disabled={!group} data-inspector-equal=""
                        onClick={() => ask(variant("equal", null))}>
                        {m.equalShares()}
                    </ChakraButton>
                    {!group && <Box as="span" css={styles.fldHint} data-inspector-arrangement-note="">{m.arrangementGroupOnly()}</Box>}
                </Box>
            </Box>
        </Box>
    );
});
