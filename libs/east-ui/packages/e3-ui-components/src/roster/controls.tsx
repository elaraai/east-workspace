/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Box, Button } from "@chakra-ui/react";
import { DateTimeType, FloatType, IntegerType, OptionType, SortedMap, StringType, StructType, none, parseFor, printFor, some, type ValueTypeOf, type option } from "@elaraai/east";
import { RosterRequirementType } from "@elaraai/e3-ui/internal";
import { Fields } from "@elaraai/east-ui";
import { FieldForm, SliceEditPopover, useFormatters } from "@elaraai/east-ui-components";
import { Chooser, type ChooserSection } from "@elaraai/east-ui-components/internal";
import {
    activityChoices, activityOf, compareString, DAY, groupOf, patternProblem, patternSummary, requirementOf, type Assignment, type Coverage, type Person, type Place, type RosterStyles,
    type RosterValue, type Slot, type Week,
} from "./model.js";
import type { RolesChange, RosterCommands, RosterSource } from "./actions.js";

const parseDay = parseFor(IntegerType);
const printDay = printFor(IntegerType);
/** A group as the place's form keys its choice (#1548): the `Option<String>` printed, so No group stands beside the groups. */
const printGroup = printFor(OptionType(StringType));
const parseGroup = parseFor(OptionType(StringType));
const PlaceForm = StructType({ day: StringType, group: StringType, shift: StringType });
const PLACE_FIELDS = Fields.specs(PlaceForm, { day: Fields.reference({ of: "days" }), group: Fields.reference({ of: "groups" }), shift: Fields.reference({ of: "shifts" }) });
const GroupForm = StructType({ group: StringType });
const GROUP_FIELDS = Fields.specs(GroupForm, { group: Fields.reference({ of: "groups" }) });
const PersonForm = StructType({ person: OptionType(StringType) });
const PERSON_FIELDS = Fields.specs(PersonForm, { person: Fields.reference({ of: "people" }) });
/** What the Roster's own form edits of a duty beside its times: the position held and the activity. */
const DutyForm = StructType({ position: StringType, activity: OptionType(StringType) });
const DUTY_FIELDS = Fields.specs(DutyForm, { position: Fields.reference({ of: "positions" }), activity: Fields.reference({ of: "activities" }) });
/** A duty's own times (§5.5, rule 4). */
const TimesForm = StructType({ start: DateTimeType, end: DateTimeType });
const TIME_FIELDS = Fields.specs(TimesForm, {});
// The hours needed are the targets' own, read from the row, never edited here (#1678).
const TARGET_FIELDS = Fields.specs(RosterRequirementType, { positions: Fields.number({ min: 0n, step: 1n }) }, ["hours", "needed"]);
const Hours = StructType({ hours: FloatType });
const HOUR_FIELDS = Fields.specs(Hours, { hours: Fields.number({ min: 0, step: 0.5, unit: "h" }) });
const AddLine = StructType({ activity: OptionType(StringType), hours: FloatType });
const ADD_FIELDS = Fields.specs(AddLine, { activity: Fields.reference({ of: "activities" }), hours: Fields.number({ min: 0, step: 0.5, unit: "h" }) });

/**
 * The groups a duty can stand in, keyed as the place's form keys them: each group, then No group where the duty kind's
 * group takes none (#1548), in the vocabulary's word.
 */
function groupOptions(value: RosterValue): { key: string; label: string }[] {
    const groups = value.groups.map(g => ({ key: printGroup(some(g.key)), label: g.label }));
    return value.duty.roles.noGroup ? [...groups, { key: printGroup(none), label: value.vocabulary.noGroup }] : groups;
}
/**
 * Shared typed destination form for desktop inspector and narrow actions: the day, the group — or No group, where the
 * duty kind's group takes none (#1548) — and the shift.
 */
export function PlaceFields({ value, start, place, onChange }: { value: RosterValue; start: Date; place: Place; onChange: (next: Place) => void }) {
    const format = useFormatters();
    const options = { days: Array.from({ length: 7 }, (_, day) => ({ key: printDay(BigInt(day)), label: format.weekdayDate(new Date(start.getTime() + day * DAY)) })),
        groups: groupOptions(value), shifts: value.shifts.map(s => ({ key: s.key, label: s.label })) };
    return <FieldForm specs={PLACE_FIELDS} value={{ day: printDay(place.day), group: printGroup(place.group), shift: place.shift }} options={options} onChange={(path, next) => {
        const key = path[0];
        if (key === "day" && typeof next === "string") {
            const parsed = parseDay(next);
            if (parsed.success && parsed.value >= 0n && parsed.value <= 6n) onChange({ day: parsed.value, group: place.group, shift: place.shift });
        } else if (key === "group" && typeof next === "string") {
            const parsed = parseGroup(next);
            if (parsed.success) onChange({ day: place.day, group: parsed.value, shift: place.shift });
        } else if (key === "shift" && typeof next === "string") onChange({ day: place.day, group: place.group, shift: next });
    }} />;
}
/**
 * A duty's group in the inspector, where the duty kind's group takes none (#1548): the groups and No group, a choice
 * moving the duty there on its day and shift. `baseline` is the group as stored, marking a draft's change.
 */
export function GroupField({ value, group, baseline, onChange, readOnly = false }: {
    value: RosterValue; group: option<string>; baseline?: option<string> | undefined; onChange: (next: option<string>) => void; readOnly?: boolean;
}) {
    return <FieldForm specs={GROUP_FIELDS} value={{ group: printGroup(group) }} baseline={baseline === undefined ? undefined : { group: printGroup(baseline) }} readOnly={readOnly}
        options={{ groups: groupOptions(value) }} onChange={(_path, next) => {
            if (typeof next !== "string") return;
            const parsed = parseGroup(next);
            if (parsed.success) onChange(parsed.value);
        }} />;
}
/** What a place action places, and where; `onClose` is told as its popover closes, for a host that mounts it in place (#1406, D9: `Elsewhere…`). */
interface PlaceActionProps { label: string; source?: RosterSource; place: Place; value: RosterValue; start: Date; commands: RosterCommands; styles: RosterStyles; onClose?: (() => void) | undefined }
/**
 * One anchored place action; absent source offers a staff picker. Until it is first pressed it is its trigger alone
 * (#1398, CL9): every day off in the People grid holds one, and a popover mounted for each made each row coming into
 * view slow to draw. Pressed, its popover mounts and opens. While a run of the optimiser holds the week (#1409, R2) the
 * trigger stays in place, inert and saying why; a popover the run finds open closes, and stays closed as the run ends.
 */
export function PlaceAction(props: PlaceActionProps) {
    const [armed, setArmed] = useState(false);
    const dutyLock = props.source?.type === "assignment" ? props.commands.dutyLocked(props.source.key) : undefined;
    const locked = props.commands.locked ?? dutyLock;
    // Its day's, which a published day takes away (#1550).
    const available = props.commands.availableOn(props.place.day);
    useEffect(() => { if (locked !== undefined) setArmed(false); }, [locked]);
    if (!available && locked === undefined) return null;
    if (!armed || locked !== undefined) {
        return <Button size="xs" variant="outline" data-roster-action={props.label.toLowerCase()} disabled={locked !== undefined} title={locked} onClick={() => setArmed(true)}>{props.label}</Button>;
    }
    return <PlacePopover {...props} />;
}
/**
 * A place action's popover, mounted by its first press: it opens as it mounts, as a press of its own trigger opens it.
 * The off day's `Elsewhere…` mounts it in place (#1406, D9), and is told as it closes.
 */
export function PlacePopover({ label, source, place: initial, value, start, commands, styles, onClose }: PlaceActionProps) {
    const [open, setOpen] = useState(false);
    const [place, setPlace] = useState(initial);
    const [person, setPerson] = useState<ValueTypeOf<typeof PersonForm>>({ person: none });
    const [error, setError] = useState<string>();
    // Opened once its trigger is in place, so the popover hangs from it and takes the focus as any opening does.
    useLayoutEffect(() => { setOpen(true); }, []);
    if (!commands.availableOn(initial.day)) return null;
    return <SliceEditPopover open={open} onOpenChange={next => { setOpen(next); if (next) { setPlace(initial); setError(undefined); } else onClose?.(); }} label={label}
        trigger={<Button size="xs" variant="outline" data-roster-action={label.toLowerCase()}>{label}</Button>}
        footActions={<><Button size="xs" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button size="xs" variant="outline" disabled={source === undefined && person.person.type === "none"} onClick={() => {
            const from = source ?? (person.person.type === "some" ? { type: "person" as const, key: person.person.value } : undefined);
            if (from === undefined) return;
            const refusal = commands.place(from, place); setError(refusal); if (refusal === undefined) setOpen(false);
        }}>{label}</Button></>}>
        {source === undefined && <FieldForm specs={PERSON_FIELDS} value={person} options={{ people: value.people.filter(p => value.visiblePeople.type === "none" || value.visiblePeople.value.has(p.key)).map(p => ({ key: p.key, label: p.name })) }} onChange={(_path, next) => setPerson({ person: next as typeof person.person })} />}
        <PlaceFields value={value} start={start} place={place} onChange={setPlace} />
        {error !== undefined && <Box role="alert" css={styles.error}>{error}</Box>}
    </SliceEditPopover>;
}
/**
 * A phone's `Apply pattern…` (#1406, P22): a Chooser over the app's week patterns — each its name and `5 shifts · 40 h`,
 * one that cannot be applied refused with its reason — whose choice applies the pattern to the person's week as one
 * step, as a drop does on a wide main.
 */
export function ApplyPatternAction({ person, start, value, commands, onError }: {
    person: Person; start: Date; value: RosterValue; commands: RosterCommands; onError: (error: string | undefined) => void;
}) {
    const [open, setOpen] = useState(false);
    const format = useFormatters();
    const sections = useMemo((): ChooserSection[] => [{ label: "Patterns", options: value.patterns.map(pattern => {
        const problem = patternProblem(value, pattern), summary = patternSummary(value, pattern);
        return { key: pattern.key, label: pattern.label, line: problem ?? `${format.number(summary.shifts)} shifts · ${format.number(summary.hours)} h`,
            state: problem === undefined ? "enabled" as const : "refused" as const };
    }) }], [value, format]);
    // While a run of the optimiser holds the week (#1409, R2) the action stays in place, inert.
    const locked = commands.locked !== undefined;
    if ((!commands.available && !locked) || value.patterns.length === 0) return null;
    return <SliceEditPopover open={open} onOpenChange={setOpen} label={`Apply pattern · ${person.name}`}
        trigger={<Button size="xs" variant="outline" data-roster-action="apply pattern…" disabled={locked} title={commands.locked}>Apply pattern…</Button>}
        footActions={<Button size="xs" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>}>
        <Chooser sections={sections} placeholder="Find a pattern" onChoose={key => { onError(commands.applyPattern(person.key, start, key)); setOpen(false); }} />
    </SliceEditPopover>;
}
/** What a duty's form starts from: its position, its activity and its times, as the draft holds them. */
export interface DutyFormValue { position: option<string>; activity: option<string>; start: Date; end: Date }
/** A duty's form, from the duty as the week holds it. */
export function dutyForm(a: Assignment): DutyFormValue { return { position: a.position === "" ? none : some(a.position), activity: a.activity, start: a.start, end: a.end }; }

/**
 * The Roster's own form over a duty's roles: the position held — where the
 * kind maps one — and, for a named person, the activity; each choice one edit,
 * and one the duty refuses (`onChange` saying why) put back, the reason under
 * its field.
 */
export function AssignmentFields({ assignment, form, baseline, value, onChange, readOnly = false }: {
    assignment: Assignment; form: DutyFormValue; baseline?: DutyFormValue | undefined; value: RosterValue; onChange: (change: RolesChange) => string | void; readOnly?: boolean;
}) {
    // The group's skills and the duties the slice shows, and the duty's own — as stored and as the edit has it — so a
    // stored activity the rail hides can be picked again after choosing another (#1342).
    const own = [form.activity, baseline?.activity].flatMap(activity => activity?.type === "some" ? [activity.value] : []);
    const activities = activityChoices(value, groupOf(assignment), own);
    const specs = DUTY_FIELDS.filter(field => field.path[0] === "position" ? value.duty.roles.position.type === "some" : value.duty.roles.activity.type === "some" && assignment.who.type === "person");
    if (specs.length === 0) return null;
    const shown = { position: form.position.type === "some" ? form.position.value : "", activity: form.activity };
    const held = baseline === undefined ? undefined : { position: baseline.position.type === "some" ? baseline.position.value : "", activity: baseline.activity };
    return <FieldForm specs={specs} value={shown} baseline={held} readOnly={readOnly}
        options={{ positions: value.positions.map(p => ({ key: p.key, label: p.label })), activities: activities.map(a => ({ key: a.key, label: a.label })) }}
        onChange={(path, next) => onChange(path[0] === "position" ? { position: some(next as string) } : { activity: next as option<string> })} />;
}
/**
 * A duty's own times: each one an edit, held to its day — its start from twelve hours before its shift's to less than
 * twelve after — its end after its start; a time the duty refuses (`onChange` saying why) put back, the reason under
 * its field.
 */
export function TimesFields({ form, baseline, onChange, readOnly = false }: {
    form: DutyFormValue; baseline?: DutyFormValue | undefined; onChange: (change: RolesChange) => string | void; readOnly?: boolean;
}) {
    return <FieldForm specs={TIME_FIELDS} value={{ start: form.start, end: form.end }} baseline={baseline === undefined ? undefined : { start: baseline.start, end: baseline.end }}
        readOnly={readOnly} onChange={(path, next) => onChange(path[0] === "start" ? { start: next as Date } : { end: next as Date })} />;
}
/** Every mobile duty exposes its operations without opening the inspector. */
export function AssignmentActions({ id, assignment, value, start, commands, styles, removed = false, colored = false }: {
    id: string; assignment: Assignment; value: RosterValue; start: Date; commands: RosterCommands; styles: RosterStyles; removed?: boolean;
    /** Whether they stand on a card wearing its duty's colour (east-workspace#2172): each has a ground of its own, so keeps its own ink. */
    colored?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [form, setForm] = useState<DutyFormValue>(() => dutyForm(assignment));
    const [error, setError] = useState<string>();
    // While a run of the optimiser holds the week (#1409, R2), or the duty itself is locked, the actions stay in place, inert.
    const dutyLock = commands.dutyLocked(id);
    const lockReason = commands.locked ?? dutyLock;
    const locked = lockReason !== undefined;
    if (!commands.availableOn(assignment.place.day) && !locked) return null;
    const ground = colored ? "" : undefined;
    if (removed) return <Button size="xs" variant="outline" data-item-ground={ground} disabled={locked} title={lockReason} onClick={() => commands.restore(id)}>Restore</Button>;
    const change = (next: RolesChange) => setForm(before => ({ ...before, ...next }));
    return <><Box css={styles.actions} data-roster-assignment-actions="" data-item-ground={ground}>
        <SliceEditPopover open={open} onOpenChange={next => { setOpen(next); if (next) { setForm(dutyForm(assignment)); setError(undefined); } }} label="Edit duty"
            trigger={<Button size="xs" variant="outline" disabled={locked} title={lockReason}>Edit</Button>}
            footActions={<><Button size="xs" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button size="xs" variant="outline" onClick={() => {
                const refused = commands.update(id, { start: form.start, end: form.end, ...(value.duty.roles.position.type === "some" ? { position: form.position } : {}),
                    ...(value.duty.roles.activity.type === "some" ? { activity: form.activity } : {}) });
                setError(refused); if (refused === undefined) setOpen(false);
            }}>Update</Button></>}>
            <AssignmentFields assignment={assignment} form={form} baseline={dutyForm(assignment)} value={value} onChange={change} />
            <TimesFields form={form} baseline={dutyForm(assignment)} onChange={change} />
            {error !== undefined && <Box role="alert" css={styles.error}>{error}</Box>}
        </SliceEditPopover>
        <PlaceAction label="Move" source={{ type: "assignment", key: id }} place={assignment.place} value={value} start={start} commands={commands} styles={styles} />
        <Button size="xs" variant="outline" disabled={locked} title={lockReason} onClick={() => commands.remove(id)}>Remove</Button>
    </Box>{error !== undefined && !open && <Box role="alert" css={styles.error}>{error}</Box>}</>;
}
/**
 * Targets use FieldForm for the headcount, every line its hours hold, and adding a line: a target the week refuses put
 * back, the reason under its field. Its lines are its slot's coverage's, in their order (#1678) — another group's skill
 * and a key that is no activity among them — so each line the coverage draws is edited and removed here.
 */
export function RequirementFields({ slot, week, held, value, coverage, commands, styles }: {
    slot: Slot; week: Week; held: Week; value: RosterValue;
    /** The slot's coverage over the week as drafted: the lines the form lists. */
    coverage: Coverage;
    commands: RosterCommands; styles: RosterStyles;
}) {
    const target = requirementOf(week, slot);
    const baseline = held.requirements.get(slot);
    // A line a key of its hours, as the coverage draws it: under its activity's label, a key that is no activity under
    // itself. A new one is one of the activities the slice shows (#1342).
    const lines = coverage.lines.map(({ skill }) => { const activity = activityOf(value, skill); return { key: skill, label: activity?.label ?? skill, code: activity?.code ?? skill }; });
    const choices = activityChoices(value, slot.group).filter(a => !target.hours.has(a.key));
    const [line, setLine] = useState<ValueTypeOf<typeof AddLine>>({ activity: none, hours: 8 });
    const editable = commands.availableOn(slot.day) && value.targets.type === "some" && commands.targetLocked(slot) === undefined;
    const changeHours = (key: string, hours: number) => {
        const next = { ...target, hours: new SortedMap(target.hours, compareString) }; next.hours.set(key, hours); return commands.requirement(slot, next);
    };
    return <>
        <FieldForm specs={TARGET_FIELDS} value={target} baseline={baseline} readOnly={!editable} onChange={(_path, next) => commands.requirement(slot, { ...target, positions: next as bigint })} />
        {lines.map(a => <Box key={a.key} css={styles.paneFoot} data-roster-target-line={a.key}>
            <Box css={styles.title}>{a.label}</Box>
            <FieldForm specs={HOUR_FIELDS} value={{ hours: target.hours.get(a.key) }} baseline={baseline === undefined ? undefined : { hours: baseline.hours.get(a.key) }} readOnly={!editable}
                onChange={(_path, next) => changeHours(a.key, next as number)} />
            {editable && <Button size="xs" variant="ghost" onClick={() => changeHours(a.key, 0)}>Remove {a.code}</Button>}
        </Box>)}
        {editable && choices.length > 0 && <Box css={styles.paneFoot}>
            <Box css={styles.eyebrow}>Add a target</Box>
            <FieldForm specs={ADD_FIELDS} value={line} options={{ activities: choices.map(a => ({ key: a.key, label: a.label })) }}
                onChange={(path, next) => setLine(previous => ({ ...previous, [path[0]!]: next }))} />
            <Button size="xs" variant="outline" disabled={line.activity.type === "none" || line.hours <= 0} onClick={() => { if (line.activity.type === "some") { changeHours(line.activity.value, line.hours); setLine({ activity: none, hours: 8 }); } }}>Add target</Button>
        </Box>}
    </>;
}
/** Target editing stays reachable from a narrow card when the inspector is collapsed. */
export function RequirementAction(props: Parameters<typeof RequirementFields>[0]) {
    const [open, setOpen] = useState(false);
    const targetLock = props.commands.targetLocked(props.slot);
    const lockReason = props.commands.locked ?? targetLock;
    const locked = lockReason !== undefined;
    if ((!props.commands.availableOn(props.slot.day) && !locked) || props.value.targets.type !== "some") return null;
    return <SliceEditPopover open={open} onOpenChange={setOpen} label="Shift targets" trigger={<Button size="xs" variant="outline" disabled={locked} title={lockReason}>Edit targets</Button>}
        footActions={<Button size="xs" variant="outline" onClick={() => setOpen(false)}>Done</Button>}><RequirementFields {...props} /></SliceEditPopover>;
}
