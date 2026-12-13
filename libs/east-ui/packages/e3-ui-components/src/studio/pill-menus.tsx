/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a well's pill opens in a visual's Configure tab (#1672) — in place,
 * under the pill, in the pane (#1961).
 *
 * - **A value's menu** (EDT-6): its aggregate — the measures its field may
 *   take (EDT-4, East's `fieldMeasures`), or a number per another number, a
 *   ratio ({@link ValueAggregates}) — then its period, its goal, which way is
 *   better, how its numbers are shown — as its field's format says, or a
 *   format of its own, a currency's code in a block under the choice — and
 *   its own label ({@link ValueFields}). A combo's series draws the two parts
 *   apart, around its own controls (`series-menu.tsx`).
 * - **A group's menu** (EDT-7): its bucket, for a date field; its order;
 *   and how many groups it keeps, the rest folding into Other.
 *
 * Each is drawn as the spec's editor draws it (the `studioInspector` recipe's
 * `menu`): a value's aggregates as a menu's items under their head, each with
 * its icon, the chosen one tinted; then, under a rule, a form over the pill's
 * struct (`FieldForm`), its choices drawn as segment groups
 * ({@link segControls}). Each change is one edit of the pill, handed to its
 * well, which writes the visual's view.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Box, chakra, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { StringType, StructType, equalFor, isValueOf, variant, type ValueTypeOf } from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui/internal";
import { Studio, StudioFormatChoiceType, choiceFormat, editedFormatChoice, formatChoice, pillFields } from "@elaraai/e3-ui/internal";
import { FieldForm } from "@elaraai/east-ui-components";
import { Chooser, type ChooserSection } from "@elaraai/east-ui-components/internal";

import { useStudioMessages } from "./messages.js";
import { segControls } from "./seg.js";
import { studioEast } from "./studio-east.js";
import { fieldLabel, type VisualSource } from "./visual/values.js";

type Styles = Record<string, SystemStyleObject>;

/** A value of a visual. */
export type PillValue = ValueTypeOf<typeof Studio.Types.Value>;
/** What a visual groups by. */
export type PillGroup = ValueTypeOf<typeof Studio.Types.Group>;
/** A source's field. */
type Field = VisualSource["fields"][number];

const stringEqual = equalFor(StringType);
/** The buckets a date is offered, in order: an hour's and the automatic one only while a group holds them. */
const BUCKETS = ["day", "week", "month", "quarter", "year"] as const;
/** Every bucket a group may hold. */
const UNITS = ["auto", "hour", ...BUCKETS] as const;
/** The order a value's menu's form draws its fields in, after its aggregate. */
const VALUE_ORDER = ["period", "goal", "better", "format", "label"] as const;
/**
 * A value as its menu's form edits it: its fields, its format the choice the
 * menu offers — as its field's a case of its own (e3-ui's `formatChoice`) —
 * so the form draws it as it draws any choice, a currency's code in a block
 * under it.
 */
const ValueFormType = StructType({ ...Studio.Types.Value.fields, format: StudioFormatChoiceType });
/** A currency format's code until its field says one, or the reader does. */
const DEFAULT_CURRENCY = "USD";
/** A value's fields of more than three cases whose names are short enough for segments: its format's. */
const VALUE_SHORT_NAMED = ["format"] as const;
/** The order a group's popover's form draws its fields in. */
const GROUP_ORDER = ["bucket", "sort", "top"] as const;
/** A group's fields of more than three cases whose names are short enough for segments: a date's buckets. */
const SHORT_NAMED = ["bucket"] as const;
/** Each aggregate's icon in a value's menu, as the spec draws them. */
const AGGREGATE_ICONS: Readonly<Record<string, IconName>> = {
    count: "list-ol", sum: "plus", mean: "divide", min: "arrow-down", max: "arrow-up", distinct: "fingerprint", ratio: "percent",
};

/** Specs in an order: each field named in it, in its place. */
function ordered(specs: readonly FieldSpecValue[], order: readonly string[]): FieldSpecValue[] {
    return order.flatMap((field) => specs.filter((spec) => stringEqual(spec.path[0] ?? "", field)));
}

/** The field a value is of: its measure's, a ratio's first; none for a count. */
function valueField(value: PillValue): string | undefined {
    return pillFields(variant("value", value))[0];
}

/** Props of {@link ValueMenu}. */
export interface ValueMenuProps {
    /** The value. */
    value: PillValue;
    /** The source its fields are of. */
    source: VisualSource;
    /** Told the value as an edit leaves it. */
    onChange: (value: PillValue) => void;
}

/**
 * A value pill's menu — see the module docs: its aggregates, a rule and its
 * fields; while it asks what a ratio is per, that field's chooser alone.
 *
 * @param props - The value, its source, and where an edit goes
 * @returns The menu's body
 */
export function ValueMenu({ value, source, onChange }: ValueMenuProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    // Asking for the field a ratio is per.
    const [asking, setAsking] = useState(false);
    const ratioRef = useRef<HTMLButtonElement | null>(null);
    const wasAsking = useRef(false);
    useEffect(() => {
        const prev = wasAsking.current;
        wasAsking.current = asking;
        if (prev && !asking) ratioRef.current?.focus({ preventScroll: true });
    }, [asking]);
    const aggregates = <ValueAggregates value={value} source={source} asking={asking} onAsking={setAsking} onChange={onChange} ratioRef={ratioRef} />;
    if (asking) return aggregates;
    return (
        <Box css={styles.menu} data-pill-menu="value">
            {aggregates}
            <Box css={styles.menuRule} role="separator" />
            <Box css={styles.menuForm}>
                <ValueFields value={value} source={source} onChange={onChange} />
            </Box>
        </Box>
    );
}

/** Props of {@link ValueAggregates}. */
export interface ValueAggregatesProps {
    /** The value. */
    value: PillValue;
    /** The source its fields are of. */
    source: VisualSource;
    /** Whether it asks what a ratio is per: its host holds it. */
    asking: boolean;
    /** Told whether it is to ask: Per another field pressed, or its chooser left or answered. */
    onAsking: (asking: boolean) => void;
    /** Told the value as an edit leaves it. */
    onChange: (value: PillValue) => void;
    /** Host ref for the ratio radio button when the host remounts this component across asking toggles. */
    ratioRef?: RefObject<HTMLButtonElement | null> | undefined;
}

/**
 * A value's aggregates (EDT-6): their head over a menu's items — the measures
 * its field may take, each with its icon, the chosen one tinted, then a number
 * per another number. While it asks what a ratio is per, the numbers' chooser
 * in their place (`data-pill-menu="per"`), which takes Esc for itself.
 *
 * @param props - The value, its source, whether it asks, what asking does, and where an edit goes
 * @returns The head and its items, or the chooser
 */
export function ValueAggregates({ value, source, asking, onAsking, onChange, ratioRef: hostRatioRef }: ValueAggregatesProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const east = studioEast();
    const of = valueField(value);
    // Remember the field while settings stay open so choosing Count is reversible without deleting the pill (#1963).
    const lastField = useRef<string | undefined>(of);
    if (of !== undefined) lastField.current = of;
    const effectiveOf = of ?? lastField.current;
    const field = effectiveOf === undefined ? undefined : source.fields.find((f) => stringEqual(f.id, effectiveOf));
    const measures = useMemo(() => (field === undefined ? [] : east.fieldMeasures(field)), [east, field]);
    const numbers = field !== undefined && field.kind.type === "number";
    const measure = value.measure;
    const [pickingField, setPickingField] = useState(false);
    const fieldBtnRef = useRef<HTMLButtonElement | null>(null);
    const wasPickingField = useRef(false);
    useEffect(() => {
        const prev = wasPickingField.current;
        wasPickingField.current = pickingField;
        if (prev && !pickingField) fieldBtnRef.current?.focus({ preventScroll: true });
    }, [pickingField]);
    const choices = [
        ...(measures.length === 0
            ? [
                { id: "count", label: m.aggregate({ measure: "count", per: "" }), active: true },
                ...(source.fields.some((f) => f.kind.type !== "other") ? [{ id: "field", label: m.chooseField(), active: false }] : []),
            ]
            : measures.map((offered) => ({ id: offered.type, label: m.aggregate({ measure: offered.type, per: "" }), active: stringEqual(offered.type, measure.type) }))),
        ...(numbers ? [{
            id: "ratio",
            label: measure.type === "ratio" ? m.aggregate({ measure: "ratio", per: fieldLabel(source, measure.value.per) }) : m.perAnother(),
            active: measure.type === "ratio",
        }] : []),
    ];
    const ownRatioRef = useRef<HTMLButtonElement | null>(null);
    const ratioRef = hostRatioRef ?? ownRatioRef;
    const wasAsking = useRef(asking);
    useEffect(() => {
        const prev = wasAsking.current;
        wasAsking.current = asking;
        if (hostRatioRef === undefined && prev && !asking) ownRatioRef.current?.focus({ preventScroll: true });
    }, [asking, hostRatioRef]);
    const pick = (id: string) => {
        if (stringEqual(id, "ratio")) {
            onAsking(true);
            return;
        }
        if (stringEqual(id, "field")) {
            setPickingField(true);
            return;
        }
        const chosen = measures.find((offered) => stringEqual(offered.type, id));
        if (chosen !== undefined && !stringEqual(chosen.type, measure.type)) onChange({ ...value, measure: chosen });
    };
    if (pickingField) {
        const sections: ChooserSection[] = ([true, false] as const).map((isNum) => ({
            label: m.fieldGroup({ numbers: isNum }),
            options: source.fields.filter((f) => f.kind.type !== "other" && (f.kind.type === "number") === isNum).map((f) => ({
                key: f.id, label: f.label, state: "enabled" as const,
            })),
        })).filter((section) => section.options.length > 0);
        return (
            <Box css={styles.menu} data-pill-menu="field">
                <Box as="span" css={styles.menuHead}>{m.chooseField()}</Box>
                <Chooser sections={sections} placeholder={m.findField()} surface="inline" autoFocus onClose={() => setPickingField(false)}
                    onChoose={(id) => {
                        setPickingField(false);
                        const chosen = source.fields.find((f) => stringEqual(f.id, id));
                        if (chosen === undefined) return;
                        lastField.current = chosen.id;
                        const nextMeasure = chosen.kind.type === "number" ? variant("sum", chosen.id) : variant("distinct", chosen.id);
                        onChange({ ...value, measure: nextMeasure });
                    }} />
            </Box>
        );
    }
    if (asking && effectiveOf !== undefined) {
        const sections: ChooserSection[] = [{
            label: m.fieldGroup({ numbers: true }),
            options: source.fields.filter((f) => f.kind.type === "number" && !stringEqual(f.id, effectiveOf)).map((f) => ({
                key: f.id, label: f.label, state: measure.type === "ratio" && stringEqual(measure.value.per, f.id) ? "current" : "enabled",
            })),
        }];
        return (
            <Box css={styles.menu} data-pill-menu="per">
                <Box as="span" css={styles.menuHead}>{m.perField()}</Box>
                <Chooser sections={sections} placeholder={m.findField()} surface="inline" autoFocus onClose={() => onAsking(false)}
                    onChoose={(per) => {
                        onAsking(false);
                        onChange({ ...value, measure: variant("ratio", { of: effectiveOf, per }) });
                    }} />
            </Box>
        );
    }
    return (
        <>
            <Box as="span" css={styles.menuHead} aria-hidden>{m.aggregates()}</Box>
            <Box role="radiogroup" aria-label={m.aggregates()} data-pill-aggregates="">
                {choices.map((choice) => (
                    <chakra.button key={choice.id} ref={stringEqual(choice.id, "ratio") ? ratioRef : stringEqual(choice.id, "field") ? fieldBtnRef : undefined} type="button" css={styles.menuItem} role="radio" aria-checked={choice.active} data-aggregate={choice.id}
                        onClick={() => pick(choice.id)}>
                        <Box as="span" css={styles.menuItemIcon} aria-hidden><FontAwesomeIcon icon={["fas", AGGREGATE_ICONS[choice.id] ?? "hashtag"]} /></Box>
                        {choice.label}
                    </chakra.button>
                ))}
            </Box>
        </>
    );
}

/** Props of {@link ValueFields}. */
export interface ValueFieldsProps {
    /** The value. */
    value: PillValue;
    /** The source its fields are of. */
    source: VisualSource;
    /** Told the value as an edit leaves it. */
    onChange: (value: PillValue) => void;
}

/**
 * A value's fields (EDT-6): a form over it — its period, its goal, which way
 * is better, its format, a currency's code in a block under the choice, and
 * its own label.
 *
 * @param props - The value, its source, and where an edit goes
 * @returns The form
 */
export function ValueFields({ value, source, onChange }: ValueFieldsProps) {
    const m = useStudioMessages();
    const of = valueField(value);
    const field = of === undefined ? undefined : source.fields.find((f) => stringEqual(f.id, of));
    const specs = useMemo(() => ordered(Fields.specs(ValueFormType, {
        label: Fields.text({ label: m.valueLabel() }),
        period: Fields.select({ label: m.period(), labels: { current: m.periodName({ period: "current" }), previous: m.periodName({ period: "previous" }), year_ago: m.periodName({ period: "year_ago" }) } }),
        goal: Fields.number({ label: m.goal() }),
        better: Fields.select({ label: m.better(), labels: { higher: m.betterName({ better: "higher" }), lower: m.betterName({ better: "lower" }) } }),
        format: Fields.select({
            label: m.format(), help: m.formatHelp(),
            labels: {
                auto: m.formatName({ format: "auto" }), number: m.formatName({ format: "number" }),
                percent: m.formatName({ format: "percent" }), currency: m.formatName({ format: "currency" }),
            },
            cases: { currency: Fields.text({ label: m.currencyCode() }) },
        }),
    }, ["measure"]), VALUE_ORDER), [m]);
    // The value as the form edits it: its format the choice the menu offers.
    const choice = useMemo(() => formatChoice(value.format), [value.format]);
    const edited = useMemo(() => ({ ...value, format: choice }), [value, choice]);
    // The currency its field's format declares: what a currency format of its own starts as.
    const fieldCurrency = field !== undefined && field.format.type === "some" && field.format.value.type === "currency" ? field.format.value.value.code : DEFAULT_CURRENCY;
    const onForm = useCallback((path: readonly string[], next: unknown) => {
        const name = path[0] ?? "";
        if (stringEqual(name, "format")) {
            // A case picked, or a currency's code — e3-ui's rule: a currency picked starts as its field's.
            const result = editedFormatChoice(choice, path.slice(1), next, fieldCurrency);
            if ("refused" in result) return result.refused === "code" ? m.currencyCodeNeeded() : m.cannotSet({ label: m.format() });
            onChange({ ...value, format: choiceFormat(result.choice, value.format) });
            return undefined;
        }
        const changed = { ...value, [name]: next };
        if (!isValueOf(changed, Studio.Types.Value)) return m.cannotSet({ label: name });
        onChange(changed);
        return undefined;
    }, [value, choice, fieldCurrency, onChange, m]);
    return <FieldForm specs={specs} value={edited} renderControl={segControls(edited, VALUE_SHORT_NAMED)} onChange={onForm} />;
}

/** Props of {@link GroupMenu}. */
export interface GroupMenuProps {
    /** What the visual groups by. */
    group: PillGroup;
    /** Its field, as its source lists it; `undefined` for one the source does not have. */
    field: Field | undefined;
    /** Told the group as an edit leaves it. */
    onChange: (group: PillGroup) => void;
}

/**
 * A group pill's menu — see the module docs.
 *
 * @param props - The group, its field, and where an edit goes
 * @returns The menu's body
 */
export function GroupMenu({ group, field, onChange }: GroupMenuProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const date = field !== undefined && field.kind.type === "date";
    const held = group.bucket.type === "some" ? group.bucket.value.type : undefined;
    const specs = useMemo(() => ordered(Fields.specs(Studio.Types.Group, {
        bucket: Fields.select({ label: m.bucket() }),
        sort: Fields.select({
            label: m.order(),
            labels: {
                natural: m.orderName({ sort: "natural", date }), high: m.orderName({ sort: "high", date }),
                low: m.orderName({ sort: "low", date }), label: m.orderName({ sort: "label", date }),
            },
        }),
        top: Fields.number({ label: m.keepFirst(), help: m.keepFirstHelp(), min: 1n }),
    }, date ? ["field"] : ["field", "bucket"]), GROUP_ORDER).map((spec) => {
        // A date's buckets, in chronological order (`UNITS`): an hour's and the automatic one only while it holds them (#1963).
        if (!stringEqual(spec.path[0] ?? "", "bucket") || spec.editor.type !== "select") return spec;
        const byCase = new Map(spec.editor.value.map((option) => [option.case, option]));
        const offered = UNITS.flatMap((unit) => {
            const option = byCase.get(unit);
            const shown = option !== undefined && (BUCKETS.some((u) => stringEqual(u, unit)) || (held !== undefined && stringEqual(held, unit)));
            return shown ? [{ ...option, label: m.bucketName({ unit }) }] : [];
        });
        return { ...spec, editor: variant("select", offered) };
    }), [m, date, held]);
    const onForm = useCallback((path: readonly string[], next: unknown) => {
        const edited = { ...group, [path[0] ?? ""]: next };
        if (!isValueOf(edited, Studio.Types.Group)) return m.cannotSet({ label: path[0] ?? "" });
        if (stringEqual(path[0] ?? "", "top") && edited.top.type === "some" && edited.top.value < 1n) {
            return m.cannotSet({ label: m.keepFirst() });
        }
        onChange(edited);
        return undefined;
    }, [group, onChange, m]);
    return (
        <Box css={styles.menu} data-pill-menu="group">
            <Box css={styles.menuForm}>
                <FieldForm specs={specs} value={group} renderControl={segControls(group, SHORT_NAMED)} onChange={onForm} refusesBreaches />
            </Box>
        </Box>
    );
}

/**
 * What a value pill's chip says (EDT-6): its aggregate — `Sum` — or what a
 * ratio is per — `Per unit`.
 *
 * @param value - The value
 * @param source - The source its fields are of; `undefined` for one the surface does not list
 * @param m - The Studio's words
 * @returns The chip's words
 */
export function aggregateWords(value: PillValue, source: VisualSource | undefined, m: ReturnType<typeof useStudioMessages>): string {
    const measure = value.measure;
    if (measure.type !== "ratio") return m.aggregate({ measure: measure.type, per: "" });
    return m.aggregate({ measure: "ratio", per: source === undefined ? measure.value.per : fieldLabel(source, measure.value.per) });
}

/**
 * What a group pill's chip says (EDT-7): its bucket — `Month` — else its
 * order — `High first`.
 *
 * @param group - The group
 * @param field - Its field, as its source lists it
 * @param m - The Studio's words
 * @returns The chip's words
 */
export function groupWords(group: PillGroup, field: Field | undefined, m: ReturnType<typeof useStudioMessages>): string {
    if (group.bucket.type === "some") return m.bucketName({ unit: group.bucket.value.type });
    return m.orderName({ sort: group.sort.type, date: field !== undefined && field.kind.type === "date" });
}
