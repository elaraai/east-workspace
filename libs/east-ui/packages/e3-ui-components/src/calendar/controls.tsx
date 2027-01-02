/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Shared forms for the explicit actions and the inspector's schedule section. */
import { useCallback, useMemo, useState } from "react";
import { Box, Button } from "@chakra-ui/react";
import { DateTimeType, OptionType, StringType, StructType, none, some, type ValueTypeOf } from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui";
import { FieldForm, SliceEditPopover, fieldFormMessages, useFormatters, type FieldFormWords } from "@elaraai/east-ui-components";
import { initialPlacement, type CalendarCommands, type CalendarPlacement, type CalendarSource } from "./actions.js";
import { lowerWord } from "../shared/schedule/words.js";
import { pagedControl, useCalendarChooser } from "./chooser.js";
import { parseResourceKey, resourceChoices, resourceKey, type CalendarItem, type CalendarStyles, type CalendarValue } from "./model.js";

/** Each resource kind's rows the rail shows (#1343): what a resource Chooser offers. */
export type CalendarShownResources = CalendarValue["resources"];

const PlacementFormType = StructType({ start: DateTimeType, end: DateTimeType, resource: OptionType(StringType) });
type PlacementForm = ValueTypeOf<typeof PlacementFormType>;
const SPECS = Fields.specs(PlacementFormType, { resource: Fields.reference({ of: "resources" }) }).map(spec => ({ ...spec, label: spec.path[0] === "start" ? "Start (UTC)" : spec.path[0] === "end" ? "End (UTC)" : spec.label }));

function formOf(at: CalendarPlacement): PlacementForm {
    return { start: at.start, end: at.end, resource: at.resource.type === "some" ? some(resourceKey(at.resource.value)) : none };
}
function placementOf(form: PlacementForm): CalendarPlacement | undefined {
    if (form.resource.type === "none") return { ...form, resource: none };
    const parsed = parseResourceKey(form.resource.value);
    return parsed.success ? { ...form, resource: some(parsed.value) } : undefined;
}
/**
 * The words a Calendar's forms say in the app's own (#1516): a reference field's choice of none in its word for no
 * resource — `Nobody` where the app says so — as its rows and its Choosers say it.
 *
 * @param value - The Calendar
 * @returns The forms' words
 */
export function useCalendarFieldWords(value: CalendarValue): FieldFormWords {
    const format = useFormatters();
    const unassigned = value.vocabulary.unassigned;
    return useMemo(() => ({ ...format, m: { ...fieldFormMessages, unassigned: () => unassigned } }), [format, unassigned]);
}
/** Whether a placement form's field is its resource. */
const isResource = (spec: FieldSpecValue) => spec.path[0] === "resource";

/**
 * The placement form is one shared FieldForm in both the inspector and popovers. Its resource Chooser offers the
 * rows the rail shows, and the placement's own resource whatever the rail hides (#1343) — or, for a kind placed on the
 * paged resource kind, searches that kind by key (#1424, `chooser.tsx`). A placement the event refuses (`onChange`
 * saying why) goes back to the one it holds, the reason under the field changed.
 */
export function PlacementFields({ source, value, shown, placement, onChange, readOnly = false }: {
    source: CalendarSource; value: CalendarValue; shown: CalendarShownResources; placement: CalendarPlacement; onChange: (at: CalendarPlacement) => string | void; readOnly?: boolean;
}) {
    const form = formOf(placement);
    const own = placement.resource;
    // Its resource in the app's word for one (#1516; review of #1481, finding 5): `Station`, as the layout calls them `Stations`.
    const resourceWord = value.vocabulary.resources.one;
    const specs = useMemo(() => SPECS.map(spec => (isResource(spec) ? { ...spec, label: resourceWord } : spec)), [resourceWord]);
    const words = useCalendarFieldWords(value);
    const options = useMemo(() => ({ resources: resourceChoices(value.resources, shown, own.type === "some" ? [own.value] : [])
        .filter(kind => source.kind.takes.includes(kind.key)).flatMap(kind => kind.rows.map(row => ({ key: resourceKey({ kind: kind.key, key: row.key }), label: `${row.label} · ${kind.name}` }))) }),
    [value.resources, shown, own, source.kind.takes]);
    // A kind placed on the paged resource kind chooses its resource by key, through the kind's own paged read (#1424).
    const chooser = useCalendarChooser();
    const paged = chooser !== undefined && source.kind.takes.includes(chooser.paged.kind) ? chooser : undefined;
    const chosen = own.type === "some" && paged !== undefined && own.value.kind === paged.paged.kind ? own.value.key : undefined;
    // A resource picked is the field's own edit, so one the event refuses is said under it.
    const renderControl = useCallback((spec: FieldSpecValue, change: (next: unknown) => void) => pagedControl(paged, spec, isResource, chosen, key => {
        if (paged !== undefined) change(resourceKey({ kind: paged.paged.kind, key }));
    }, readOnly), [paged, chosen, readOnly]);
    return <FieldForm specs={specs} words={words} readOnly={readOnly} value={form} options={options} renderControl={paged === undefined ? undefined : renderControl} onChange={(path, next) => {
        let changed = { ...form, [path[0]!]: next };
        if (path[0] === "start" && next instanceof Date) changed = { ...changed, end: new Date(next.getTime() + form.end.getTime() - form.start.getTime()) };
        if (path[0] === "end" && next instanceof Date && next <= changed.start) changed = { ...changed, end: new Date(next.getTime() + 86_400_000) };
        const at = placementOf(changed);
        return at === undefined ? undefined : onChange(at);
    }} />;
}
/** An anchored action uses the same Schedule command as a desktop drop. */
export function PlacementAction({ label, source, value, shown, day, commands, styles, held = false, title }: {
    label: string; source: CalendarSource; value: CalendarValue; shown: CalendarShownResources; day: Date; commands: CalendarCommands; styles: CalendarStyles;
    /** Its card is retained — its tab's source read again (#1398, CL8): off until it lands. */
    held?: boolean;
    /** Optional disabled reason tooltip (e.g. lock reason). */
    title?: string | undefined;
}) {
    const [open, setOpen] = useState(false);
    const [placement, setPlacement] = useState(() => initialPlacement(source, day));
    const [error, setError] = useState<string>();
    const changeOpen = (next: boolean) => {
        if (next) { setPlacement(initialPlacement(source, day)); setError(undefined); }
        setOpen(next);
    };
    return <SliceEditPopover open={open} onOpenChange={changeOpen} label={`${label} · ${"template" in source ? source.template.name : source.item.title}`}
        trigger={<Button size="xs" variant="outline" data-calendar-action={label.toLowerCase()} disabled={held || !commands.editing.available(source.kind.key)} title={title}>{label}</Button>}
        footActions={<><Button size="xs" variant="outline" onClick={() => changeOpen(false)}>Cancel</Button><Button size="xs" variant="outline" onClick={() => {
            const refused = commands.place(source, placement, label === "Resize" ? "resize" : "typed");
            setError(refused); if (refused === undefined) setOpen(false);
        }}>{label}</Button></>}>
        <PlacementFields source={source} value={value} shown={shown} placement={placement} onChange={setPlacement} />
        {error !== undefined && <Box role="alert" css={styles.error}>{error}</Box>}
    </SliceEditPopover>;
}
/** Mutations are explicit and visible in cards and in the inspector. */
export function EventActions({ item, value, shown, commands, day, styles, colored = false }: {
    item: CalendarItem; value: CalendarValue; shown: CalendarShownResources; commands: CalendarCommands; day: Date; styles: CalendarStyles;
    /** Whether they stand on a card wearing its colour (east-workspace#2172): each button has a ground of its own, so keeps its own ink. */
    colored?: boolean;
}) {
    const kind = value.events.find(kind => kind.key === item.kind)!;
    const [error, setError] = useState<string>();
    const lockedReason = commands.editing.externalLock(kind.key, item.key, item.locked);
    const disabled = !commands.editing.available(kind.key) || lockedReason !== undefined;
    return <>
        <Box css={styles.actions} data-calendar-event-actions="" data-item-ground={colored ? "" : undefined}>
            <PlacementAction label={item.start.type === "none" ? "Schedule" : "Move"} source={{ kind, item }} value={value} shown={shown} day={day} commands={commands} styles={styles} held={lockedReason !== undefined} title={lockedReason} />
            {item.start.type === "some" && <PlacementAction label="Resize" source={{ kind, item }} value={value} shown={shown} day={day} commands={commands} styles={styles} held={lockedReason !== undefined} title={lockedReason} />}
            <Button size="xs" variant="outline" data-calendar-action="duplicate" disabled={disabled} title={lockedReason} onClick={() => setError(commands.duplicate([item]))}>Duplicate</Button>
            <Button size="xs" variant="outline" data-calendar-action="delete" disabled={disabled} title={lockedReason} onClick={() => commands.remove([item])}>Delete</Button>
            {kind.backlog && item.start.type === "some" && <Button size="xs" variant="outline" data-calendar-action="unschedule" disabled={disabled} title={lockedReason} onClick={() => setError(commands.unschedule([item]))}>Return to {lowerWord(value.vocabulary.backlog)}</Button>}
        </Box>
        {error !== undefined && <Box role="alert" css={styles.error}>{error}</Box>}
    </>;
}
