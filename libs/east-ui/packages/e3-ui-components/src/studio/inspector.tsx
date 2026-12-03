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
 * Its layout is the `studioInspector` recipe's; its controls are the theme's
 * shared ones — the brand `stepper` for the span, the numeric `input` for the
 * row, the `select` for the height — its chevron and check Font Awesome's
 * (#1263) — and the `seg` strip for the alignment.
 *
 * In a phone's frame (`Studio Mobile Spec.md` ST24–ST26) its sections stay and
 * its layout is at touch size: the span stepper as the tile bar's, Row a readout
 * with Move, which starts placing, Height a view of its options, and Align three
 * 48 segments. With nothing selected, a checklist that says tap.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import {
    Box, chakra, createListCollection, Portal, Select as ChakraSelect, useRecipe, useSlotRecipe, type SystemStyleObject,
} from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowsToDot, faArrowsUpDown, faArrowsUpToLine, faCheck, faChevronDown, faMinus, faPlus, faUpDownLeftRight,
} from "@fortawesome/free-solid-svg-icons";
import { none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { StudioInspectorPayloadType, kindStruct } from "@elaraai/e3-ui/internal";
import { SliceEditPopover, useFormatters } from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";

import { useStudioMessages, type StudioMessages } from "./messages.js";

type Styles = Record<string, SystemStyleObject>;

/** The inspector, as the builder draws it. */
export type StudioInspectorValue = ValueTypeOf<typeof StudioInspectorPayloadType>;
/** The selected placement, as East computed it. */
export type Selection = Extract<StudioInspectorValue["selection"], { type: "some" }>["value"];
/** A change asked of the canvas. */
type Change = Parameters<StudioInspectorValue["onRequest"]>[0]["change"];
/** Where a placement sits in a taller row. */
type Align = Selection["layout"]["align"]["type"];

/** The least span the canvas leaves a tile — the stepper's floor. */
const LEAST_SPAN = 2;
/** The heights the Height select offers, in px, after Auto. */
const HEIGHTS = [160, 240, 320, 400, 480];
/** The alignments, in the strip's order, with their icons. */
const ALIGNS = [
    { align: "top", icon: faArrowsUpToLine, name: (m: StudioMessages) => m.alignTop() },
    { align: "center", icon: faArrowsToDot, name: (m: StudioMessages) => m.alignCenter() },
    { align: "stretch", icon: faArrowsUpDown, name: (m: StudioMessages) => m.alignStretch() },
] as const;

/** Props of {@link StudioInspector}. */
export interface StudioInspectorProps {
    /** The selected placement, and where a layout edit goes. */
    value: StudioInspectorValue;
    /** In a phone's frame: where the placement stands, whether its span or reach is drafted, and what Move does. */
    phone?: { rows: number; first: number; dirty: boolean; dirtyReach?: boolean; onMove: (key: string) => void } | undefined;
}

/**
 * The placement's row, as a field: Enter or leaving it asks for the row
 * typed; Esc puts the row back; ↑ / ↓ step to the next row or the one before.
 */
function RowField({ row, onRow, css, id }: { row: number; onRow: (row: number) => void; css: SystemStyleObject[]; id: string }) {
    const [text, setText] = useState(String(row));
    useEffect(() => { setText(String(row)); }, [row]);
    const commit = () => {
        const asked = Number.parseInt(text, 10);
        if (!Number.isInteger(asked) || asked < 1 || asked === row) {
            setText(String(row));
            return;
        }
        onRow(asked);
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
            e.preventDefault();
            commit();
        } else if (e.key === "Escape") {
            e.preventDefault();
            setText(String(row));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            onRow(row + 1);
        } else if (e.key === "ArrowDown" && row > 1) {
            e.preventDefault();
            onRow(row - 1);
        }
    };
    return (
        <chakra.input
            id={id}
            css={css}
            value={text}
            inputMode="numeric"
            autoComplete="off"
            data-inspector-row=""
            onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
            onBlur={commit}
            onKeyDown={onKeyDown}
        />
    );
}

/** In a phone's frame: where the placement stands, whether its span is drafted, and what Move does. */
export type InspectorPhone = NonNullable<StudioInspectorProps["phone"]>;

/**
 * What the inspector's pane says with nothing selected, under either of its
 * tabs: what to do — on a phone, a checklist that says tap.
 *
 * @param props - Whether it is drawn in a phone's frame
 * @returns The pane's body
 */
export function InspectorEmpty({ phone }: { phone: boolean }) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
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
 * where it stands.
 *
 * @param props - The selected placement, and in a phone's frame where it stands
 * @returns The head
 */
export function InspectorHead({ selection, phone }: { selection: Selection; phone: InspectorPhone | undefined }) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const ps = useSlotStyles("studioPhone");
    const m = useStudioMessages();
    const words = useFormatters();
    const content = selection.content;
    const span = Number(selection.layout.span);
    const held = selection.cell.content;
    // A visual, as its keys say it: its view, its kind where its view has more than one, and its source.
    const is = held.type !== "visual" ? undefined : [...new Set([held.value.view.type, kindStruct(held.value.view)?.kind ?? held.value.view.type, held.value.source])].join(" · ");
    return (
        <Box css={styles.selection} data-inspector="selection">
            <Box as="span" css={styles.lbl}>{content.type === "component" ? m.selectedComponent() : content.type === "visual" ? m.selectedVisual() : m.selectedText()}</Box>
            <Box as="span" css={styles.name} data-inspector-name="">{selection.name}</Box>
            {is !== undefined && <Box as="span" css={styles.meta} data-inspector-is="">{is}</Box>}
            {phone !== undefined && <Box as="span" css={ps.meta} data-inspector-where="">{m.phoneWhere({ row: words.number(Number(selection.layout.row)), first: words.number(phone.first), last: words.number(phone.first + span - 1) })}</Box>}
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
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const ps = useSlotStyles("studioPhone");
    const grid = useSlotStyles("snapGridPhone");
    const [picking, setPicking] = useState(false);
    const stepper = useSlotRecipe({ key: "stepper" })({ tone: "brand", size: "md" }) as Styles;
    const seg = useSlotRecipe({ key: "seg" })() as Styles;
    const input = useRecipe({ key: "input" })({ variant: "numeric", size: "sm" }) as SystemStyleObject;
    const m = useStudioMessages();
    const words = useFormatters();
    const rowId = useId();
    const selection = value.selection.type === "some" ? value.selection.value : undefined;
    const onRequest = value.onRequest;
    const key = selection?.key;
    const ask = useCallback((change: Change) => {
        if (key === undefined) return;
        try {
            onRequest({ key, change });
        } catch (err) {
            console.error("[Studio.Builder] the inspector's layout request failed:", err);
        }
    }, [key, onRequest]);

    const height = selection !== undefined && selection.layout.height.type === "some" ? Number(selection.layout.height.value) : undefined;
    // Auto and the presets — and a height a drag left between them, where it is.
    // Each item carries its height, so a pick is never read back from its text.
    const heights = useMemo(() => createListCollection({
        items: [
            { value: "auto", label: m.auto(), px: undefined },
            ...[...new Set([...HEIGHTS, ...(height !== undefined ? [height] : [])])].sort((a, b) => a - b)
                .map((px) => ({ value: String(px), label: m.px({ px: words.bare(px) }), px })),
        ],
    }), [height, m, words]);

    if (selection === undefined) return <InspectorEmpty phone={phone !== undefined} />;

    const layout = selection.layout;
    const span = Number(layout.span);
    const most = Number(layout.most);
    const rowNumber = Number(layout.row);
    const reach = Number(layout.reach);
    const reachMost = Number(layout.reachMost);
    const aligned: Align = layout.align.type;
    const heightKey = height === undefined ? "auto" : String(height);

    return (
        <Box css={styles.root} data-studio-inspector="">
            <InspectorHead selection={selection} phone={phone} />
            <Box css={styles.layout} data-inspector="layout">
                <Box as="span" css={styles.eyebrow}>{m.layout()}</Box>
                {phone !== undefined ? (
                    <Box css={ps.layoutRows} data-inspector-phone="">
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{m.columnSpan()}</Box>
                            <Box css={grid.stepper} role="group" aria-label={m.columnSpan()}>
                                <chakra.button type="button" css={grid.stepperButton} aria-label={m.decreaseSpan()} disabled={span <= LEAST_SPAN} onClick={() => ask(variant("span", BigInt(span - 1)))}><FontAwesomeIcon icon={faMinus} /></chakra.button>
                                <Box as="output" css={grid.stepperValue} data-dirty={phone.dirty ? "" : undefined} data-inspector-span="">{m.spanOf({ span: words.number(span) })}</Box>
                                <chakra.button type="button" css={grid.stepperButton} aria-label={m.increaseSpan()} disabled={span >= most} onClick={() => ask(variant("span", BigInt(span + 1)))}><FontAwesomeIcon icon={faPlus} /></chakra.button>
                            </Box>
                        </Box>
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{m.row()}</Box>
                            <Box css={ps.rowControl}>
                                <Box as="span" css={ps.rowValue} data-inspector-row="">{m.phoneRowOf({ row: words.number(rowNumber), rows: words.number(phone.rows) })}</Box>
                                <chakra.button type="button" css={ps.move} data-inspector-move="" onClick={() => phone.onMove(selection.key)}><FontAwesomeIcon icon={faUpDownLeftRight} aria-hidden />{m.phoneMove()}</chakra.button>
                            </Box>
                        </Box>
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{m.reachRows()}</Box>
                            <Box css={grid.stepper} role="group" aria-label={m.reachRows()}>
                                <chakra.button type="button" css={grid.stepperButton} aria-label={m.decreaseRows()} disabled={reach <= 1} onClick={() => ask(variant("rows", BigInt(reach - 1)))}><FontAwesomeIcon icon={faMinus} /></chakra.button>
                                <Box as="output" css={grid.stepperValue} data-dirty={phone.dirtyReach ? "" : undefined} data-inspector-reach="">{m.reachOf({ n: reach, rows: words.number(reach) })}</Box>
                                <chakra.button type="button" css={grid.stepperButton} aria-label={m.increaseRows()} disabled={reach >= reachMost} onClick={() => ask(variant("rows", BigInt(reach + 1)))}><FontAwesomeIcon icon={faPlus} /></chakra.button>
                            </Box>
                        </Box>
                        {reach > 1 && (
                            <Box as="span" css={styles.fldHint} data-inspector-reach-hint="">
                                {m.reachHint({ first: words.number(rowNumber), last: words.number(rowNumber + reach - 1) })}
                            </Box>
                        )}
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{m.height()}</Box>
                            <SliceEditPopover open={picking} onOpenChange={setPicking} label={m.height()}
                                trigger={<chakra.button type="button" css={ps.heightTrigger} aria-label={m.height()} data-inspector-height=""><span>{heights.items.find((item) => item.value === heightKey)?.label}</span><FontAwesomeIcon icon={faChevronDown} aria-hidden /></chakra.button>}>
                                <Box css={ps.heights} role="listbox" aria-label={m.height()} data-inspector-heights="">
                                    {heights.items.map((item) => (
                                        <chakra.button key={item.value} type="button" css={ps.heightRow} role="option" aria-selected={item.value === heightKey} onClick={() => {
                                            setPicking(false);
                                            if (item.value !== heightKey) ask(variant("height", item.px === undefined ? none : some(BigInt(item.px))));
                                        }}>{item.label}{item.value === heightKey && <FontAwesomeIcon icon={faCheck} aria-hidden />}</chakra.button>
                                    ))}
                                </Box>
                            </SliceEditPopover>
                        </Box>
                        <Box css={ps.layoutRow}>
                            <Box as="span" css={ps.layoutLabel}>{m.align()}</Box>
                            <Box css={ps.alignSeg} role="group" aria-label={m.align()}>
                                {ALIGNS.map(({ align, icon, name }) => (
                                    <chakra.button key={align} type="button" css={ps.alignItem} data-state={aligned === align ? "on" : "off"} aria-pressed={aligned === align} aria-label={name(m)}
                                        onClick={() => ask(variant("align", variant(align, null)))}><FontAwesomeIcon icon={icon} /></chakra.button>
                                ))}
                            </Box>
                        </Box>
                    </Box>
                ) : <>
                <Box css={styles.field}>
                    <Box as="span" css={styles.fieldLabel}>{m.columnSpan()}</Box>
                    <Box css={stepper.root} role="group" aria-label={m.columnSpan()}>
                        <chakra.button type="button" css={stepper.button} aria-label={m.decreaseSpan()} title={m.decreaseSpan()}
                            disabled={span <= LEAST_SPAN} onClick={() => ask(variant("span", BigInt(span - 1)))}>
                            <FontAwesomeIcon icon={faMinus} />
                        </chakra.button>
                        <Box as="output" css={stepper.value} data-inspector-span="">{m.spanOf({ span: words.number(span) })}</Box>
                        <chakra.button type="button" css={stepper.button} aria-label={m.increaseSpan()} title={m.increaseSpan()}
                            disabled={span >= most} onClick={() => ask(variant("span", BigInt(span + 1)))}>
                            <FontAwesomeIcon icon={faPlus} />
                        </chakra.button>
                    </Box>
                </Box>
                <Box css={styles.field}>
                    <chakra.label css={styles.fieldLabel} htmlFor={rowId}>{m.row()}</chakra.label>
                    <RowField row={rowNumber} onRow={(row) => ask(variant("row", BigInt(row)))} css={[input, styles.rowField!]} id={rowId} />
                </Box>
                <Box css={styles.field}>
                    <Box as="span" css={styles.fieldLabel}>{m.reachRows()}</Box>
                    <Box css={stepper.root} role="group" aria-label={m.reachRows()}>
                        <chakra.button type="button" css={stepper.button} aria-label={m.decreaseRows()} title={m.decreaseRows()}
                            disabled={reach <= 1} onClick={() => ask(variant("rows", BigInt(reach - 1)))}>
                            <FontAwesomeIcon icon={faMinus} />
                        </chakra.button>
                        <Box as="output" css={stepper.value} data-inspector-reach="">{m.reachOf({ n: reach, rows: words.number(reach) })}</Box>
                        <chakra.button type="button" css={stepper.button} aria-label={m.increaseRows()} title={m.increaseRows()}
                            disabled={reach >= reachMost} onClick={() => ask(variant("rows", BigInt(reach + 1)))}>
                            <FontAwesomeIcon icon={faPlus} />
                        </chakra.button>
                    </Box>
                </Box>
                {reach > 1 && (
                    <Box as="span" css={styles.fldHint} data-inspector-reach-hint="">
                        {m.reachHint({ first: words.number(rowNumber), last: words.number(rowNumber + reach - 1) })}
                    </Box>
                )}
                <Box css={styles.field}>
                    <Box as="span" css={styles.fieldLabel}>{m.height()}</Box>
                    <ChakraSelect.Root
                        collection={heights}
                        value={[heightKey]}
                        size="sm"
                        variant="numeric"
                        css={styles.heightField}
                        onValueChange={(details) => {
                            const picked = heights.items.find((item) => item.value === details.value[0]);
                            if (picked === undefined || picked.value === heightKey) return;
                            const px = picked.px;
                            queueMicrotask(() => ask(variant("height", px === undefined ? none : some(BigInt(px)))));
                        }}
                    >
                        <ChakraSelect.HiddenSelect />
                        <ChakraSelect.Control>
                            <ChakraSelect.Trigger aria-label={m.height()} data-inspector-height="">
                                <ChakraSelect.ValueText />
                            </ChakraSelect.Trigger>
                            <ChakraSelect.IndicatorGroup>
                                <ChakraSelect.Indicator><FontAwesomeIcon icon={faChevronDown} /></ChakraSelect.Indicator>
                            </ChakraSelect.IndicatorGroup>
                        </ChakraSelect.Control>
                        <Portal>
                            <ChakraSelect.Positioner>
                                <ChakraSelect.Content>
                                    {heights.items.map((item) => (
                                        <ChakraSelect.Item key={item.value} item={item}>
                                            {item.label}
                                            <ChakraSelect.ItemIndicator><FontAwesomeIcon icon={faCheck} /></ChakraSelect.ItemIndicator>
                                        </ChakraSelect.Item>
                                    ))}
                                </ChakraSelect.Content>
                            </ChakraSelect.Positioner>
                        </Portal>
                    </ChakraSelect.Root>
                </Box>
                <Box css={styles.field}>
                    <Box as="span" css={styles.fieldLabel}>{m.align()}</Box>
                    <Box css={seg.root} role="group" aria-label={m.align()}>
                        {ALIGNS.map(({ align, icon, name }) => (
                            <chakra.button key={align} type="button" css={seg.item} data-state={aligned === align ? "on" : "off"}
                                aria-pressed={aligned === align} aria-label={name(m)} title={name(m)}
                                onClick={() => ask(variant("align", variant(align, null)))}>
                                <FontAwesomeIcon icon={icon} />
                            </chakra.button>
                        ))}
                    </Box>
                </Box>
                </>}
            </Box>
        </Box>
    );
});
