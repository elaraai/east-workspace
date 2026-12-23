/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A deck's Statuses option in the Configure tab (#1879): a row a value of its
 * status field — the values it colours, in their rank, then the others its
 * source's rows hold, the most held first — each with how many rows hold it,
 * the theme's five status colours as dots to pick from (`SegStrip`, each dot
 * named by its tooltip) and whether its tag pulses (`YesNo`). A colour, or the
 * pulse, picked for a value it does not colour yet colours it, after the
 * others; ⌥↑ and ⌥↓ on a coloured value's row move it up or down the rank.
 * Every edit is the deck's statuses written whole: one gesture of the canvas,
 * through the options' form.
 *
 * The values are asked on e3 as a list of the status field's values, each
 * counted, would ask them — over the visual's rows, its own filter and never
 * the page's — through the page's answers. Where none can be asked, the row
 * of each value it colours stands alone.
 *
 * It draws by the type of the field it edits ({@link withDeckStatuses}): a
 * form's control for a list of a deck's statuses, beside the tab's other
 * options' controls.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, type KeyboardEvent, type ReactNode } from "react";
import { Box } from "@chakra-ui/react";
import { ArrayType, EastTypeType, StringType, equalFor, isValueOf, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { Studio, StudioDeckStatusType, type StudioSourceType } from "@elaraai/e3-ui/internal";
import type { FieldSpecValue } from "@elaraai/east-ui/internal";
import { useFormatters } from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";
import { useVisualAnswers } from "../query/visual/answers.js";
import { printVisual, visualValues, type PrintState, type VisualAsk } from "../query/visual/print.js";
import { partsAt, readGroups } from "../query/visual/read.js";
import { printSourceOf } from "../query/visual/source.js";
import { useStudioMessages } from "./messages.js";
import { SegStrip, YesNo, type SegOption } from "./seg.js";
import { statusTexts, type DeckView } from "./visual/deck-cards.js";
import type { Visual } from "./visual/values.js";

/** A listed source, decoded. */
type Source = ValueTypeOf<typeof StudioSourceType>;
/** One status a deck colours, decoded. */
type DeckStatus = ValueTypeOf<typeof StudioDeckStatusType>;
/** A theme status colour, decoded. */
type StatusColor = DeckStatus["color"];
/** A form's control for a field: drawn, or `undefined` for the form's own. */
type Control = (spec: FieldSpecValue, change: (value: unknown) => void) => ReactNode | undefined;

const stringEqual = equalFor(StringType);
const typeEqual = equalFor(EastTypeType);

/** Whether a kind's struct is a deck's — `isValueOf`, which TypeScript then reads it as. */
function isDeck(value: unknown): value is DeckView {
    return isValueOf(value, Studio.Types.Deck);
}
/** The type a deck's statuses are: what this control is drawn for. */
const STATUSES = toEastTypeValue(ArrayType(StudioDeckStatusType));
/** The theme's status colours, in the order the dots offer them. */
const COLORS = ["success", "warning", "danger", "info", "neutral"] as const;
/** A value coloured by its pulse alone: the quiet ink. */
const NEUTRAL: StatusColor = variant("neutral", null);
/** No filters of the page: a value is offered wherever the visual's own rows hold it. */
const NO_STATE: PrintState = { filters: [] };
const NO_ASKS: readonly VisualAsk[] = [];

/**
 * One value of the status field, as its row draws it.
 *
 * @property value - The value
 * @property at - Its place among the statuses the deck colours, its rank; `undefined` for a value it does not colour
 * @property rows - How many of the visual's rows hold it; `undefined` where it has not been counted
 */
interface StatusRow {
    readonly value: string;
    readonly at: number | undefined;
    readonly rows: number | undefined;
}

/** Props of {@link DeckStatuses}. */
export interface DeckStatusesProps {
    /** The visual: its source and its own filter, which its values are read over. */
    readonly visual: Visual;
    /** The deck: its status field and the statuses it colours. */
    readonly deck: DeckView;
    /** Its source, as the surface lists it; `undefined` where it lists none of its key. */
    readonly source: Source | undefined;
    /** Told the statuses after an edit, written whole. */
    readonly onChange: (statuses: DeckStatus[]) => void;
}

/**
 * The program that reads a status field's values, each counted, over a
 * visual's rows: the list of them a list of the field would draw, the most
 * held first.
 *
 * @param visual - The visual
 * @param field - Its status field
 * @returns The visual of the values
 */
function valuesVisual(visual: Visual, field: string): Visual {
    return { ...visual, view: Studio.visual.list({ item: Studio.visual.group(field, { sort: "high" }), values: [Studio.visual.count()] }) };
}

/**
 * A deck's statuses, edited — see the module docs.
 *
 * @param props - The visual, the deck, its source and where an edit goes
 * @returns The rows, and what their order does under them
 */
export function DeckStatuses({ visual, deck, source, onChange }: DeckStatusesProps) {
    const styles = useSlotStyles("studioInspector");
    const m = useStudioMessages();
    const f = useFormatters();
    const field = deck.status.type === "some" ? deck.status.value : undefined;
    // The status field's values, each counted, as a list of them would ask them.
    const values = useMemo(() => {
        const read = source === undefined ? undefined : printSourceOf(source);
        if (read === undefined || field === undefined) return undefined;
        const asked = valuesVisual(visual, field);
        const printed = printVisual(asked, read, NO_STATE);
        return printed.kind === "asks" ? { asks: printed.asks, values: visualValues(asked.view) } : undefined;
    }, [visual, field, source]);
    const asked = useVisualAnswers(values?.asks ?? NO_ASKS, visual.source);
    const found = useMemo((): readonly { readonly value: string; readonly rows: number | undefined }[] => {
        if (values === undefined || asked.status !== "answered") return [];
        const read = readGroups(values.asks, asked.answers, values.values, "groups");
        const type = read?.keyTypes[0];
        if (read === undefined || type === undefined) return [];
        return read.groups.flatMap((group) => statusTexts(type, group.keys[0]).map((value) => ({ value, rows: partsAt(group.parts, 0) })));
    }, [values, asked]);
    // Those it colours, in their rank — deduplicated keeping first occurrence so rank moves and writes stay aligned — then the others the rows hold.
    const colored = useMemo(
        () => deck.statuses.filter((status, at) => deck.statuses.findIndex((first) => stringEqual(first.value, status.value)) === at),
        [deck.statuses],
    );
    const rows = useMemo((): StatusRow[] => [
        ...colored.map((status, at): StatusRow => ({
            value: status.value, at, rows: found.find((held) => stringEqual(held.value, status.value))?.rows,
        })),
        ...found.filter((held) => !colored.some((status) => stringEqual(status.value, held.value)))
            .map((held): StatusRow => ({ value: held.value, at: undefined, rows: held.rows })),
    ], [colored, found]);
    const colors = useMemo((): SegOption[] => COLORS.map((color) => ({ key: color, label: m.statusColor({ color }), icon: "circle", tone: color })), [m]);
    // A value it does not colour yet is coloured as it is first set, after the others.
    const write = useCallback((row: StatusRow, set: (status: DeckStatus) => DeckStatus) => {
        onChange(row.at === undefined
            ? [...colored, set({ value: row.value, color: NEUTRAL, pulse: false })]
            : colored.map((status, at) => (at === row.at ? set(status) : status)));
    }, [colored, onChange]);
    const move = useCallback((at: number, to: number) => {
        if (to < 0 || to >= colored.length) return;
        const moved = colored.filter((_status, i) => i !== at);
        onChange([...moved.slice(0, to), colored[at]!, ...moved.slice(to)]);
    }, [colored, onChange]);
    if (field === undefined) return <Box as="span" css={styles.wellHelp} data-studio-deck-statuses="">{m.statusesNeedField()}</Box>;
    return (
        <Box css={styles.statuses} data-studio-deck-statuses="">
            {rows.map((row) => {
                const status = row.at === undefined ? undefined : colored[row.at];
                const onKeyDown = (event: KeyboardEvent) => {
                    if (row.at === undefined || !event.altKey) return;
                    const to = event.key === "ArrowUp" ? row.at - 1 : event.key === "ArrowDown" ? row.at + 1 : undefined;
                    if (to === undefined) return;
                    event.preventDefault();
                    move(row.at, to);
                };
                return (
                    <Box key={row.value} css={styles.status} role="group" aria-label={row.value} data-studio-deck-status={row.value}
                        data-colored={status === undefined ? undefined : ""} onKeyDown={onKeyDown}>
                        <Box css={styles.statusHead}>
                            <Box as="span" css={styles.fieldName} title={row.value}>{row.value}</Box>
                            {row.rows !== undefined && <Box as="span" css={styles.fieldUnit} data-studio-deck-status-rows="">{m.statusRows({ n: row.rows, count: f.number(row.rows) })}</Box>}
                        </Box>
                        <Box css={styles.statusControls}>
                            <SegStrip label={m.statusColors({ value: row.value })} name="status-colors" options={colors} current={status?.color.type} toggleable
                                onPick={(key) => {
                                    const color = COLORS.find((held) => stringEqual(held, key));
                                    if (color === undefined) return;
                                    // Clicking the active colour swatch clears the status back to uncoloured (#1963).
                                    if (status !== undefined && row.at !== undefined && stringEqual(status.color.type, color)) {
                                        onChange(colored.filter((_held, at) => at !== row.at));
                                        return;
                                    }
                                    write(row, (was) => ({ ...was, color: variant(color, null) }));
                                }} />
                            <YesNo checked={status?.pulse ?? false} label={m.statusPulse()} onChange={(pulse) => write(row, (was) => ({ ...was, pulse }))} />
                        </Box>
                    </Box>
                );
            })}
            <Box as="span" css={styles.wellHelp}>{m.statusesHint()}</Box>
        </Box>
    );
}

/**
 * A form's controls with a deck's statuses drawn as their rows: the field of a
 * list of a deck's statuses by {@link DeckStatuses}, by its type; every other
 * field by the controls given.
 *
 * @param controls - The form's other controls: the tab's segment groups and switches
 * @param struct - The struct the form edits, as it stands
 * @param visual - The visual
 * @param source - Its source, as the surface lists it
 * @returns The form's `renderControl`
 */
export function withDeckStatuses(controls: Control, struct: Readonly<Record<string, unknown>>, visual: Visual, source: Source | undefined): Control {
    if (!isDeck(struct)) return controls;
    const deck = struct;
    return (spec, change) => (spec.path.length === 1 && typeEqual(spec.type, STATUSES)
        ? <DeckStatuses visual={visual} deck={deck} source={source} onChange={change} />
        : controls(spec, change));
}
