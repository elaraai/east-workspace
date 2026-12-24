/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The parts of the Inspector (`Allocation Spec.md` §8, §9.8, A55–A64, #1331)
 * that are one booking's or one resource's, whatever panel it is on: what a
 * refusal and a lock say over its form, its own fields and the app's columns,
 * a resource's meter and its bookings today, a list's option, and an issue
 * with its fix. `panel-inspector.tsx` lays them out.
 *
 * A field a refusal names is ringed and says the app's words for it under it
 * (ruled 13 Nov 2026). The booking's own fields — those no role maps — are the
 * booking kind's: its form over its `fields` (`FieldForm`), or its own
 * `inspector` over the row, in place of the quantity and the rows (#1372). A
 * bound its number breaks is said once, in the field's help line (#1585), in
 * the tone its Save stands in: a warning as stored, an error once its change
 * is refused. Every edit is one of the board's commands, a draft of the
 * bookings' session until Save.
 *
 * @packageDocumentation
 */

import { Fragment, useCallback, useMemo, useRef, type ReactNode } from "react";
import { Box, Button, chakra, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { BannerView, EastChakraComponent, FieldForm, getSomeorUndefined, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { lockText } from "../shared/lock.js";
import { useFieldAsk } from "../shared/schedule/field-ask.js";
import { NO_REFUSED_FIELDS, refusalsOfEntry, refusalsText, refusedFields, type RefusedFields, type ScheduleRefusal } from "../shared/schedule/refusals.js";
import { drawnStatus, type DrawnStatus } from "../shared/status.js";
import { type AllocationCommands } from "./actions.js";
import { bookingCode, fixLabel, matesOf, type InspectorBanner, type InspectorStatus, type InspectorWords, type ResourceAt } from "./inspector-model.js";
import type { AllocationMessages } from "./messages.js";
import { type AllocationDomain, type AllocationValue, type Booking, type Context, type Day, type Issue, type Selection } from "./model.js";
import { one, other } from "./nouns.js";

type Styles = Record<string, Record<string, unknown>>;

/** What the parts read of the board, and what they can do: each names what it takes (`Shared`). */
export interface InspectorArgs {
    value: AllocationValue;
    domain: AllocationDomain;
    context: Context;
    /** The day as drafted, and as the record holds it. */
    plan: Day;
    held: Day | undefined;
    /** An inspection: what a click in the inspector selects, showing it in Details (A8). */
    inspect: (next: Selection) => void;
    commands: AllocationCommands;
    /** Opens the resource Chooser of a booking in the pane, or closes it (A8, A21, A64). */
    setChooser: (booking: string | undefined) => void;
    storageKey: string;
    /** The board's message table: what a booking's Details call its key. */
    m: AllocationMessages;
}

/** What a part reads of them: only what it names. */
type Shared<K extends keyof InspectorArgs> = { args: Pick<InspectorArgs, K> };
const keyEqual = equalFor(StringType);

/** A booking's refusals holding Save, as its Details show them. */
export interface BookingRefusals {
    /** Its Details' first banner, over its form. */
    readonly banners: InspectorBanner[];
    /** The fields they name, which its forms ring, each with the app's words for it, said under it. */
    readonly fields: RefusedFields;
    /**
     * The tone its forms say a number outside its bounds in (#1585): as stored, refused nothing, it warns; its change
     * refused, holding Save, it is an error.
     */
    readonly breaches: "warn" | "error";
}

/**
 * A booking's refusals holding Save (#1525), as its Details' first banner — over its form, as the Calendar's shows an
 * event's — the fields they name, which its form rings, and the tone its forms say a bound it breaks in.
 */
export function refusalsOf(args: Pick<InspectorArgs, "value"> & { readonly refusals: readonly ScheduleRefusal[] }, id: string): BookingRefusals {
    const own = refusalsOfEntry(args.refusals, args.value.booking.kind.key, id).map(r => r.issue);
    if (own.length === 0) return { banners: [], fields: NO_REFUSED_FIELDS, breaches: "warn" };
    return {
        banners: [{ status: "warning", title: "Not saved yet", text: refusalsText(own, args.value.booking.kind.fields) }],
        fields: refusedFields(own),
        breaches: "error",
    };
}

/** A booking's notice of why it takes no edit: its lock's reason and what it stops — a loaded booking's read only too (east-workspace#2079). */
export function lockBannerOf({ commands, m }: Pick<InspectorArgs, "commands" | "m">, id: string): InspectorBanner[] {
    const says = commands.bookingSays(id);
    return says === undefined ? [] : [{ status: "neutral", title: lockText(says, m), text: m.lockStops() }];
}

/** A head's status, as the shared head draws it. */
export const statusOf = (status: InspectorStatus): DrawnStatus => drawnStatus(status.word, status.tone, status.ring);

/** The banners, each the shared banner in its section (A56, A62): a warning's or an error's with its mark, a lock's neutral notice as every builder says it. */
export function Banners({ styles, banners }: { styles: Styles; banners: readonly InspectorBanner[] }) {
    return <>{banners.map((banner, i) => <Box key={i} css={styles.banner} data-allocation-banner={banner.title}>
        <BannerView status={banner.status} title={banner.title} description={banner.text}
            {...(banner.status === "neutral" ? {} : { icon: { prefix: "fas", name: banner.status === "error" ? "circle-exclamation" : "triangle-exclamation" } as const })} />
    </Box>)}</>;
}

/**
 * The row's own fields (`Builder Interfaces Spec.md` §1, rule 2): the booking kind's form over its `fields` but its quantity,
 * the Booking section's (#1585), each edit one command, a draft until Save, and each field a refusal names ringed (#1525),
 * the app's words for it under it — the one a refusal gone to names taking the keyboard as the form draws it — and a
 * number outside its bounds said in the
 * tone the booking's Save stands in (`breaches`).
 */
export function RowFields({ args, id, booking, committed, refused, breaches }: Shared<"value" | "commands"> & {
    id: string; booking: Booking; committed: Booking | undefined; refused: RefusedFields; breaches: "warn" | "error";
}) {
    const { value, commands } = args;
    const { field } = commands;
    const onChange = useCallback((path: readonly string[], next: unknown) => { field(id, path, next); }, [field, id]);
    const focus = useFieldAsk(value.booking.kind.key, id);
    const specs = useMemo(() => {
        const quantity = getSomeorUndefined(value.booking.kind.schedule.quantity);
        return value.booking.kind.fields.filter(spec => quantity === undefined || !keyEqual(spec.path[0]!, quantity));
    }, [value.booking.kind]);
    if (specs.length === 0) return null;
    return <FieldForm specs={specs} value={booking.row} baseline={committed?.row ?? {}} onChange={onChange} readOnly={!commands.canEdit() || commands.bookingLocked(id) !== undefined} issues={refused} focus={focus}
        breaches={breaches} />;
}

/** The app's columns as rows (A57): each column's text, in warn-text 600 when its tone warns; read through the app's callbacks over the booking's row. */
export function ValueRows({ args, styles, booking }: Shared<"value" | "domain"> & { styles: Styles; booking: Booking }) {
    const { value, domain } = args;
    const read = useCallback(() => {
        const bytes = domain.encodeRow(booking.row);
        return value.columns.map(column => {
            const tone = column.tone.type === "some" ? column.tone.value(bytes) : undefined;
            return { key: column.key, label: column.label, text: column.text(bytes), warn: tone?.type === "some" && (tone.value.type === "warning" || tone.value.type === "danger") };
        });
    }, [value.columns, domain, booking.row]);
    const { result } = useTrackedEvaluation(read);
    // A column that fails shows nothing, as the Table's does.
    if (!result.ok || result.value.length === 0) return null;
    return <Box as="dl" css={styles.rows} data-allocation-values="">{result.value.map(row => <Fragment key={row.key}>
        <Box as="dt" css={styles.rowLabel}>{row.label}</Box>
        <Box as="dd" css={styles.rowValue} data-tone={row.warn ? "warning" : undefined}>{row.text}</Box>
    </Fragment>)}</Box>;
}

/** The booking kind's own form (`Schedule.events(record, { …, inspector })`): over the booking's row, its writer one command of the bookings' session — a draft until Save, never a write of the record. */
export function CustomBooking({ args, styles, id, booking, form, words }: Shared<"domain" | "commands" | "storageKey"> & { styles: Styles; words: InspectorWords; id: string; booking: Booking; form: Extract<InspectorArgs["value"]["booking"]["kind"]["inspector"], { type: "some" }>["value"] }) {
    const { domain, commands, storageKey } = args;
    // The writer stays the same function while the booking does: the latest commands run it.
    const live = useRef(commands);
    live.current = commands;
    const bytes = useMemo(() => domain.encodeRow(booking.row), [domain, booking.row]);
    const write = useCallback((edited: Uint8Array): null => { live.current.row(id, edited); return null; }, [id]);
    const read = useCallback(() => form(bytes, write), [form, bytes, write]);
    const { result } = useTrackedEvaluation(read);
    if (!result.ok) return <Box role="alert" css={styles.error}>The {one(words.nouns.booking)} form could not be rendered.</Box>;
    return <chakra.fieldset css={styles.edits} disabled={!commands.canEdit() || commands.bookingLocked(id) !== undefined} data-allocation-booking-form="">
        <Box css={styles.custom}><EastChakraComponent value={result.value} storageKey={`${storageKey}.inspector.bin.${id}`} /></Box>
    </chakra.fieldset>;
}

/** The shared meter's track, its fill in the load's tone, and the min tick (A58). */
export function Meter({ styles, at, tone }: { styles: Styles; at: ResourceAt; tone: "brand" | "warning" | "danger" }) {
    const meter = useSlotRecipe({ key: "meter" })({ thickness: "md", tone }) as unknown as Styles;
    const { row, load } = at;
    const fill = row.max > 0 ? Math.min(100, load.fill / row.max * 100) : 0, tick = row.max > 0 ? Math.min(100, row.min / row.max * 100) : 0;
    return <Box css={styles.meter} data-allocation-meter="" role="img" aria-label={`${row.label}: ${Math.round(fill)}% of its max`}>
        <Box css={meter.track}><Box css={meter.fill} style={{ width: `${fill}%` }} /></Box>
        <Box css={styles.meterTick} style={{ left: `${tick}%` }} data-allocation-min="" />
    </Box>;
}

/** A resource's bookings today (A58, A62): a click selects one; the inspected one bold. */
export function Mates({ args, styles, words, resource, current }: Shared<"plan" | "held" | "context" | "inspect"> & { styles: Styles; words: InspectorWords; resource: string; current: string | undefined }) {
    const mates = matesOf(args.plan, args.held, resource, args.context, words);
    if (mates.length === 0) return <Box css={styles.absent}>no {other(words.nouns.booking)} today</Box>;
    return <Box css={styles.mates} data-allocation-mates="">{mates.map(mate => <chakra.button key={mate.id} type="button" css={styles.mate} title={mate.tip}
        data-current={mate.id === current ? "" : undefined} data-span={words.span === undefined ? undefined : ""} data-allocation-mate={mate.id} onClick={() => args.inspect({ type: "booking", id: mate.id })}>
        <span data-mate="time">{mate.time}</span><span data-mate="lane">{mate.lane}</span><span data-mate="code">{mate.code}</span><span data-mate="quantity">{mate.quantity}</span>
    </chakra.button>)}</Box>;
}

/** One booking or reservation in a list (A60, A61): its name and figure, its line, and its button. */
export function ListOption({ styles, name, quantity, line, warn, children, testid }: { styles: Styles; name: string; quantity: string; line: string; warn: boolean; children: ReactNode; testid: string }) {
    return <Box css={styles.option} data-allocation-option={testid}>
        <Box css={styles.optionText}>
            <Box css={styles.optionName}><span>{name}</span><span data-option="quantity">{quantity}</span></Box>
            <Box css={styles.optionLine} data-tone={warn ? "warning" : undefined} title={line}>{line}</Box>
        </Box>
        {children}
    </Box>;
}

/** One issue (A64): its title and `Show →`, which selects its booking or resource; its detail; its fix. */
export function IssueItem({ args, styles, words, issue }: Shared<"plan" | "held" | "context" | "commands" | "inspect" | "setChooser"> & { styles: Styles; words: InspectorWords; issue: Issue }) {
    const { plan, held, context, commands } = args;
    const codeOfBooking = (booking: string) => { const b = plan.bookings.get(booking) ?? held?.bookings.get(booking); return b === undefined ? booking : bookingCode(context, b, words.nouns); };
    const label = fixLabel(issue, codeOfBooking, words.nouns);
    const show = issue.booking.type === "some" ? { type: "booking" as const, id: issue.booking.value }
        : issue.resource.type === "some" ? { type: "resource" as const, key: issue.resource.value } : undefined;
    const fix = issue.fix.type === "some" ? issue.fix.value : undefined;
    // The booking a fix opens the resource Chooser of: its own, for what it has nowhere, or the one a resource's issue names to move.
    const chosen = fix?.type === "move" ? fix.value : (fix?.type === "choose" || fix?.type === "find") && issue.booking.type === "some" ? issue.booking.value : undefined;
    const choose = chosen !== undefined && commands.canEdit() && commands.bookingLocked(chosen) === undefined && plan.bookings.has(chosen) ? () => { args.inspect({ type: "booking", id: chosen }); args.setChooser(chosen); } : undefined;
    return <Box css={styles.issue} data-allocation-issue={issue.kind.type}>
        <Box css={styles.issueTop}>
            <Box as="span" css={styles.issueTitle} title={issue.title}>{issue.title}</Box>
            {show !== undefined && <chakra.button type="button" css={styles.link} onClick={() => args.inspect(show)}>Show<FontAwesomeIcon icon={faArrowRight} /></chakra.button>}
        </Box>
        <Box css={styles.issueDetail}>{issue.detail}</Box>
        {choose !== undefined && label !== undefined && <Box css={styles.issueActions}><Button size="xs" variant="outline" onClick={choose}>{label}</Button></Box>}
    </Box>;
}
