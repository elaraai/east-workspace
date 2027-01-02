/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `StudioWells` — a visual's wells in its Configure tab (#1672, EDT-2 to
 * EDT-7, MOD-5, MOD-6), drawn from its kind's declaration: one well a field of
 * the kind's struct, in order, a single well holding one pill, a list well
 * several and a slot to add another. A pill is what the visual reads there,
 * as the spec's editor draws it: its field's kind, its name, what it is set
 * to beyond its aggregate in a note (`goal 450k`, `top 2 + Other`), a value's
 * aggregate or a date's bucket on a chip, and its remove. Its name and what
 * it is set to are one button, which opens its settings in place, under the
 * pill, in the pane (#1961): a value's (EDT-6), a combo series'
 * (`series-menu.tsx`) or a group's (EDT-7). One pill's settings are open at a
 * time, whatever its well; the pill's edge turns the brand's while they are.
 * The button is a disclosure: a click, Enter or Space opens or closes them,
 * the focus staying on it; Esc in them, or on the pill's own row, closes them
 * and gives the button the focus — a short pick's Esc, or the ratio's
 * chooser's, stays theirs. ⌥↑ and ⌥↓ take them along with their pill;
 * removing it, a drag in its well, a change of kind or another visual
 * selected closes them. Opening and closing them is no edit.
 *
 * A field reaches a well three ways, each the same edit (EDT-3): dragged from
 * the source's Fields list onto it — a single well's pill replaced, a list
 * well's appended, or put where it is dropped among them (EDT-5) — its empty
 * place saying so while the drag rests over it; chosen from its slot's
 * chooser; or chosen in place of a pill's field — by a single well's pill's
 * kind mark, or a list of fields' pill's name. A field placed takes its
 * defaults (MOD-6, East's `placedPill`). A
 * well takes only the kinds of field it accepts (EDT-4): a drag over one that
 * does not is refused, saying why, and its chooser offers such a field
 * refused. A list well's pill moves by its kind's mark, its grip, or ⌥↑ and
 * ⌥↓ on it. A pill whose field the source does not have is marked, and its
 * well says which (MOD-5). A series pill that, or some of whose split values,
 * drew no point says so in its note (#1959).
 *
 * Every edit is the visual's view written whole — one gesture of the canvas —
 * through the wells' model in e3-ui (`placedInWell`, `movedInWell`,
 * `removedFromWell`, `replacedInWell`).
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { Box, chakra, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { faArrowDown, faChevronDown, faCircleExclamation, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor, variant, type ValueTypeOf } from "@elaraai/east";
import {
    StudioVisualType, fieldFits, movedInWell, pillFields, placedInWell, removedFromWell, replacedInWell, wellMost, wellPills,
    type StudioKindEditor, type StudioPill, type StudioWell,
} from "@elaraai/e3-ui/internal";
import {
    Pill, SliceEditPopover, useDragEventChip, useDragTarget, useDropCell, useFormatters,
    type CellCoord, type DragEventValue, type DragPayload,
} from "@elaraai/east-ui-components";
import { Chooser, type ChooserOption, type ChooserSection } from "@elaraai/east-ui-components/internal";

import { Tip } from "../shared/tip.js";
import { useStudioMessages, type StudioMessages } from "./messages.js";
import { GroupMenu, ValueMenu, aggregateWords, groupWords, type PillGroup, type PillValue } from "./pill-menus.js";
import { SeriesSettings, type PillSeries } from "./series-menu.js";
import { studioEast } from "./studio-east.js";
import { kindIcon } from "./fields-list.js";
import { fieldLabel, valueName, type VisualSource } from "./visual/values.js";

type Styles = Record<string, SystemStyleObject>;

/** What a visual draws. */
type View = ValueTypeOf<typeof StudioVisualType>["view"];
/** A source's field. */
type Field = VisualSource["fields"][number];

const stringEqual = equalFor(StringType);
const NO_FIELDS: readonly Field[] = [];
/** A drop cell's slot past a well's pills: a list well's end, a single well's one place. */
const END = "end";

/** The ids the wells' drags go by: the wells' own surface, and the Fields list's library it takes fields from. */
export interface WellsDnd {
    /** The wells' surface. */
    readonly wells: string;
    /** The Fields list's library. */
    readonly fields: string;
}

/** Props of {@link StudioWells}. */
export interface StudioWellsProps {
    /** What the visual draws. */
    view: View;
    /** Its kind's editor. */
    editor: StudioKindEditor;
    /** Its source, as the surface lists it; `undefined` for one it does not list. */
    source: VisualSource | undefined;
    /** Its source's key: what an unlisted source is called. */
    sourceKey: string;
    /** The parts an edit changed from what is saved (`changedParts`): a well among them is tinted (EDT-10). */
    changed: ReadonlySet<string>;
    /** The ids its drags go by. */
    dnd: WellsDnd;
    /** Told the view as an edit leaves it. */
    onView: (view: View) => void;
    /** Series that drew nothing, by index in the series well. */
    undrawn?: ReadonlyMap<number, readonly string[]> | undefined;
}

/** The pill whose settings are open: its well, its place in it, and the kind the wells were of. */
interface OpenPill {
    readonly kind: string;
    readonly well: string;
    readonly at: number;
}

/** A pill's index from a drop cell's slot: none past its pills. */
function slotIndex(slot: string): number | undefined {
    return stringEqual(slot, END) ? undefined : Number(slot);
}

/**
 * The visual's wells — see the module docs.
 *
 * @param props - The view, its kind's editor, its source, what changed, its drags' ids, where an edit goes, and the series that drew nothing
 * @returns The wells
 */
/** Preserves applicable pill settings when replacing a pill's field in place (#1963). */
function preserveValue(current: PillValue, placed: PillValue, field: Field, east: ReturnType<typeof studioEast>): PillValue {
    const offered = east.fieldMeasures(field);
    const cur = current.measure;
    const measure = cur.type === "ratio" && field.kind.type === "number" && !stringEqual(cur.value.per, field.id)
        ? variant("ratio", { of: field.id, per: cur.value.per })
        : offered.find((m) => stringEqual(m.type, cur.type)) ?? placed.measure;
    return {
        ...placed,
        measure,
        period: current.period,
        goal: current.goal,
        better: current.better,
        format: current.format,
        label: current.label,
    };
}

/** Preserves applicable pill settings across a field swap via "Change {name}" (#1963). */
function swappedPill(
    current: StudioPill | undefined,
    placed: StudioPill,
    field: Field,
    prevField: Field | undefined,
    east: ReturnType<typeof studioEast>,
): StudioPill {
    if (current === undefined || current.type !== placed.type) return placed;
    switch (placed.type) {
        case "group": {
            if (current.type !== "group") return placed;
            const sameDate = field.kind.type === "date" && prevField?.kind.type === "date";
            const bucket = sameDate && current.value.bucket.type === "some" ? current.value.bucket : placed.value.bucket;
            const keepSort = current.value.sort.type !== "natural" || field.kind.type === "date" || field.kind.type === "number";
            return variant("group", {
                ...placed.value,
                bucket,
                sort: keepSort ? current.value.sort : placed.value.sort,
                top: current.value.top,
            });
        }
        case "value":
            return current.type === "value" ? variant("value", preserveValue(current.value, placed.value, field, east)) : placed;
        case "series":
            return current.type === "series"
                ? variant("series", { ...current.value, value: preserveValue(current.value.value, placed.value.value, field, east) })
                : placed;
        case "field":
            return placed;
    }
}

export function StudioWells({ view, editor, source, sourceKey, changed, dnd, onView, undrawn }: StudioWellsProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const east = studioEast();
    const fields = source?.fields ?? NO_FIELDS;
    // Remember a removed date group's bucket so re-adding the same date field restores it (#1963).
    const removedBuckets = useRef(new Map<string, PillGroup["bucket"]>());
    const rememberRemoved = useCallback((held: StudioWell, pill: StudioPill) => {
        if (pill.type === "group" && pill.value.bucket.type === "some") {
            removedBuckets.current.set(`${held.field}:${pill.value.field}`, pill.value.bucket);
        }
    }, []);
    // The pill whose settings are open — one, whatever its well — while the wells are of the kind it was opened in.
    const [opened, setOpened] = useState<OpenPill | undefined>(undefined);
    const open = opened !== undefined && stringEqual(opened.kind, editor.kind.type) ? opened : undefined;
    const openIn = useCallback((well: string, at: number | undefined) => {
        setOpened(at === undefined ? undefined : { kind: editor.kind.type, well, at });
    }, [editor.kind.type]);
    // A field placed in a well: its pill, made with its defaults (MOD-6), restoring a remembered date bucket if re-added, where it lands.
    const place = useCallback((held: StudioWell, id: string, at?: number) => {
        const field = fields.find((f) => stringEqual(f.id, id));
        if (field === undefined || !fieldFits(held, field)) return false;
        let pill = east.placedPill(held, field);
        if (pill.type === "group" && field.kind.type === "date") {
            const remembered = removedBuckets.current.get(`${held.field}:${field.id}`);
            if (remembered !== undefined) pill = variant("group", { ...pill.value, bucket: remembered });
        }
        const next = placedInWell(view, held, pill, at);
        if (next === undefined) return false;
        onView(next);
        return true;
    }, [fields, view, east, onView]);
    // A pill's field changed: swaps the field in place while keeping settings that still apply (#1963).
    const replace = useCallback((held: StudioWell, at: number, id: string) => {
        const field = fields.find((f) => stringEqual(f.id, id));
        if (field === undefined || !fieldFits(held, field)) return;
        const current = wellPills(view, held)[at];
        const prevId = current === undefined ? undefined : pillFields(current)[0];
        const prevField = prevId === undefined ? undefined : fields.find((f) => stringEqual(f.id, prevId));
        const nextPill = swappedPill(current, east.placedPill(held, field), field, prevField, east);
        onView(replacedInWell(view, held, at, nextPill));
    }, [fields, view, east, onView]);
    // What the wells take: a field from the Fields list, and a list well's pill along its own list. A drag in the well
    // a pill's settings are open in closes them.
    const onDrag = useCallback((event: DragEventValue) => {
        if (event.type === "add") {
            const into = event.value.into;
            const held = editor.wells.find((w) => stringEqual(w.field, into.row));
            const placed = held !== undefined && place(held, event.value.from.key, slotIndex(into.slot));
            if (placed) setOpened((was) => (was !== undefined && stringEqual(was.well, into.row) ? undefined : was));
            return placed;
        }
        if (event.type === "move") {
            const { from, to } = event.value;
            const held = editor.wells.find((w) => stringEqual(w.field, from.row));
            if (held === undefined || !stringEqual(from.row, to.row)) return false;
            const last = wellPills(view, held).length - 1;
            const next = movedInWell(view, held, Number(from.slot), slotIndex(to.slot) ?? last);
            setOpened((was) => (was !== undefined && stringEqual(was.well, from.row) ? undefined : was));
            onView(next);
            return true;
        }
        return false;
    }, [editor, place, view, onView]);
    const target = useMemo(() => ({ id: dnd.wells, sources: [dnd.fields], kinds: { add: true, move: true }, onDrag }), [dnd, onDrag]);
    useDragTarget(target);
    return (
        <Box css={styles.wells} data-configure="wells" role="group" aria-label={m.wells()}>
            {editor.wells.map((held) => (
                <Well key={held.field} held={held} editor={editor} view={view} fields={fields} source={source} sourceKey={sourceKey}
                    changed={changed.has(held.field)} dnd={dnd} onView={onView} place={place} replace={replace} onRememberRemoved={rememberRemoved}
                    undrawn={held.holds.type === "series" ? undrawn : undefined}
                    open={open !== undefined && stringEqual(open.well, held.field) ? open.at : undefined} onOpen={openIn} />
            ))}
        </Box>
    );
}

/** Props of {@link Well}. */
interface WellProps {
    held: StudioWell;
    editor: StudioKindEditor;
    view: View;
    fields: readonly Field[];
    source: VisualSource | undefined;
    sourceKey: string;
    changed: boolean;
    dnd: WellsDnd;
    onView: (view: View) => void;
    place: (held: StudioWell, id: string, at?: number) => boolean;
    replace: (held: StudioWell, at: number, id: string) => void;
    onRememberRemoved: (held: StudioWell, pill: StudioPill) => void;
    /** A series well's series that drew nothing, by index; `undefined` for any other well. */
    undrawn: ReadonlyMap<number, readonly string[]> | undefined;
    /** The place of its pill whose settings are open; `undefined` where none of its pills' are. */
    open: number | undefined;
    /** Opens a pill's settings, by its well and its place — closing any other's — or, given no place, closes them. */
    onOpen: (well: string, at: number | undefined) => void;
}

/** The words a field is called by: its source's label, else its id. */
function labelOf(source: VisualSource | undefined, id: string): string {
    return source === undefined ? id : fieldLabel(source, id);
}

/** Whether a drop on a well would take what it brings — a field it accepts, while there is room for it; or its own pill, moved along it. */
function takes(held: StudioWell, view: View, fields: readonly Field[], candidate: DragEventValue): boolean {
    if (candidate.type === "move") return stringEqual(candidate.value.from.row, held.field);
    if (candidate.type !== "add") return false;
    const field = fields.find((f) => stringEqual(f.id, candidate.value.from.key));
    if (field === undefined || !fieldFits(held, field)) return false;
    const most = wellMost(view, held);
    return !held.list || most === undefined || wellPills(view, held).length < most;
}

/** What a drag says over a well: where a field goes, or why the well does not take it. */
function captionOf(held: StudioWell, view: View, fields: readonly Field[], source: VisualSource | undefined, payload: DragPayload, allowed: boolean, m: StudioMessages): string | undefined {
    if (payload.kind !== "item") return undefined;
    const field = labelOf(source, payload.from.key);
    if (allowed) return m.dropInto({ field, well: held.label });
    const fits = fields.some((f) => stringEqual(f.id, payload.from.key) && fieldFits(held, f));
    return fits ? m.wellFull({ well: held.label }) : m.dropRefused({ field, well: held.label });
}

/** Whether a pill is a band series whose High field is not set (#1873). */
function needsHigh(pill: StudioPill): boolean {
    return pill.type === "series" && pill.value.mark.type === "band" && pill.value.high.type === "none";
}

/** One well: its label, its pills and its slot, and what it says under them. */
function Well({ held, editor, view, fields, source, sourceKey, changed, dnd, onView, place, replace, onRememberRemoved, undrawn, open, onOpen }: WellProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const labelId = useId();
    const pills = wellPills(view, held);
    const most = wellMost(view, held);
    const room = held.list ? most === undefined || pills.length < most : pills.length === 0;
    const coord = useMemo((): CellCoord => ({ surface: dnd.wells, row: held.field, slot: END }), [dnd.wells, held.field]);
    // The field a drag rests over the well with, which it takes: its empty place says so.
    const [over, setOver] = useState<string | undefined>(undefined);
    const cell = useDropCell(coord, false, (candidate) => takes(held, view, fields, candidate), undefined, {
        name: () => held.label,
        caption: (_at, payload, allowed) => captionOf(held, view, fields, source, payload, allowed, m),
        onHover: (_x, _y, payload) => setOver(payload.kind === "item" ? labelOf(source, payload.from.key) : undefined),
        onLeave: () => setOver(undefined),
    });
    // Each pill is drawn in its place, so an edit in its settings keeps them open; a pill moved by the keyboard takes the
    // focus with it — its grip, in the place it moved to, has it once the well draws again — and its settings, open, too.
    // When picking a field fills the last slot (e.g. a single well), focus lands on the newly placed pill so it never drops to document.
    const wellSlotsEl = useRef<HTMLDivElement | null>(null);
    const grips = useRef(new Map<number, HTMLElement>());
    const focusAt = useRef<number | undefined>(undefined);
    const focusPlaced = useRef<number | undefined>(undefined);
    useEffect(() => {
        const at = focusAt.current;
        if (at !== undefined) {
            focusAt.current = undefined;
            grips.current.get(at)?.focus();
            return;
        }
        const placed = focusPlaced.current;
        if (placed === undefined) return;
        const pillEl = wellSlotsEl.current?.querySelector<HTMLElement>(`[data-well-pill="${placed}"]`);
        if (pillEl === null || pillEl === undefined) return;
        focusPlaced.current = undefined;
        const target = pillEl.querySelector<HTMLElement>("[data-pill-open], [data-pill-field], button");
        if (target === null) return;
        target.focus({ preventScroll: true });
        requestAnimationFrame(() => {
            if (target.isConnected && (document.activeElement === null || document.activeElement === document.body)) {
                target.focus({ preventScroll: true });
            }
        });
    });
    const setSlotsRef = useCallback((el: HTMLDivElement | null) => {
        wellSlotsEl.current = el;
        cell(el);
    }, [cell]);
    const moved = useCallback((from: number, to: number) => {
        focusAt.current = to;
        if (open === from) onOpen(held.field, to);
        else if (open === to) onOpen(held.field, from);
    }, [open, onOpen, held.field]);
    // A pill removed: remember any date bucket before closing its settings; an open pill after it moves up one.
    const removed = useCallback((at: number) => {
        const pill = pills[at];
        if (pill !== undefined) onRememberRemoved(held, pill);
        if (open === undefined || open < at) return;
        onOpen(held.field, open === at ? undefined : open - 1);
    }, [pills, onRememberRemoved, held, open, onOpen]);
    const gripAt = useCallback((at: number, el: HTMLElement | null) => {
        if (el === null) grips.current.delete(at);
        else grips.current.set(at, el);
    }, []);
    // What it says under its pills: a field its source does not have (MOD-5), a band without High (#1873), else a list held to one by it (CHT-2).
    const ids = useMemo(() => new Set(fields.map((f) => f.id)), [fields]);
    const missing = pills.flatMap((pill) => pillFields(pill)).find((id) => !ids.has(id));
    const incompleteBand = pills.find(needsHigh);
    const holder = editor.wells.find((other) => other.list && other.one.type === "some" && stringEqual(other.one.value, held.field));
    const first = holder !== undefined && pills.length > 0 && wellPills(view, holder).length > 1;
    return (
        <Box css={styles.well} data-well={held.field} data-changed={changed ? held.field : undefined}>
            <Box as="span" css={styles.lbl} id={labelId}>{held.label}</Box>
            <Box ref={setSlotsRef} css={styles.wellSlots} role="list" aria-labelledby={labelId}>
                {pills.map((pill, at) => (
                    <WellPill key={at} held={held} pill={pill} at={at} count={pills.length} view={view} fields={fields} source={source}
                        dnd={dnd} onView={onView} replace={replace} onMoved={moved} onRemoved={removed} gripAt={gripAt} noValues={undrawn?.get(at)}
                        open={open === at} onOpen={(next) => onOpen(held.field, next ? at : undefined)} />
                ))}
                {room && (
                    <Box role="listitem">
                        <FieldChooser held={held} fields={fields} label={held.label} onPick={(id) => {
                            const nextCount = pills.length + 1;
                            const fillsLast = !held.list || (most !== undefined && nextCount >= most);
                            if (place(held, id) && fillsLast) focusPlaced.current = held.list ? pills.length : 0;
                        }} trigger={(
                            <chakra.button type="button" css={styles.wellSlot} data-well-add={held.field} data-drop={over === undefined ? undefined : ""}>
                                <FontAwesomeIcon icon={over === undefined ? faPlus : faArrowDown} />
                                {over === undefined ? m.addToWell({ value: held.holds.type === "value" || held.holds.type === "series" }) : m.dropOn({ field: over, well: held.label })}
                            </chakra.button>
                        )} />
                    </Box>
                )}
            </Box>
            {missing !== undefined ? (
                <Box as="span" css={styles.wellError} role="alert" data-well-missing={missing}>
                    {m.wellMissing({ source: source?.name ?? sourceKey, field: missing })}
                </Box>
            ) : incompleteBand !== undefined ? (
                <Box as="span" css={styles.wellError} role="alert" data-well-needs-high="">
                    {m.wellNeedsHigh({ name: pillName(incompleteBand, source, m) })}
                </Box>
            ) : first ? (
                <Box as="span" css={styles.wellHelp}>{m.wellTakesFirst({ well: held.label })}</Box>
            ) : null}
        </Box>
    );
}

/** Props of {@link WellPill}. */
interface WellPillProps {
    held: StudioWell;
    pill: StudioPill;
    at: number;
    count: number;
    view: View;
    fields: readonly Field[];
    source: VisualSource | undefined;
    dnd: WellsDnd;
    onView: (view: View) => void;
    replace: (held: StudioWell, at: number, id: string) => void;
    /** Told where a pill the keyboard moved goes, from where, before the move is made. */
    onMoved: (from: number, to: number) => void;
    /** Told a pill's place as it is removed, before the removal is made. */
    onRemoved: (at: number) => void;
    /** Told a pill's grip, by its place. */
    gripAt: (at: number, el: HTMLElement | null) => void;
    /** A series pill that drew nothing: `[]` where none of it drew, else its split values that drew none; `undefined` where it drew whole. */
    noValues: readonly string[] | undefined;
    /** Whether its settings are open under it. */
    open: boolean;
    /** Opens or closes its settings. */
    onOpen: (open: boolean) => void;
}

/**
 * One pill of a well: its field's kind — a list well's grip, a single well's chooser of another field — its name and
 * what it is set to, which open its settings under it, and its remove; then, while open, its settings.
 */
function WellPill({ held, pill, at, count, view, fields, source, dnd, onView, replace, onMoved, onRemoved, gripAt, noValues, open, onOpen }: WellPillProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const words = useFormatters();
    const name = pillName(pill, source, m);
    const ids = useMemo(() => new Set(fields.map((f) => f.id)), [fields]);
    const missing = pillFields(pill).some((id) => !ids.has(id));
    const incomplete = needsHigh(pill);
    const coord = useMemo((): CellCoord => ({ surface: dnd.wells, row: held.field, slot: String(at) }), [dnd.wells, held.field, at]);
    const cell = useDropCell(coord, false, (candidate) => takes(held, view, fields, candidate), undefined, {
        name: () => held.label,
        caption: (_at, payload, allowed) => captionOf(held, view, fields, source, payload, allowed, m),
    });
    const from = useMemo((): Required<CellCoord> | null => (held.list ? { ...coord, event: `${held.field}.${at}` } : null), [held.list, held.field, coord, at]);
    const ghost = useMemo(() => <Pill size="sm">{name}</Pill>, [name]);
    const grip = useDragEventChip(from, ghost, false, name);
    // ⌥↑ and ⌥↓ move a list well's pill along it (EDT-5).
    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (!held.list || !event.altKey) return false;
        const to = event.key === "ArrowUp" ? at - 1 : event.key === "ArrowDown" ? at + 1 : undefined;
        if (to === undefined || to < 0 || to >= count) return false;
        event.preventDefault();
        onMoved(at, to);
        onView(movedInWell(view, held, at, to));
        return true;
    };
    // The grip's element: the drag's, and the well's, which gives it the keyboard back after a move.
    const gripRef = useCallback((el: HTMLElement | null) => {
        grip?.ref(el);
        gripAt(at, el);
    }, [grip, gripAt, at]);
    const edit = (next: StudioPill) => onView(replacedInWell(view, held, at, next));
    const field = pillFields(pill)[0];
    const listed = field === undefined ? undefined : fields.find((f) => stringEqual(f.id, field));
    // Its settings, where it has any: a value's, a series' or a group's — drawn under it while open.
    const areaId = useId();
    const opener = useRef<HTMLButtonElement | null>(null);
    const settings: ReactNode = pill.type === "value" && source !== undefined
        ? <ValueMenu value={pill.value} source={source} onChange={(value: PillValue) => edit(variant("value", value))} />
        : pill.type === "series" && source !== undefined
            ? <SeriesSettings series={pill.value} source={source} onChange={(series: PillSeries) => edit(variant("series", series))} />
            : pill.type === "group" ? <GroupMenu group={pill.value} field={listed} onChange={(group: PillGroup) => edit(variant("group", group))} /> : undefined;
    // Its kind's mark: the danger's for a field its source lacks or a band missing High; a list well's pill moves by it.
    const mark = <FontAwesomeIcon icon={missing || incomplete || listed === undefined ? faCircleExclamation : ["fas", kindIcon(listed) as IconName]} />;
    const note = pillNote(pill, source, words, m, noValues, view.type !== "list" && view.type !== "deck");
    const chip = pillChip(pill, listed, source, m);
    const stacked = note !== undefined;
    const chipEl = chip !== undefined && (
        <Box as="span" css={styles.pillAgg} data-pill-chip="" title={chip}>
            <Box as="span" css={styles.pillAggText}>{chip}</Box>
            <FontAwesomeIcon icon={faChevronDown} />
        </Box>
    );
    // What the button holds: one line when there is no note (name + chip), or
    // multi-row when a note is present (full name across the top, then chip +
    // wrapping note below) so neither the name nor the chip overflows the pill.
    const face = stacked ? (
        <>
            <Box as="span" css={styles.pillHead}>
                <Box as="span" css={styles.pillName} data-pill-name="" title={name}>{name}</Box>
            </Box>
            <Box as="span" css={styles.pillFoot}>
                {chipEl}
                <Box as="span" css={styles.pillNote} data-pill-meta="">{note}</Box>
            </Box>
        </>
    ) : (
        <>
            <Box as="span" css={styles.pillName} data-pill-name="" title={name}>{name}</Box>
            {chipEl}
        </>
    );
    // Closing its settings, from in them or from its own row, gives its button the keyboard.
    const close = () => {
        onOpen(false);
        opener.current?.focus();
    };
    // Esc on its row — its button, its remove — while its settings are open closes them, as Esc in them does; a chooser of
    // another field's Esc, portalled, stays the chooser's.
    const onRowKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (!open || event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        close();
    };
    return (
        <Box css={styles.pillItem} role="listitem" data-escape-layer={open ? "" : undefined} onKeyDown={onRowKeyDown}>
            <Box ref={cell} css={styles.pill} data-well-pill={at} data-pill-stacked={stacked ? "" : undefined} data-missing={missing || incomplete ? "" : undefined}
                data-needs-high={incomplete ? "" : undefined} data-open={open ? "" : undefined}>
                {held.list ? (
                    <Tip tip={m.movePill({ label: name })}>
                        <chakra.button type="button" css={styles.pillKind} aria-label={m.movePill({ label: name })} data-pill-grip=""
                            {...grip} ref={gripRef} onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => { if (!onKeyDown(event)) grip?.onKeyDown?.(event); }}>
                            {mark}
                        </chakra.button>
                    </Tip>
                ) : (
                    <FieldChooser held={held} fields={fields} current={field} label={held.label} onPick={(id) => replace(held, at, id)} trigger={(
                        <chakra.button type="button" css={styles.pillKind} aria-label={m.changeField({ label: name })} data-pill-field="" onKeyDown={onKeyDown}>
                            {mark}
                        </chakra.button>
                    )} />
                )}
                {settings !== undefined ? (
                    <chakra.button ref={opener} type="button" css={styles.pillOpen} aria-label={m.editPill({ label: name })} aria-expanded={open}
                        aria-controls={areaId} data-pill-open="" onClick={() => onOpen(!open)} onKeyDown={onKeyDown}>
                        {face}
                    </chakra.button>
                ) : held.list ? (
                    <FieldChooser held={held} fields={fields} current={field} label={held.label} onPick={(id) => replace(held, at, id)} trigger={(
                        <chakra.button type="button" css={styles.pillOpen} aria-label={m.changeField({ label: name })} data-pill-open="" onKeyDown={onKeyDown}>
                            {face}
                        </chakra.button>
                    )} />
                ) : <Box css={styles.pillOpen} data-pill-face="">{face}</Box>}
                {!(!held.list && !held.optional && held.holds.type === "value" && pill.type === "value" && pill.value.measure.type === "count") && (() => {
                    const removeLabel = !held.list && !held.optional && held.holds.type === "value"
                        ? m.resetToCount({ well: held.label })
                        : m.removeFromWell({ label: name, well: held.label });
                    return (
                        <Tip tip={removeLabel}>
                            <chakra.button type="button" css={styles.pillRemove} aria-label={removeLabel} data-pill-remove=""
                                onClick={() => {
                                    onRemoved(at);
                                    onView(removedFromWell(view, held, at));
                                }}>
                                <FontAwesomeIcon icon={faXmark} />
                            </chakra.button>
                        </Tip>
                    );
                })()}
            </Box>
            {open && settings !== undefined && (
                <PillArea id={areaId} name={name} type={pill.type} onClose={close}>
                    {settings}
                </PillArea>
            )}
        </Box>
    );
}

/**
 * A pill's settings, open under it in the pane (#1961): no edge of their own, a start rule tying them to their pill.
 * Esc in them — one no pick or chooser inside took first, and not a portalled popover's, whose keys React carries
 * through here — closes them; they mark themselves an Esc layer and take the key, so neither the pane over the canvas
 * nor a phone's drawer closes first.
 */
function PillArea({ id, name, type, onClose, children }: { id: string; name: string; type: StudioPill["type"]; onClose: () => void; children: ReactNode }) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
    };
    return (
        <Box id={id} css={styles.pillArea} role="group" aria-label={m.pillSettings({ name })} data-pill-area={type}
            data-series-area={type === "series" ? "" : undefined} data-escape-layer="" onKeyDown={onKeyDown}>
            {children}
        </Box>
    );
}

/** What a pill is called: a value or series by its value's name, a group or a field by its field's label. */
function pillName(pill: StudioPill, source: VisualSource | undefined, m: StudioMessages): string {
    switch (pill.type) {
        case "value": return source === undefined ? pillFields(pill).join(" / ") : valueName(pill.value, source, m);
        case "series": return source === undefined ? pillFields(pill).join(" / ") : valueName(pill.value.value, source, m);
        case "group": return labelOf(source, pill.value.field);
        case "field": return labelOf(source, pill.value);
    }
}

/**
 * What a pill is set to beyond its chip, after its name: a series' right axis,
 * dash, split, missing-high mark and what of it drew nothing (#1959); a value's
 * goal and period other than the page's — `goal 450k · year ago`; a group's
 * first N — `top 2 + Other`.
 */
function pillNote(pill: StudioPill, source: VisualSource | undefined, words: ReturnType<typeof useFormatters>, m: StudioMessages, noValues?: readonly string[], hasOther = true): string | undefined {
    const value = pill.type === "value" ? pill.value : pill.type === "series" ? pill.value.value : undefined;
    const seriesNotes = pill.type === "series" ? [
        ...(pill.value.right ? [m.pillRightAxis()] : []),
        ...((pill.value.mark.type === "line" || pill.value.mark.type === "line_points") && pill.value.style.dash.type === "some" && pill.value.style.dash.value.type !== "solid"
            ? [m.pillDash({ dash: pill.value.style.dash.value.type })] : []),
        ...(pill.value.split.type === "some" ? [m.pillSplitBy({ field: labelOf(source, pill.value.split.value.field) })] : []),
        ...(needsHigh(pill) ? [m.pillNeedsHigh()] : []),
        ...(noValues !== undefined ? [m.pillNoValues({ values: noValues })] : []),
    ] : [];
    const said = value !== undefined ? [
        ...seriesNotes,
        ...(value.goal.type === "some" ? [m.pillGoal({ goal: words.compact(value.goal.value) })] : []),
        ...(value.period.type === "current" ? [] : [m.pillPeriod({ period: value.period.type })]),
    ] : pill.type === "group" ? [
        ...(pill.value.top.type === "some" ? [
            hasOther
                ? m.pillTop({ top: words.number(Number(pill.value.top.value)) })
                : m.pillTopOnly({ top: words.number(Number(pill.value.top.value)) }),
        ] : []),
    ] : [];
    return said.length === 0 ? undefined : said.join(" · ");
}

/** What a pill's chip says: a value's aggregate — `Sum` — a combo series' mark — `Line` — or a date group's bucket — `Month`. */
function pillChip(pill: StudioPill, listed: Field | undefined, source: VisualSource | undefined, m: StudioMessages): string | undefined {
    switch (pill.type) {
        case "value": return aggregateWords(pill.value, source, m);
        case "series": return m.seriesMark({ mark: pill.value.mark.type });
        case "group": return pill.value.bucket.type === "some" ? groupWords(pill.value, listed, m) : undefined;
        case "field": return undefined;
    }
}

/** Props of {@link FieldChooser}. */
interface FieldChooserProps {
    held: StudioWell;
    fields: readonly Field[];
    /** The field the pill holds now, if it is one's. */
    current?: string | undefined;
    label: string;
    trigger: ReactElement;
    onPick: (id: string) => void;
}

/**
 * A well's field chooser — every drag's keyboard path (EDT-3): the source's
 * fields, what a visual groups by then numbers, a field the well does not
 * take refused, saying why.
 */
function FieldChooser({ held, fields, current, label, trigger, onPick }: FieldChooserProps) {
    const m = useStudioMessages();
    const [open, setOpen] = useState(false);
    // Value and series wells primarily take numeric fields, so show Numbers before Dimensions (#1963).
    const numbersFirst = held.holds.type === "value" || held.holds.type === "series";
    const sections = useMemo((): ChooserSection[] => (numbersFirst ? [true, false] : [false, true]).map((numbers) => ({
        label: m.fieldGroup({ numbers }),
        options: fields.filter((f) => (f.kind.type === "number") === numbers).map((f): ChooserOption => {
            const fits = fieldFits(held, f);
            return {
                key: f.id, label: f.label,
                state: current !== undefined && stringEqual(current, f.id) ? "current" : fits ? "enabled" : "refused",
                ...(fits ? {} : { line: m.dropRefused({ field: f.label, well: held.label }) }),
            };
        }),
    })).filter((section) => section.options.length > 0), [fields, held, current, m, numbersFirst]);
    return (
        <SliceEditPopover open={open} onOpenChange={setOpen} label={label} flush trigger={trigger}>
            <Chooser sections={sections} placeholder={m.findField()} onChoose={(id) => {
                setOpen(false);
                if (current === undefined || !stringEqual(current, id)) onPick(id);
            }} />
        </SliceEditPopover>
    );
}
