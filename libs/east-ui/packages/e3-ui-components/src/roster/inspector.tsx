/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { useCallback, useMemo } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faMinus } from "@fortawesome/free-solid-svg-icons";
import { Box, Button, chakra, useSlotRecipe } from "@chakra-ui/react";
import { some } from "@elaraai/east";
import { BannerView, EastChakraComponent, FieldForm, useTrackedEvaluation, type BuilderFrameDock, type EditIssue } from "@elaraai/east-ui-components";
import { PlaceholderShape } from "@elaraai/east-ui-components/internal";
import { breachTone } from "../shared/bounds.js";
import { FOCUS_HOME_PROPS, useFocusHome } from "../shared/focus-home.js";
import { lockText } from "../shared/lock.js";
import { rosterMessages } from "./messages.js";
import { useFieldAsk } from "../shared/schedule/field-ask.js";
import { ScheduleInspectorHead } from "../shared/schedule/inspector-head.js";
import { madeFromValues } from "../shared/schedule/records.js";
import { drawnStatus } from "../shared/status.js";
import { refusalsOfEntry, refusalsText, refusedFields, type RefusedFields } from "../shared/schedule/refusals.js";
import { Seg } from "../shared/schedule/segments.js";
import { shownWhole, type KeyVisibility } from "../shared/schedule/visibility.js";
import { plural } from "../shared/schedule/words.js";
import { AssignmentActions, AssignmentFields, GroupField, PlaceAction, RequirementFields, TimesFields, dutyForm, type DutyFormValue } from "./controls.js";
import { CoverageView, ProposalCard, assignmentName, costed, dismissible, money, type RosterViewsProps } from "./views.js";
import { difference, looseOf, summedCoverage } from "./demand.js";
import type { RolesChange } from "./actions.js";
import type { RosterFind } from "./fit.js";
import {
    DAY, NO_GROUP, costsOf, dayOfSlot, dayStart, groupName, groupSkills, issueGoesTo, placeOf, requirementOf, samePlace, sameSlot, slotOfPlace, viewTotals, weekNumber,
    type Assignment, type Coverage, type Issue, type Person, type PlacedDuties, type PlacedTargets, type RosterStyles, type Slot,
} from "./model.js";

/** The Find fixes, as the inspector offers them (#1334): only with the app's fit, and reading `Finding…` while their find is asked. */
export interface FindFixes {
    /** Whether the app bound a fit: without one no Find fix is offered, though `Roster.check` still reports its issue (R2). */
    offered: boolean;
    /** Whether this find is asked and its answer has not landed (R4). */
    finding: (asked: RosterFind) => boolean;
}
/**
 * A refusal holding Save (#1525), as the Roster says it: the app's `ready` refusing a drafted duty, named by its
 * person, day and shift — or by its key, for a duty the Roster can't place — and its field by its form's label.
 */
export interface RosterRefusal {
    /** The duty kind's slot, or the record's key, whose session refuses. */
    readonly kind: string;
    /** The refusal's issue: its entry's key's text, its field and the app's message. */
    readonly issue: EditIssue;
    /** Its duty in words: `A. Morgan · Thu 9 Mar · Early`. */
    readonly title: string;
    /** Its field and the app's message: `Cost centre: Choose the cost centre`. */
    readonly text: string;
}
type Args = RosterViewsProps & {
    storageKey: string; tab: string; onTab: (tab: string) => void; find: FindFixes;
    /** The week's duties as drafted, and as stored: each one's row. */
    duties: PlacedDuties; heldDuties: PlacedDuties;
    /** The week's targets as drafted: each slot's row. */
    targets: PlacedTargets;
    /** Every refusal holding Save, of every week's drafts (#1525): listed ahead of the rule issues, and over its duty's form. */
    refusals: readonly RosterRefusal[];
    /** A refusal pressed: its duty shown on its day and selected. */
    onRefusal: (refusal: RosterRefusal) => void;
    /** Whether a choice of the viewer's narrows who shows, and how many people the page holds (#1621): what the Summary counts out of. */
    peopleShown: Pick<KeyVisibility, "chosen" | "held">;
};
function fixLabel(issue: Issue, props: Args) {
    if (issue.fix.type === "none") return "";
    const fix = issue.fix.value;
    switch (fix.type) {
        case "accept": return "Accept";
        case "request": return `Request from ${props.value.agencies.find(agency => agency.key === fix.value)?.name ?? fix.value}`;
        case "move": return `Move to ${props.value.shifts.find(s => s.key === fix.value)?.label ?? fix.value}`;
        case "start": return `Start at ${props.format.time(fix.value)}`;
        case "find": return issue.slot.type === "some" && props.find.finding({ need: fix.value, slot: issue.slot.value }) ? "Finding…"
            : fix.value.type === "skill" ? "Find skilled staff" : fix.value.type === "leads" ? "Find a lead" : "Find a trainer";
    }
}
/** Whether an issue's fix can be made now (#1550): on its slot's day, else its duty's, that day taking edits; the week's own, the week taking them. */
function fixable(issue: Issue, props: Args): boolean {
    const day = issue.slot.type === "some" ? issue.slot.value.day
        : issue.assignment.type === "some" ? props.week.assignments.get(issue.assignment.value)?.place.day : undefined;
    return day === undefined ? props.commands.available : props.commands.availableOn(day);
}
/** The dot before an issue's title that says its tone. Its words say the rest, so it is hidden from a screen reader. */
function IssueTone({ tone, styles }: { tone: Issue["tone"]["type"]; styles: RosterStyles }) {
    return <Box as="span" css={styles.issueTone} data-roster-issue-tone="" data-tone={tone} aria-hidden="true" />;
}
export function RosterIssues({ props, issues }: { props: Args; issues: readonly Issue[] }) {
    return <>{issues.map((issue, index) => { const goes = issueGoesTo(issue, props.view, props.start, props.week, props.opensWeek); return <Box key={index} css={props.styles.issue} data-tone={issue.tone.type} data-roster-issue={issue.kind.type}>
        <IssueTone tone={issue.tone.type} styles={props.styles} />
        {/* A Month with no Week, and nothing of the issue's to select: its title alone, nothing to press. */}
        {props.view.period === "month" && !props.opensWeek && goes.select === undefined ? <Box css={props.styles.issueTitle}>{issue.title}</Box>
            : <chakra.button type="button" css={props.styles.issueTitle} onClick={() => {
                if (goes.view !== undefined) props.setView(goes.view);
                if (goes.select !== undefined) props.select(goes.select);
            }}>{issue.title}</chakra.button>}<Box css={props.styles.issueDetail}>{issue.detail}</Box>
        {/* A find edits nothing, so it is offered on a week that can't be edited — but only with the app's fit, which decides who fits.
            Any other fix only where its day takes edits (#1550). */}
        {issue.fix.type === "some" && (issue.fix.value.type === "find" ? props.find.offered : fixable(issue, props) || props.commands.locked !== undefined) && <Box css={props.styles.issueActions}>
            <Button size="xs" variant="outline" disabled={props.commands.locked !== undefined} title={props.commands.locked} onClick={() => props.onError(props.commands.fix(issue))}>{fixLabel(issue, props)}</Button></Box>}
    </Box>; })}</>;
}
/** A person's facts: their skills in a slot's group — their home group's, for none or a duty in no group (#1548) — and their week. */
function PersonFacts({ props, person, slot }: { props: Args; person: Person; slot?: Slot | undefined }) {
    const group = props.value.groups.find(g => g.key === (slot?.group ?? person.group));
    const skills = group === undefined ? undefined : groupSkills(props.value, group.key);
    const coverage = slot === undefined ? undefined : props.coverage.get(slot);
    const theirs = [...props.week.assignments].filter(([, a]) => a.who.type === "person" && a.who.value === person.key);
    const cost = costed(props.value) ? costsOf(props.pay, theirs.map(([id]) => id)).total : undefined;
    return <><Box css={props.styles.section}><Box css={props.styles.sectionHead}>Skills · {group?.label}</Box><Box css={props.styles.detail}>{skills?.filter(skill => person.skills.has(skill.key)).length} / {skills?.length} held</Box>
        {person.agency && person.skills.size === 0 && <Box css={props.styles.detail}>No skills recorded for {props.value.vocabulary.agency.toLocaleLowerCase(props.format.locale)}.</Box>}
        {skills?.map(skill => <Box key={skill.key} css={props.styles.skillLine}><Box as="span" css={props.styles.flag} aria-label={person.skills.has(skill.key) ? "Skill held" : "Skill not held"}><FontAwesomeIcon icon={person.skills.has(skill.key) ? faCheck : faMinus} /></Box><span>{skill.label}</span><span /><span>{props.format.number(coverage?.lines.find(line => line.skill === skill.key)?.needed ?? 0)} h needed</span></Box>)}
    </Box><Box css={props.styles.section}><Box css={props.styles.sectionHead}>Week</Box><Box css={props.styles.detail}>{props.format.number(props.hours.get(person.key) ?? 0)} h / {props.format.number(person.contract)} h{cost !== undefined && ` · ${money(props.format, props.value, cost, false)}`}</Box>
        {/* A day pressed opens that week — in Week, from Month (#1406, P24) — with the duty selected, or the person where the day is off.
            With Week not offered the month stays: it selects alone, as a day of another month would move the month — the duty, its
            Details read in its own week, or the person's week where the day is off. */}
        {Array.from({ length: 7 }, (_, day) => { const rows = theirs.filter(([, a]) => a.place.day === BigInt(day)); return <Button key={day} size="xs" variant={props.day === day ? "outline" : "ghost"} onClick={() => {
            const opens = props.view.period !== "month" || props.opensWeek;
            if (opens) props.setView({ ...props.view, period: props.view.period === "month" ? "week" : props.view.period, date: props.start.getTime() + day * DAY });
            props.select(rows.length > 0 ? { type: "assignment", key: rows[0]![0] } : opens ? { type: "person", key: person.key } : { type: "personWeek", key: person.key, start: props.start.getTime() });
        }}>
            {props.format.weekday(new Date(props.start.getTime() + day * DAY))} · {rows.map(([, a]) => `${props.value.shifts.find(s => s.key === a.place.shift)?.code} ${props.format.number(a.hours)} h`).join(" · ") || "Off"}
        </Button>; })}
    </Box></>;
}
/** A duty's pay, by the app's own codes (§5.6): each code's cost, and in all. */
function DutyPay({ props, id }: { props: Args; id: string }) {
    if (!costed(props.value)) return null;
    const costs = costsOf(props.pay, [id]);
    return <Box css={props.styles.section} data-roster-pay=""><Box css={props.styles.sectionHead}>Pay</Box>
        {costs.byCode.size === 0 ? <Box css={props.styles.detail}>No cost worked out.</Box>
            : <>{[...costs.byCode].map(([code, amount]) => <Box key={code} css={props.styles.detail}>{code} · {money(props.format, props.value, amount, false)}</Box>)}
                <Box css={props.styles.detail}>{money(props.format, props.value, costs.total, false)} in all</Box></>}
    </Box>;
}
/**
 * The duty's form: its roles the Roster edits — its times and, where its kind
 * maps them, its position and its activity — then the app's fields none of
 * them writes, in the kind's form (`fields`) or the kind's own inspector, each
 * field a refusal names (`refused`) ringed, the app's words for it under it —
 * the one a refusal gone to names taking the keyboard as the form draws it. A
 * field's edit the duty refuses
 * leaves the field showing what the duty holds, the reason under it as the
 * frame's line says it. A number outside its field's bounds is said in the tone
 * the duty's Save stands in (`breaches`, #1585).
 */
function DutyForm({ props, assignment, id, refused, breaches }: {
    props: Args; assignment: Assignment; id: string; refused: RefusedFields; breaches: "warn" | "error";
}) {
    const { onError, commands } = props;
    const kind = props.value.duty.kind;
    const focus = useFieldAsk(kind.key, id);
    const row = props.duties.rows.get(id);
    const held = props.heldDuties.rows.get(id);
    const heldAssignment = props.held.assignments.get(id);
    const change = useCallback((next: RolesChange) => { const why = commands.update(id, next); onError(why); return why; }, [commands, id, onError]);
    const field = useCallback((path: readonly string[], next: unknown) => { const why = commands.field(id, path, next); onError(why); return why; }, [commands, id, onError]);
    const form: DutyFormValue = dutyForm(assignment);
    const baseline = heldAssignment === undefined ? undefined : dutyForm(heldAssignment);
    // A duty of a day that takes no edits — a published one (#1550) — or a locked duty reads only.
    const readOnly = !commands.availableOn(assignment.place.day) || commands.dutyLocked(id) !== undefined;
    // The app's own form for the duty: over its row, its writes guarded as every gesture is.
    const update = useCallback((bytes: Uint8Array): null => { onError(commands.row(id, bytes)); return null; }, [commands, onError, id]);
    const read = useCallback(() => kind.inspector.type === "some" && row !== undefined ? kind.inspector.value(row.bytes, update) : undefined, [kind.inspector, row, update]);
    const { result } = useTrackedEvaluation(read);
    const decoded = useMemo(() => row === undefined ? undefined : props.domain.decodeRow(row.bytes), [row, props.domain]);
    const baselineRow = useMemo(() => held === undefined ? undefined : props.domain.decodeRow(held.bytes), [held, props.domain]);
    return <>
        <TimesFields form={form} baseline={baseline} readOnly={readOnly} onChange={change} />
        <AssignmentFields assignment={assignment} form={form} baseline={baseline} value={props.value} readOnly={readOnly} onChange={change} />
        {result.ok && result.value !== undefined ? <chakra.fieldset disabled={readOnly}><EastChakraComponent value={result.value} storageKey={`${props.storageKey}.duty.${id}`} /></chakra.fieldset>
            : decoded !== undefined && kind.fields.length > 0 && <FieldForm specs={kind.fields} value={decoded} baseline={baselineRow ?? {}} readOnly={readOnly}
                issues={refused} focus={focus} breaches={breaches} onChange={field} />}
        {!result.ok && <Box css={props.styles.error} role="alert">The duty's form could not be rendered.</Box>}
    </>;
}
function OneAssignment({ props, id, assignment: a }: { props: Args; id: string; assignment: Assignment }) {
    const removed = !props.week.assignments.has(id), baseline = props.held.assignments.get(id);
    const changed = baseline === undefined || !props.domain.sameAssignment(baseline, a);
    const person = a.who.type === "person" ? props.value.people.find(p => p.key === a.who.value) : undefined;
    const state = removed ? "Removed · unsaved" : baseline === undefined ? "Added · unsaved" : !samePlace(baseline.place, a.place) ? "Moved · unsaved" : changed ? "Edited · unsaved" : a.who.type === "request" ? "Requested · awaiting agency" : "Rostered";
    // A move to another group — or to none, or out of none (#1548) — keeping its day and its shift.
    const toGroup = (group: Assignment["place"]["group"]) => props.onError(props.commands.place({ type: "assignment", key: id }, { day: a.place.day, group, shift: a.place.shift }));
    const position = props.value.positions.find(p => p.key === a.position);
    // Its refusals holding Save (#1525): over its form, as the Calendar's banner shows an event's, each field named ringed
    // and saying the app's words for it under it.
    const refusals = refusalsOfEntry(props.refusals, props.value.duty.kind.key, id);
    const refused = refusedFields(refusals.map(r => r.issue));
    // A bound its row breaks (#1585), said in the tone its Save stands in: as stored it warns; its change refused, holding
    // Save, it is an error.
    const breaches = breachTone(refusals);
    const dutyLock = props.commands.dutyLocked(id);
    const dutyReadOnly = !props.commands.availableOn(a.place.day) || dutyLock !== undefined;
    // Its notice, a loaded duty's read only too (east-workspace#2079).
    const says = props.commands.dutySays(id);
    return <><ScheduleInspectorHead styles={props.styles} kind={{ name: `Duty · ${groupName(props.value, a.place.group)} · ${props.value.shifts.find(s => s.key === a.place.shift)?.label}`, icon: a.who.type === "request" ? "building" : "user" }} title={assignmentName(props.value, a)}
        when={`${position === undefined ? "" : `${position.label} · `}${props.format.weekdayDate(dayOfSlot(props.start, a.place))}${person?.trainer ? " · trainer" : person?.trainee ? " · trainee" : ""}`} status={drawnStatus(state, removed ? "warning" : "neutral", changed)} pending={changed ? baseline === undefined ? "new" : "pending" : undefined} home />
        {!removed && says !== undefined && <Box css={props.styles.section} data-roster-locked=""><BannerView status="neutral" title={lockText(says, rosterMessages)} description={rosterMessages.lockStops()} /></Box>}
        {!removed && refusals.length > 0 && <Box css={props.styles.section} data-roster-refusals=""><BannerView status="warning" title="Not saved yet" description={refusalsText(refusals.map(r => r.issue), props.value.duty.kind.fields)} /></Box>}
        {!removed && <RosterIssues props={props} issues={props.issues.filter(issue => issue.assignment.type === "some" && issue.assignment.value === id)} />}
        {!removed && <Box css={props.styles.fields}>
            {/* Where the duty kind's group takes none (#1548): the groups and No group, a choice moving the duty there —
                under the field's own label, no heading over it saying Group a second time. */}
            {props.value.duty.roles.noGroup
                && <GroupField value={props.value} group={a.place.group} baseline={baseline?.place.group} readOnly={dutyReadOnly} onChange={toGroup} />}
            <Box css={props.styles.sectionHead}>Shift</Box>
            <Seg fullWidth label="Duty shift" scope="roster" name="assignment-shift" active={a.place.shift} items={props.value.shifts.map(s => ({ key: s.key, label: s.label, disabled: dutyReadOnly }))} onPick={shift => props.onError(props.commands.place({ type: "assignment", key: id }, { day: a.place.day, group: a.place.group, shift }))} />
            <Box css={props.styles.detail}>{props.format.time(a.start)}–{props.format.time(a.end)} · {props.format.number(a.hours)} h{props.format.weekday(a.end) !== props.format.weekday(a.start) && " · ends next day"}</Box>
            <DutyForm props={props} assignment={a} id={id} refused={refused} breaches={breaches} />
        </Box>}
        {!removed && <DutyPay props={props} id={id} />}
        {person !== undefined && <PersonFacts props={props} person={person} slot={slotOfPlace(a.place)} />}
        <Box css={props.styles.section}><AssignmentActions id={id} assignment={a} removed={removed} value={props.value} start={props.start} commands={props.commands} styles={props.styles} /></Box>
    </>;
}
/**
 * A slot's targets: the targets' own form where the app gives one, over the slot's row — or a new one — else the
 * Roster's, listing the lines its coverage draws.
 */
function Targets({ props, slot, coverage }: { props: Args; slot: Slot; coverage: Coverage }) {
    const kind = props.value.targets.type === "some" ? props.value.targets.value : undefined;
    const form = kind?.inspector.type === "some" ? kind.inspector.value : undefined;
    const target = requirementOf(props.week, slot);
    const row = props.targets.rows.get(slot);
    // A slot with no target row yet: a new one for the form to start from, written only once the form writes it — the
    // Roster's own fields in its place where the app's `values` fail to make one.
    const bytes = useMemo(() => row?.bytes ?? (kind === undefined || form === undefined ? undefined
        : madeFromValues("Roster", "a new shift's targets", () => kind.create({ day: dayOfSlot(props.start, slot), group: slot.group, shift: slot.shift,
            positions: target.positions, hours: target.hours }))), [row, kind, form, props.start, slot, target]);
    const update = useCallback((next: Uint8Array): null => { props.onError(props.commands.targetRow(slot, next)); return null; }, [props, slot]);
    const read = useCallback(() => form !== undefined && bytes !== undefined ? form(bytes, update) : undefined, [form, bytes, update]);
    const { result } = useTrackedEvaluation(read);
    const targetLock = props.commands.targetLocked(slot);
    if (kind === undefined) return <Box css={props.styles.detail}>This roster has no targets.</Box>;
    return <>{targetLock !== undefined && <Box css={props.styles.section} data-roster-locked=""><BannerView status="neutral" title={targetLock} description="It can't be changed." /></Box>}
        {result.ok && result.value !== undefined ? <chakra.fieldset disabled={!props.commands.availableOn(slot.day) || targetLock !== undefined}><EastChakraComponent value={result.value} storageKey={`${props.storageKey}.requirement`} /></chakra.fieldset>
            : <RequirementFields value={props.value} week={props.week} held={props.held} slot={slot} coverage={coverage} commands={props.commands} styles={props.styles} />}
        {!result.ok && <Box role="alert" css={props.styles.error}>The targets form could not be rendered.</Box>}</>;
}
function OneSlot({ props, slot }: { props: Args; slot: Slot }) {
    const c = props.coverage.get(slot); if (c === undefined) return <Box css={props.styles.empty} {...FOCUS_HOME_PROPS}>This shift is no longer configured.</Box>;
    const shift = props.value.shifts.find(s => s.key === slot.shift)!;
    return <><ScheduleInspectorHead styles={props.styles} kind={{ name: `Shift · ${props.value.groups.find(g => g.key === slot.group)?.label} · ${props.format.weekday(dayOfSlot(props.start, slot))}`, icon: "clock" }} title={shift.label}
        when={`${c.filled} / ${c.positions} positions · ${props.format.number(c.hours.rostered)} of ${props.format.number(c.hours.needed)} h`} status={drawnStatus(c.hours.rostered < c.hours.needed ? `${props.format.number(c.hours.needed - c.hours.rostered)} h short` : "Covered", c.hours.rostered < c.hours.needed ? "warning" : "success")} home />
        <RosterIssues props={props} issues={props.issues.filter(i => i.slot.type === "some" && sameSlot(i.slot.value, slot))} />
        <Box css={props.styles.section}><Box css={props.styles.sectionHead}>Coverage</Box><CoverageView coverage={c} value={props.value} styles={props.styles} format={props.format} />
            <Box css={props.styles.detail}>{props.value.vocabulary.permanent} · {props.value.vocabulary.agency} · Requested · Open · Needed</Box></Box>
        <Box css={props.styles.fields}><Box css={props.styles.sectionHead}>Targets</Box><Targets props={props} slot={slot} coverage={c} /></Box>
        <Box css={props.styles.section}><Box css={props.styles.sectionHead}>Roster</Box><Box css={props.styles.detail}>{String(c.filled)} filled · {String(c.open)} open · {c.lead ? "Lead assigned" : "No lead"} · {c.trainer ? "Trainer assigned" : "No trainer"}</Box>
            {costed(props.value) && <Box css={props.styles.detail}>{money(props.format, props.value, c.cost, false)}</Box>}<PlaceAction label="Assign person" place={placeOf(slot)} value={props.value} start={props.start} commands={props.commands} styles={props.styles} /></Box>
    </>;
}
/**
 * A shift's day across the groups (#1568): a day of the work requirement's lane where the People layout draws no bands.
 * Its head says the day's positions and hours over every group's slot of the shift, as the lane's cell sums them, and
 * the hours short, each slot's own summed (K4); then the coverage summed over the groups — the skill lines summed too,
 * its difference and its bar's open part that shortfall, never the net — and each group's slot as the coverage detail
 * draws one. The day's duties of the shift in no group yet (#1548) count
 * as the lane counts them: rostered, their hours taken off what the slots are short, under a section of their own.
 */
function ShiftDay({ props, shift: key, day }: { props: Args; shift: string; day: number }) {
    const shift = props.value.shifts.find(s => s.key === key);
    const slots = useMemo(() => props.value.groups.flatMap(group => {
        const coverage = props.coverage.get({ day: BigInt(day), group: group.key, shift: key });
        return coverage === undefined ? [] : [{ group, coverage }];
    }), [props.value.groups, props.coverage, day, key]);
    const loose = useMemo(() => looseOf(props.value, props.week)[day]?.get(key), [props.value, props.week, day, key]);
    const sum = useMemo(() => summedCoverage(props.value, slots.map(slot => slot.coverage), loose), [props.value, slots, loose]);
    if (shift === undefined || slots.length === 0) return <Box css={props.styles.empty} {...FOCUS_HOME_PROPS}>This shift is no longer configured.</Box>;
    const looseHours = loose === undefined ? 0 : loose.permanent + loose.agency + loose.requested;
    const slotsShort = slots.reduce((total, { coverage: c }) => total + Math.max(0, -difference(c.hours.rostered, c.hours.needed)), 0);
    const short = Math.max(0, -difference(looseHours, slotsShort));
    const { format, value, styles } = props;
    return <><ScheduleInspectorHead styles={styles} kind={{ name: `Shift · ${format.weekday(new Date(props.start.getTime() + day * DAY))}`, icon: "clock" }} title={shift.label}
        when={`${format.number(sum.filled)} / ${format.number(sum.positions)} positions · ${format.number(sum.hours.rostered)} of ${format.number(sum.hours.needed)} h`}
        status={drawnStatus(short > 0 ? `${format.number(short)} h short` : "Covered", short > 0 ? "warning" : "success")} home />
        <RosterIssues props={props} issues={props.issues.filter(i => i.slot.type === "some" && i.slot.value.shift === key && Number(i.slot.value.day) === day)} />
        <Box css={styles.section} data-roster-shift-day="across"><Box css={styles.sectionHead}>Across groups</Box><CoverageView coverage={sum} short={short} value={value} styles={styles} format={format} />
            <Box css={styles.detail}>{value.vocabulary.permanent} · {value.vocabulary.agency} · Requested · Open · Needed</Box></Box>
        {slots.map(({ group, coverage: c }) => <Box key={group.key} css={styles.section} data-roster-shift-day={group.key}><Box css={styles.sectionHead}>{group.label}</Box>
            <CoverageView coverage={c} value={value} styles={styles} format={format} compact />
            <Box css={styles.detail}>{format.number(c.filled)} / {format.number(c.positions)} positions · {format.number(c.open)} open</Box></Box>)}
        {loose !== undefined && <Box css={styles.section} data-roster-shift-day={NO_GROUP}><Box css={styles.sectionHead}>{value.vocabulary.noGroup}</Box>
            <Box css={styles.detail}>{format.number(looseHours)} h rostered, in no group yet</Box></Box>}
    </>;
}
function Summary({ props }: { props: Args }) {
    const totals = viewTotals(props.coverage, props.view, props.day, props.week);
    const { days } = totals;
    const visible = props.value.visiblePeople;
    // Who shows, while a choice of the viewer's narrows them, out of the people the page holds (#1621): its scope is no
    // choice, and the people it holds are the Roster's whole, never every person beyond it.
    const whole = shownWhole(props.peopleShown, props.value.people.length);
    const filtered = props.peopleShown.chosen && whole !== undefined && visible.type === "some" && visible.value.size < whole;
    // The view's duties' costs, by the app's codes: the Summary's cost line under its total.
    const shown = [...props.week.assignments].flatMap(([id, a]) => days === 7 || Number(a.place.day) === props.day ? [id] : []);
    const costs = costsOf(props.pay, shown);
    const breaches = props.issues.filter(i => i.kind.type === "breach").length, gaps = props.issues.filter(i => i.kind.type === "gap").length;
    const stats = [
        { label: "Cost", value: money(props.format, props.value, costs.total, false), sub: [...costs.byCode].map(([code, amount]) => `${code} ${money(props.format, props.value, amount)}`).join(" · ") },
        { label: "Positions", value: `${totals.filled} / ${totals.positions}`, sub: `${totals.open} open` },
        { label: "Hours", value: `${props.format.number(totals.hours)} h`, sub: `of ${props.format.number(totals.needed)} h needed` },
        { label: "Issues", value: String(breaches + gaps), sub: `${plural(breaches, "breach")} · ${plural(gaps, "gap")}` },
    ];
    const period = days === 1 ? `Day · ${props.format.weekdayDate(new Date(props.view.date))}`
        : props.view.period === "month" ? `Month · ${props.format.monthYear(dayStart(props.view.date))}` : `Week · ${props.format.range(props.start, new Date(props.start.getTime() + 6 * DAY))}`;
    return <><ScheduleInspectorHead styles={props.styles} kind={{ name: period, icon: "calendar-week" }} title="Roster" when={`${props.value.groups.length} groups · ${props.value.shifts.length} shifts`} home />
        <Box css={props.styles.summary}>{stats.filter(s => s.label !== "Cost" || costed(props.value)).map(stat => <Box key={stat.label} css={props.styles.stat}><Box css={props.styles.statLabel}>{stat.label}</Box><Box css={props.styles.statValue}>{stat.value}</Box><Box css={props.styles.detail}>{stat.sub}</Box></Box>)}</Box>
        {filtered && visible.type === "some" && whole !== undefined && <Box css={props.styles.section}><Box css={props.styles.detail}>{props.format.number(visible.value.size)} of {props.format.number(whole)} people visible · Coverage includes all staff</Box></Box>}
        {props.proposals.length > 0 && <Box css={props.styles.section}><Box css={props.styles.sectionHead}>Proposals</Box>{props.proposals.map(proposal => <ProposalCard key={proposal.key} props={props} proposal={proposal} />)}</Box>}
        <Box css={props.styles.section}><Box css={props.styles.detail}>Select a person or shift to inspect its details.</Box><Box css={props.styles.detail}>Use the Library to assign people and activities.</Box><Box css={props.styles.detail}>Warnings help plan the week and do not prevent saving.</Box><Box css={props.styles.detail}>Save as you work; publish the week when it is ready.</Box></Box>
    </>;
}
function Details({ props }: { props: Args }) {
    const selection = props.selection;
    if (selection?.type === "assignment") { const a = props.week.assignments.get(selection.key) ?? props.held.assignments.get(selection.key); if (a !== undefined) return <OneAssignment key={selection.key} props={props} id={selection.key} assignment={a} />; }
    if (selection?.type === "slot" || selection?.type === "requirement") return <OneSlot props={props} slot={selection.slot} />;
    if (selection?.type === "shiftDay") return <ShiftDay props={props} shift={selection.shift} day={selection.day} />;
    if (selection?.type === "proposal") {
        const p = props.proposals.find(p => p.key === selection.key);
        if (p !== undefined) return <><ScheduleInspectorHead styles={props.styles} kind={{ name: "Model proposal", icon: "wand-magic-sparkles" }} title={props.value.people.find(person => person.key === p.person)?.name ?? p.person}
            when={`${props.value.groups.find(g => g.key === p.slot.group)?.label} · ${props.value.shifts.find(s => s.key === p.slot.shift)?.label} · ${props.format.weekdayDate(dayOfSlot(props.start, p.slot))}`} home />
            <Box css={props.styles.section}><Box css={props.styles.title}>Why this duty</Box><Box css={props.styles.detail}>{p.reason}</Box>
                {(props.commands.availableOn(p.slot.day) || props.commands.locked !== undefined) && <Box css={props.styles.actions}><Button size="xs" variant="outline" disabled={props.commands.locked !== undefined} title={props.commands.locked} onClick={() => props.onError(props.commands.accept(p.key))}>Accept proposal</Button>{dismissible(props.value) && <Button size="xs" variant="ghost" disabled={props.commands.locked !== undefined} title={props.commands.locked} onClick={() => props.commands.reject(p.key)}>Reject proposal</Button>}</Box>}
            </Box></>;
    }
    if (selection?.type === "person" || selection?.type === "personWeek") {
        const person = props.value.people.find(p => p.key === selection.key);
        // A person-week (#1406, D11): the person's Details as they are, over the selected week — the week the frame shows the facts of.
        const when = props.value.positions.find(p => p.key === person?.position)?.label;
        const week = selection.type === "personWeek" ? `W${props.format.number(weekNumber(props.start))} · ${props.format.range(props.start, new Date(props.start.getTime() + 6 * DAY))}` : undefined;
        if (person !== undefined) return <><ScheduleInspectorHead styles={props.styles} kind={{ name: `Person · ${props.value.groups.find(g => g.key === person.group)?.label}`, icon: "user" }} title={person.name}
            when={[when, week].filter(part => part !== undefined).join(" · ")} home />
            <PersonFacts props={props} person={person} /><Box css={props.styles.section}><PlaceAction label="Assign person" source={{ type: "person", key: person.key }} place={{ day: BigInt(props.day), group: some(person.group), shift: person.usual.type === "some" ? person.usual.value : props.value.shifts[0]!.key }} value={props.value} start={props.start} commands={props.commands} styles={props.styles} /></Box></>;
    }
    if (selection?.type === "group" || selection?.type === "shift") {
        const group = props.value.groups.find(g => selection.type === "group" && g.key === selection.key), shift = props.value.shifts.find(s => selection.type === "shift" && s.key === selection.key);
        return <><ScheduleInspectorHead styles={props.styles} kind={{ name: group === undefined ? "Shift" : "Group", icon: "table-columns" }} title={group?.label ?? shift?.label ?? "Selection"} when={shift === undefined ? "Totals by shift" : `${props.format.number(shift.hours)} h · totals by group`} home />
            {[...props.coverage].filter(([slot]) => (props.view.layout === "people" || props.view.period === "week" || Number(slot.day) === props.day) && (group === undefined ? slot.shift === selection.key : slot.group === selection.key)).map(([slot, c], i) => <Box key={i} css={props.styles.section}><Box css={props.styles.title}>{props.format.weekday(dayOfSlot(props.start, slot))} · {props.value.groups.find(g => g.key === slot.group)?.label} · {props.value.shifts.find(s => s.key === slot.shift)?.label}</Box><Box css={props.styles.detail}>{String(c.filled)} / {String(c.positions)} positions · {props.format.number(c.hours.rostered)} of {props.format.number(c.hours.needed)} h</Box></Box>)}
        </>;
    }
    return <Summary props={props} />;
}
/**
 * The Details tab, keeping the keyboard (#1398): a control that goes with the view it was pressed in — Remove, which turns
 * a duty's actions to Restore, Accept or Reject proposal, a day of a person's week — leaves the focus on the heading of the
 * view drawn in its place (`../shared/focus-home.ts`), never on the page's body.
 */
function DetailsTab({ props }: { props: Args }) {
    // The subject the Details show, shown from the pane's start (#1680's review).
    const home = useFocusHome(subjectOf(props.selection));
    return <Box ref={home.ref} css={props.styles.root} onFocus={home.onFocus} onBlur={home.onBlur} data-roster-inspector="details"><Details props={props} /></Box>;
}
/**
 * What the Details show, by the view {@link Details} draws for the selection: a slot's — its requirement's too, one view —
 * a shift's day, a person's week, or the duty, the proposal, the person, the group or the shift by its key.
 *
 * @param selection - What is selected
 * @returns Its subject; `null` for the Summary
 */
function subjectOf(selection: Args["selection"]): string | null {
    if (selection === undefined) return null;
    switch (selection.type) {
        case "slot": case "requirement": return `slot:${Number(selection.slot.day)}:${selection.slot.group}:${selection.slot.shift}`;
        case "shiftDay": return `shiftDay:${selection.shift}:${selection.day}`;
        case "personWeek": return `personWeek:${selection.key}:${selection.start}`;
        default: return `${selection.type}:${selection.key}`;
    }
}
/** Inspector structure and headings reuse Plan's slots; no implementation paths appear in the UI. */
export function useRosterInspector(args: Args): BuilderFrameDock | undefined {
    const recipe = useSlotRecipe({ key: "planInspector" });
    const styles = { ...args.styles, ...recipe({}), summary: args.styles.summary, section: args.styles.section, detail: args.styles.detail } as unknown as RosterStyles;
    if (!args.value.inspector) return undefined;
    const props = { ...args, styles };
    // The refusals holding Save come first, and count with the rule issues: never "No issues" while Save is held (#1525) —
    // nor while the week's rows and the check's record are read (#1595): what the check finds is not known yet, so the list
    // shows it is loading and its count is unsaid, as the toolbar's is. A read that failed is said on the board, once.
    const read = args.read.state === "held";
    const count = !read && args.refusals.length === 0 ? undefined : String(args.issues.length + args.refusals.length);
    return { label: "Inspector", icon: "sliders", size: "320px", persist: "local", active: args.selection !== undefined,
        badge: count, tab: args.tab, onTabChange: args.onTab,
        tabs: [{ key: "details", label: "Details", body: <DetailsTab props={props} /> },
            { key: "issues", label: "Issues", count, body: <Box css={styles.root} data-roster-inspector="issues">
                {args.read.state === "pending" && <Box css={styles.empty} data-roster-issues-loading=""><PlaceholderShape kind="label" index={0} /></Box>}
                {read && args.issues.length === 0 && args.refusals.length === 0 && <Box css={styles.empty}>No issues in view.</Box>}
                {args.refusals.length > 0 && <Refusals props={props} />}
                {(["breach", "gap", "proposal"] as const).map(kind => { const issues = args.issues.filter(i => i.kind.type === kind); return issues.length === 0 ? null : <FragmentGroup key={kind} props={props} kind={kind} issues={issues} />; })}
            </Box> }],
    };
}
/** The refusals holding Save (#1525): each its duty, which a press shows on its day and selects, and its field and the app's message. */
function Refusals({ props }: { props: Args }) {
    return <><Box css={props.styles.section}><Box css={props.styles.sectionHead}>Not saved yet · {props.refusals.length}</Box></Box>
        {props.refusals.map((refusal, index) => <Box key={index} css={props.styles.issue} data-tone="warning" data-roster-issue="refusal">
            <IssueTone tone="warning" styles={props.styles} />
            <chakra.button type="button" css={props.styles.issueTitle} onClick={() => props.onRefusal(refusal)}>{refusal.title}</chakra.button>
            <Box css={props.styles.issueDetail}>{refusal.text}</Box>
        </Box>)}</>;
}
function FragmentGroup({ props, kind, issues }: { props: Args; kind: string; issues: readonly Issue[] }) {
    return <><Box css={props.styles.section}><Box css={props.styles.sectionHead}>{kind === "breach" ? "Breaches" : kind === "gap" ? "Gaps" : "Model proposals"} · {issues.length}</Box></Box><RosterIssues props={props} issues={issues} /></>;
}
