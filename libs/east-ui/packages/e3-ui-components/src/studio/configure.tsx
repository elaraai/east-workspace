/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `StudioConfigure` — the builder's inspector's Configure tab (#1672): what
 * the selected placement holds, edited, under the head the Layout tab shares.
 *
 * - **A developer's component** shows what it showed before: what its code
 *   reads, its description fixed by its developer under the lock, and the
 *   pane's footer.
 * - **A text block** is its heading and its body, a form over its struct
 *   (`FieldForm`): the heading typed in its box, the body in a box of
 *   paragraphs, each one edit as the keyboard leaves it.
 * - **A visual** is one stack, drawn from its kind's declaration (EDT-1,
 *   EDT-2): its source, picked from those the surface lists (EDT-9); its
 *   view, then its kind — a change of kind keeps every well that fits, a
 *   change of view starts the kind empty (EDT-8); its wells
 *   ({@link StudioWells}), a series pill saying what of it drew nothing in
 *   its tile's answer (#1959), a pill's settings opening in place under it
 *   (#1961). Under the wells, each section is a heading that folds in place
 *   ({@link ConfigureSection}, #1961), saying while closed what is set under
 *   it, and kept open or closed as the author leaves it, across selections:
 *   its own filter, written with the condition rows in place
 *   ({@link StudioOwnFilter}, ruled 19 November 2026); its Display, its
 *   options, a form over its kind's struct — a deck's statuses a row a value
 *   of its status field (`deck-statuses.tsx`, #1879); a chart's axes
 *   ({@link StudioAxes}, #1960), a part Set there starting at what its axis
 *   draws in its tile's answer; its Clicks and links, what a click on it does
 *   and the visual it follows; its alerts, where the builder was given an
 *   alerts record ({@link StudioVisualAlerts}) — the record's own, saved as
 *   each is written, no part of the page's draft; and its source's fields,
 *   which drag onto its wells ({@link StudioFieldsList}). Its source, view,
 *   kind and wells stand over them, never folded.
 *
 * Every edit is the placement's content written whole through `onRequest` —
 * a `field` request the canvas takes as one gesture of the page's session,
 * undone and saved with the rest — and drawn live on the canvas (EDT-10). A
 * part an edit changed from what is saved is tinted until the page is saved:
 * the source, the view, the kind, the filter and the click by `changedParts` — each control
 * naming its part (`data-changed="kind"`) — an option and a text's field by its
 * form's own baseline (`data-dirty`).
 *
 * Its layout and its controls are the `studioInspector` recipe's, measured
 * from the spec's editor: sections of fields — a label over a select's box
 * (the source, the click), a segment group ({@link SegStrip}: the view, the
 * kind, an option) — each choice made in a Chooser in a `SliceEditPopover`,
 * and `FieldForm` for the options and the text.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { faArrowUpRightFromSquare, faLock } from "@fortawesome/free-solid-svg-icons";
import {
    BooleanType, DateTimeType, FloatType, IntegerType, OptionType, StringType, compareFor, defaultValue, encodeBeast2For, equalFor, isValueOf, isVariant, some, variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Fields, Textarea, type FieldSpecValue } from "@elaraai/east-ui/internal";
import {
    StudioAxisSpanType, StudioAxisType, StudioContentType, StudioRightAxisType, StudioKeyType, StudioTextType, StudioViewType, changedParts, kindEditor, kindStruct,
    optionSpecs, placedFields, savedKindFields, withKindField,
    type StudioAxis, type StudioAxisSpan, type StudioKind, type StudioKindEditor, type StudioRightAxis, type StudioViewEditor,
} from "@elaraai/e3-ui/internal";
import { EastChakraTextarea, FieldForm, type TextareaValue } from "@elaraai/east-ui-components";
import type { ChooserSection } from "@elaraai/east-ui-components/internal";

import { StudioVisualAlerts } from "./alert-section.js";
import { ConfigureFoldsProvider, ConfigureSection, useConfigureFolds, type ConfigureFolds } from "./configure-sections.js";
import { withDeckStatuses } from "./deck-statuses.js";
import { StudioFieldsList } from "./fields-list.js";
import { StudioFollows, type ConfigurePlacement } from "./follows.js";
import { InspectorEmpty, InspectorHead, type InspectorPhone, type Selection, type StudioInspectorValue } from "./inspector.js";
import { useStudioMessages, type StudioMessages } from "./messages.js";
import { StudioOwnFilter } from "./own-filter.js";
import { PickBox } from "./pick-box.js";
import { SegStrip, segControls } from "./seg.js";
import { studioEast } from "./studio-east.js";
import { useChartModel } from "./visual/chart.js";
import { alongAxis, type DrawnAxes, type DrawnMeasure, type DrawnSpan } from "./visual/chart-spec.js";
import { StudioWells, type WellsDnd } from "./wells.js";

type Styles = Record<string, SystemStyleObject>;

/** What a placement holds. */
type Content = ValueTypeOf<typeof StudioContentType>;
/** A visual. */
type Visual = Extract<Content, { type: "visual" }>["value"];
/** A text block. */
type Text = Extract<Content, { type: "text" }>["value"];
/** What a click on a visual does. */
type Click = Visual["click"];
/** A source the surface lists. */
type Source = StudioInspectorValue["sources"][number];
/** A page's key. */
type StudioKey = ValueTypeOf<typeof StudioKeyType>;

const encodeContent = encodeBeast2For(StudioContentType);
const stringEqual = equalFor(StringType);
const keyEqual = equalFor(StudioKeyType);
const sameView = equalFor(StudioViewType);
/** The body's box with nothing set: East's default for the shared Textarea. */
const TEXTAREA: TextareaValue = defaultValue(Textarea.Types.Textarea);
/** The clicks a visual's On click offers that open no page, in its select's order. */
const CLICKS = ["filter", "select", "none"] as const;
/** What a page's option is keyed by in the click's chooser, before its name. */
const PAGE = "page:";
const compareFloat = compareFor(FloatType);
const compareDateTime = compareFor(DateTimeType);
/** A measure axis with nothing set: a combo's right axis made its own again starts here. */
const NO_AXIS: StudioAxis = defaultValue(StudioAxisType);
const OptionFloat = OptionType(FloatType);
const OptionInteger = OptionType(IntegerType);
const OptionDateTime = OptionType(DateTimeType);

/** Whether a value is a text block — `isValueOf`, which TypeScript then reads it as. */
function isText(value: unknown): value is Text {
    return isValueOf(value, StudioTextType);
}

/** A page of the project, as the click's page picker offers it. */
export interface ConfigurePage {
    /** Its key. */
    readonly key: StudioKey;
    /** Its title. */
    readonly title: string;
}

/** Props of {@link StudioConfigure}. */
export interface StudioConfigureProps {
    /** The selected placement, the sources and the kinds' editors, and where an edit goes. */
    value: StudioInspectorValue;
    /** What the placement holds as the page is saved; `undefined` for a placement not saved yet. */
    saved: Content | undefined;
    /** The project's pages: what a click may open. */
    pages: readonly ConfigurePage[];
    /** The open page's placements, each with its name: what a visual may follow (#1673). */
    placements: readonly ConfigurePlacement[];
    /** The ids a visual's wells' drags go by. */
    dnd: WellsDnd;
    /** In a phone's frame: where the placement stands, and what Move does. */
    phone?: InspectorPhone | undefined;
    /** Starts linking a visual on the canvas (#1673, LNK-6): its Follows block's button; omitted, the block has none. */
    onLink?: ((placement: string) => void) | undefined;
    /**
     * The sections the author opened or closed (#1961), held by the builder for its life ({@link useConfigureFolds}) so
     * they stay as left across selections; omitted, the tab holds its own.
     */
    folds?: ConfigureFolds | undefined;
    /** Incremented when the author clicks "Pick another field" on a missing-field tile to open its field chooser (#1963). */
    pickMissing?: number | undefined;
}

/**
 * Renders the inspector's Configure tab — see the module docs.
 *
 * @param props - The selected placement, what it holds saved, the project's pages, the page's placements, its drags' ids, on a phone where it stands, what starts linking, and the sections the author opened or closed
 * @returns The tab's body
 */
export const StudioConfigure = memo(function StudioConfigure({ value, saved, pages, placements, dnd, phone, onLink, folds, pickMissing }: StudioConfigureProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const ownFolds = useConfigureFolds();
    const rootRef = useRef<HTMLDivElement | null>(null);
    const handledPick = useRef(pickMissing ?? 0);
    const selection = value.selection.type === "some" ? value.selection.value : undefined;
    const onRequest = value.onRequest;
    const key = selection?.key;
    useEffect(() => {
        if (pickMissing === undefined || pickMissing <= handledPick.current || key === undefined) return undefined;
        handledPick.current = pickMissing;
        const frame = requestAnimationFrame(() => {
            const pill = rootRef.current?.querySelector<HTMLElement>("[data-well-pill][data-missing]");
            const trigger = pill?.querySelector<HTMLButtonElement>("[data-pill-field], [data-pill-open]");
            if (trigger !== null && trigger !== undefined) {
                trigger.focus({ preventScroll: true });
                trigger.click();
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [pickMissing, key]);
    // An edit of what it holds: the content written whole, one gesture of the canvas.
    const edit = useCallback((content: Content) => {
        if (key === undefined) return;
        try {
            onRequest({ key, change: variant("field", { name: "content", value: encodeContent(content) }) });
        } catch (err) {
            console.error("[Studio.Builder] the inspector's edit failed:", err);
        }
    }, [key, onRequest]);
    const editText = useCallback((text: Text) => edit(variant("text", text)), [edit]);
    const editVisual = useCallback((visual: Visual) => edit(variant("visual", visual)), [edit]);
    if (selection === undefined) return <InspectorEmpty phone={phone !== undefined} />;
    const content = selection.cell.content;
    return (
        <ConfigureFoldsProvider folds={folds ?? ownFolds}>
            <Box ref={rootRef} css={styles.root} data-studio-inspector="" data-studio-configure="">
                <InspectorHead selection={selection} phone={phone} />
                {content.type === "component" && <ComponentInfo selection={selection} />}
                {content.type === "text" && <TextEditor text={content.value} saved={saved?.type === "text" ? saved.value : undefined} onEdit={editText} />}
                {content.type === "visual" && (
                    <VisualEditor placement={selection.key} title={selection.cell.title.type === "some" ? selection.cell.title.value : undefined} visual={content.value} saved={saved} sources={value.sources} editors={value.editors} pages={pages}
                        placements={placements} dnd={dnd} onEdit={editVisual} onLink={onLink} />
                )}
            </Box>
        </ConfigureFoldsProvider>
    );
});

/** What a developer's component shows: what its code reads, its description under the lock, and the footer. */
function ComponentInfo({ selection }: { selection: Selection }) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const component = selection.content.type === "component" ? selection.content.value : undefined;
    if (component === undefined) return null;
    const description = component.description.type === "some" ? component.description.value : undefined;
    return (
        <>
            <Box css={styles.data} data-inspector="data">
                <Box as="span" css={styles.eyebrow}>{m.data()}</Box>
                {component.reads.length > 0 ? (
                    <Box as="ul" css={styles.reads} aria-label={m.data()}>
                        {component.reads.map((name, at) => <Box as="li" key={at} css={styles.read}>{name}</Box>)}
                    </Box>
                ) : (
                    <Box as="span" css={styles.noReads}>{m.readsNothing()}</Box>
                )}
            </Box>
            <Box css={styles.config} data-inspector="config">
                <Box css={styles.configHead}>
                    <Box as="span" css={styles.eyebrow}>{m.configuration()}</Box>
                    <Box as="span" css={styles.lockNote}>
                        <FontAwesomeIcon icon={faLock} />
                        {m.fixedByDeveloper()}
                    </Box>
                </Box>
                <Box as="p" css={styles.description} data-empty={description === undefined ? "" : undefined}>
                    {description ?? m.noDescription()}
                </Box>
            </Box>
            <Box css={styles.footer} data-inspector="footer">
                <FontAwesomeIcon icon={faLock} />
                {m.published()}
            </Box>
        </>
    );
}

/**
 * One field of the Configure tab: its label over its control, its hint under it; tinted while an edit changed it. A field
 * that is its whole section — the Filter, the Alerts — shows no label under the section's heading, which says it (#1961);
 * its group is still named by it.
 */
function Fld({ label, part, changed, hint, heading, children }: {
    label: string; part: string; changed?: string | undefined; hint?: string | undefined; heading?: boolean | undefined; children: ReactNode;
}) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    return (
        <Box css={styles.fld} data-configure={part} data-changed={changed} role="group" aria-label={label}>
            {heading !== true && <Box as="span" css={styles.fldLabel} aria-hidden>{label}</Box>}
            {children}
            {hint !== undefined && <Box as="span" css={styles.fldHint} data-configure-hint="">{hint}</Box>}
        </Box>
    );
}

// ── A text block ─────────────────────────────────────────────────────────────

/**
 * A text block's body, a box of paragraphs: what is typed is one edit as the
 * keyboard leaves it, never one a key.
 */
function BodyArea({ text, onCommit }: { text: string; onCommit: (text: string) => void }) {
    const typed = useRef(text);
    useEffect(() => { typed.current = text; }, [text]);
    const value = useMemo((): TextareaValue => ({
        ...TEXTAREA,
        value: text,
        rows: some(5n),
        autoresize: some(true),
        onChange: some((next: string) => { typed.current = next; return null; }),
        onBlur: some(() => {
            if (!stringEqual(typed.current, text)) onCommit(typed.current);
            return null;
        }),
    }), [text, onCommit]);
    return <EastChakraTextarea value={value} />;
}

/** A text block's heading and body, a form over its struct, each changed from what is saved tinted. */
function TextEditor({ text, saved, onEdit }: { text: Text; saved: Text | undefined; onEdit: (text: Text) => void }) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const specs = useMemo(() => Fields.specs(StudioTextType, {
        heading: Fields.text({ label: m.textHeading() }),
        body: Fields.text({ label: m.textBody() }),
    }), [m]);
    const renderControl = useCallback((spec: FieldSpecValue, change: (value: unknown) => void) => (
        stringEqual(spec.path[0] ?? "", "body") ? <BodyArea text={text.body} onCommit={change} /> : undefined
    ), [text.body]);
    const onChange = useCallback((path: readonly string[], value: unknown) => {
        const next = { ...text, [path[0] ?? ""]: value };
        if (!isText(next)) return m.cannotSet({ label: path[0] ?? "" });
        onEdit(next);
        return undefined;
    }, [text, onEdit, m]);
    return (
        <Box css={styles.part} data-configure="text">
            {/* A block not saved yet differs everywhere: its baseline holds nothing. */}
            <FieldForm specs={specs} value={text} baseline={saved ?? {}} renderControl={renderControl} onChange={onChange} />
        </Box>
    );
}

// ── A visual ─────────────────────────────────────────────────────────────────

/** Props of {@link VisualEditor}. */
interface VisualEditorProps {
    placement: string;
    /** The placement's own title; `undefined` for one with none. */
    title: string | undefined;
    placements: readonly ConfigurePlacement[];
    visual: Visual;
    saved: Content | undefined;
    sources: readonly Source[];
    editors: readonly StudioViewEditor[];
    pages: readonly ConfigurePage[];
    dnd: WellsDnd;
    onEdit: (visual: Visual) => void;
    onLink: ((placement: string) => void) | undefined;
}

/** A visual's stack: its source, its view and kind, its wells, its own filter, its options, its axes, its click and the visual it follows, its alerts and its source's fields. */
function VisualEditor({ placement, title, placements, visual, saved, sources, editors, pages, dnd, onEdit, onLink }: VisualEditorProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const east = studioEast();
    // What an edit changed from what is saved, until the page is saved (EDT-10): a control tinted names its part.
    const parts = useMemo(() => changedParts(saved, variant("visual", visual)), [saved, visual]);
    const changed = (part: string) => (parts.has(part) ? part : undefined);
    const source = sources.find((s) => stringEqual(s.key, visual.source));
    const fields = useMemo(() => [...(source?.fields ?? [])], [source]);
    // The chart as its tile's answer drew it: the series it drew nothing of (#1959), and what each axis draws (#1960).
    const model = useChartModel(placement, visual, source);
    const at = kindStruct(visual.view);
    const editor = kindEditor(visual.view, editors);
    const viewEditor = editors.find((v) => stringEqual(v.view, visual.view.type));
    // Another kind, its wells that fit carried over; another view's first kind, empty — one gesture either way.
    const switchTo = (kind: StudioKind) => onEdit({ ...visual, view: east.switchedView(visual.view, kind, fields) });
    const onView = useCallback((view: Visual["view"]) => onEdit({ ...visual, view }), [visual, onEdit]);
    // The fields its wells hold: what the Fields list checks (EDT-3).
    const placed = useMemo(() => (editor === undefined ? [] : placedFields(visual.view, editor)), [visual.view, editor]);
    const views = editors.map((v) => ({ key: v.view, label: v.label, icon: v.icon, disabled: v.kinds.length === 0 }));
    const kinds = viewEditor === undefined ? [] : viewEditor.kinds.map((k) => ({ key: k.kind.type, label: k.label, icon: k.icon }));
    // The options' baseline: what the saved kind held of each — an option a change of kind carried over is no change.
    const baseline = useMemo(() => savedKindFields(saved?.type === "visual" ? saved.value.view : undefined, visual.view), [saved, visual.view]);
    const specs = useMemo(() => (editor === undefined ? [] : optionSpecs(editor)), [editor]);
    const onOption = useCallback((path: readonly string[], value: unknown) => {
        const field = path[0] ?? "";
        try {
            onEdit({ ...visual, view: withKindField(visual.view, field, value) });
            return undefined;
        } catch {
            return m.cannotSet({ label: specs.find((spec) => stringEqual(spec.path[0] ?? "", field))?.label ?? field });
        }
    }, [visual, onEdit, m, specs]);
    // A group of icons says what its chosen kind is for under it; one of names needs no more.
    const iconic = kinds.length > 3;
    const kindLabel = viewEditor?.kinds.find((k) => at !== undefined && stringEqual(k.kind.type, at.kind))?.label;
    // What the closed Display says: each option its kind's empty view holds otherwise (#1961).
    const empty = useMemo(() => (editor === undefined ? undefined : east.emptyView(editor.kind)), [east, editor]);
    const displaySaid = useMemo(() => (editor === undefined || empty === undefined ? [] : optionWords(editor, specs, visual.view, empty, m)), [editor, specs, visual.view, empty, m]);
    // What the closed Clicks and links says: a click other than its view's own, and the visual it follows.
    const clicksSaid = clickWords(visual, pages, placements, m);
    return (
        <>
            <Box css={styles.part} data-configure-section="kind">
                <Fld label={m.source()} part="source" changed={changed("source")}>
                    <SourcePicker sources={sources} current={visual.source} onPick={(key) => onEdit({ ...visual, source: key })} />
                </Fld>
                <Fld label={m.view()} part="view" changed={changed("view")} hint={m.viewHint()}>
                    <SegStrip label={m.view()} name="views" options={views} current={visual.view.type} onPick={(key) => {
                        const first = editors.find((v) => stringEqual(v.view, key))?.kinds[0];
                        if (first !== undefined) switchTo(first.kind);
                    }} />
                </Fld>
                {kinds.length > 1 && viewEditor !== undefined && (
                    <Fld label={viewEditor.label} part="kind" changed={changed("kind")}
                        hint={iconic && at !== undefined && kindLabel !== undefined ? m.kindHint({ label: kindLabel, kind: at.kind }) : undefined}>
                        <SegStrip label={m.kind()} name="kinds" options={kinds} current={at?.kind} onPick={(key) => {
                            const kind = viewEditor.kinds.find((k) => stringEqual(k.kind.type, key))?.kind;
                            if (kind !== undefined) switchTo(kind);
                        }} />
                    </Fld>
                )}
            </Box>
            {editor !== undefined && (
                <StudioWells key={`wells:${placement}`} view={visual.view} editor={editor} source={source} sourceKey={visual.source} changed={parts} dnd={dnd} onView={onView}
                    undrawn={model?.undrawn} />
            )}
            <StudioOwnFilter placement={placement} visual={visual} source={source} onEdit={onEdit}
                field={({ label, part, hint, heading, children }) => <Fld key={label} label={label} part={part} changed={changed(part)} hint={hint} heading={heading}>{children}</Fld>} />
            {specs.length > 0 && at !== undefined && (
                <ConfigureSection name="options" label={m.display()} said={displaySaid}>
                    <Box css={styles.form} data-configure="options" role="group" aria-label={m.options()}>
                        <FieldForm specs={specs} value={at.struct} baseline={baseline} renderControl={withDeckStatuses(segControls(at.struct), at.struct, visual, source)} onChange={onOption} />
                    </Box>
                </ConfigureSection>
            )}
            <StudioAxes key={`axes:${placement}`} visual={visual} source={source} saved={baseline["axes"]} changed={changed("axes")} drawn={model?.axes} onEdit={onEdit} />
            <ConfigureSection name="clicks" label={m.clicksAndLinks()} said={clicksSaid}>
                <ClickPicker click={visual.click} changed={changed("click")} pages={pages} onPick={(click) => onEdit({ ...visual, click })} />
                <StudioFollows placement={placement} visual={visual} placements={placements} sources={sources} onEdit={onEdit}
                    onLink={onLink === undefined ? undefined : () => onLink(placement)}
                    field={({ label, part, hint, children }) => <Fld key={label} label={label} part={part} changed={changed(part)} hint={hint}>{children}</Fld>} />
            </ConfigureSection>
            {/* Its alerts: the record's, another visual's in another's place. */}
            <StudioVisualAlerts key={`alerts:${placement}`} placement={placement} visual={visual} title={title} source={source}
                field={({ label, part, hint, heading, children }) => <Fld key={label} label={label} part={part} hint={hint} heading={heading}>{children}</Fld>} />
            {source !== undefined && (
                <StudioFieldsList source={source} placed={placed} library={dnd.fields} />
            )}
        </>
    );
}

/**
 * What a closed Display says (#1961): each option set otherwise than its kind's
 * empty view holds it, in its order, mid-sentence — a choice by its name
 * (`legend hidden`), a yes by the option's (`donut`), a no or a cleared option
 * as none (`no total row`), any other by the option's name alone.
 */
function optionWords(editor: StudioKindEditor, specs: readonly FieldSpecValue[], view: Visual["view"], empty: Visual["view"], m: StudioMessages): string[] {
    const struct = kindStruct(view).struct;
    return editor.options.flatMap((option) => {
        const value = struct[option.field];
        let same: boolean;
        try {
            same = sameView(withKindField(empty, option.field, value), empty);
        } catch {
            same = false;
        }
        if (same) return [];
        const name = option.label.toLowerCase();
        const spec = specs.find((held) => held.path.length === 1 && stringEqual(held.path[0] ?? "", option.field));
        const held = spec?.optional === true ? (isVariant(value) && stringEqual(value.type, "some") ? value.value : undefined) : value;
        if (held === undefined) return [m.optionOff({ option: name })];
        if (spec?.editor.type === "select" && isVariant(held)) {
            const choice = spec.editor.value.find((offered) => stringEqual(offered.case, held.type));
            return [choice === undefined ? name : m.optionSaid({ option: name, choice: choice.label.toLowerCase() })];
        }
        if (isValueOf(held, BooleanType)) return [held ? name : m.optionOff({ option: name })];
        return [name];
    });
}

/** What a click on a visual does unless it says otherwise (e3-ui's own rule): a table, a list or a deck selects; a chart or a KPI filters. */
function ownClick(view: Visual["view"]): "select" | "filter" {
    switch (view.type) {
        case "table": case "list": case "deck": return "select";
        case "chart": case "kpi": return "filter";
    }
}

/** What a closed Clicks and links says (#1961): a click other than its view's own (`opens Region detail`), and the visual it follows (`follows Regions`). */
function clickWords(visual: Visual, pages: readonly ConfigurePage[], placements: readonly ConfigurePlacement[], m: StudioMessages): string[] {
    const click = visual.click;
    const opened = click.type === "open" ? click.value : undefined;
    const page = opened === undefined ? "" : pages.find((p) => keyEqual(p.key, opened))?.title ?? opened.page;
    const follow = visual.follow.type === "some" ? visual.follow.value : undefined;
    const leader = follow === undefined ? undefined : placements.find((placed) => stringEqual(placed.cell.key, follow.leader))?.name;
    return [
        ...(stringEqual(click.type, ownClick(visual.view)) ? [] : [m.clickSaid({ click: click.type, page })]),
        ...(follow === undefined ? [] : [leader === undefined ? m.followRemoved() : m.followsLeader({ leader })]),
    ];
}

// ── A chart's axes (#1960) ───────────────────────────────────────────────────

/** An axis of a chart, as its Axes section names it. */
type AxisName = "value" | "x" | "left" | "right" | "y";

/**
 * What an axis form's settings are of, which its help says: a measure axis, a scatter's x — a measure axis of four
 * ticks — or a number x axis: a line's, an area's or a combo's x that groups by a number (#1960).
 */
type AxisFormKind = "measure" | "scatter" | "number";

/**
 * One group of a chart's Axes section: an axis, and what it is — an axis set as a measure axis is, held under `field` of
 * the chart's `axes`; a combo's right axis; or a time axis's span.
 */
type AxisGroup =
    | { readonly name: AxisName; readonly field: string; readonly kind: "measure"; readonly axis: StudioAxis; readonly form: AxisFormKind }
    | { readonly name: "right"; readonly kind: "right"; readonly axis: StudioRightAxis }
    | { readonly name: "x"; readonly kind: "span"; readonly span: StudioAxisSpan };

/**
 * A chart's axes, as its Axes section's groups, in its order — its x first, where it has one to set, then its measure
 * axes: none for a pie, or a visual that is no chart. A line's, an area's and a combo's x is a group of the axis it can
 * stand on (`alongAxis`): a number axis — the chart's `axes.number`, set as a measure axis is — or a time axis's span;
 * standing in bands — over names, or beside a combo's columns — it has nothing to set, and no group.
 */
function axisGroups(view: Visual["view"], source: Source | undefined): readonly AxisGroup[] {
    if (view.type !== "chart") return [];
    const chart = view.value;
    const measure = (name: AxisName, axis: StudioAxis, form: AxisFormKind = "measure", field: string = name): AxisGroup => ({ name, field, kind: "measure", axis, form });
    const along = (axes: { readonly x: StudioAxisSpan; readonly number: StudioAxis }): readonly AxisGroup[] => {
        switch (alongAxis(chart, source)) {
            case "number": return [measure("x", axes.number, "number", "number")];
            case "time": return [{ name: "x", kind: "span", span: axes.x }];
            case "band": return [];
        }
    };
    switch (chart.type) {
        case "column": case "bar": return [measure("value", chart.value.axes.value)];
        case "line": case "area": return [...along(chart.value.axes), measure("value", chart.value.axes.value)];
        case "combo": return [
            ...along(chart.value.axes), measure("left", chart.value.axes.left), { name: "right", kind: "right", axis: chart.value.axes.right },
        ];
        case "scatter": return [measure("x", chart.value.axes.x, "scatter"), measure("y", chart.value.axes.y)];
        case "pie": return [];
    }
}

/** Whether a measure axis has anything set. */
function axisSet(axis: StudioAxis): boolean {
    return axis.least.type === "some" || axis.greatest.type === "some" || axis.ticks.type === "some" || axis.zero.type !== "auto";
}

/** Whether a group of the Axes section has anything set: a right axis sharing the left's scale has. */
function groupSet(group: AxisGroup): boolean {
    switch (group.kind) {
        case "measure": return axisSet(group.axis);
        case "right": return group.axis.type === "shared" || axisSet(group.axis.value);
        case "span": return group.span.start.type === "some" || group.span.end.type === "some";
    }
}

/** Whether a value is a combo's right axis — `isValueOf`, which TypeScript then reads it as. */
function isRightAxis(value: unknown): value is StudioRightAxis {
    return isValueOf(value, StudioRightAxisType);
}

/** An axis as the saved chart's axes hold it under a field of them — what `savedKindFields` kept of them, at their type — or none. */
function savedAxis(saved: unknown, field: string): unknown {
    return (saved as Readonly<Record<string, unknown>> | undefined)?.[field];
}

/**
 * A part an author Sets (#1960): one none until now, given a value, starts at what its axis draws in its tile's answer —
 * so pressing Set changes nothing on the chart, and the author edits from the number they see. Any other edit, or one
 * where the tile has no answer yet, is as given.
 *
 * @param was - The part as it stands
 * @param next - Its next value, as the form gives it
 * @param drawn - What its axis draws there; `undefined` where the tile has no answer, or the axis no scale
 * @returns Its next value
 */
function startedAt(was: unknown, next: unknown, drawn: number | bigint | Date | undefined): unknown {
    if (drawn === undefined) return next;
    for (const [type, inner] of [[OptionFloat, FloatType], [OptionInteger, IntegerType], [OptionDateTime, DateTimeType]] as const) {
        if (isOption(was, type) && was.type === "none" && isOption(next, type) && next.type === "some" && isValueOf(drawn, inner)) return some(drawn);
    }
    return next;
}

/** Whether a value is an option of a part's type — `isValueOf`, which TypeScript then reads it as. */
function isOption(value: unknown, type: typeof OptionFloat | typeof OptionInteger | typeof OptionDateTime): value is ValueTypeOf<typeof type> {
    return isValueOf(value, type);
}

/** What a measure axis draws of one part of it: its lowest tick, its highest, or how many; `undefined` for any other part. */
function drawnPart(drawn: DrawnMeasure | undefined, part: string): number | bigint | undefined {
    if (drawn === undefined) return undefined;
    if (stringEqual(part, "least")) return drawn.least;
    if (stringEqual(part, "greatest")) return drawn.greatest;
    if (stringEqual(part, "ticks")) return BigInt(drawn.ticks);
    return undefined;
}

/**
 * A chart's Axes section (#1960): a heading that folds in place ({@link ConfigureSection}) — closed, which axes have
 * something set — over a group a axis, each a head over a form of its struct. Open as the placement is selected with an
 * axis set, until the author opens or closes it: then as left, across selections (#1961). Each edit writes the chart's
 * axes whole: one gesture, as any option's; a part Set starts at what its axis draws (`drawn`). Its x is the group of
 * the axis it can stand on (`source`), the section's first: a number's set as a measure axis is, a date's a time axis's
 * span, and none where it stands in bands.
 */
function StudioAxes({ visual, source, saved, changed, drawn, onEdit }: {
    visual: Visual; source: Source | undefined; saved: unknown; changed: string | undefined; drawn: DrawnAxes | undefined; onEdit: (visual: Visual) => void;
}) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const groups = axisGroups(visual.view, source);
    const said = groups.filter(groupSet).map((group) => m.axisWord({ axis: group.name }));
    // How it starts: as the placement is selected — the section is drawn again for each.
    const [start] = useState(said.length > 0);
    const axes = kindStruct(visual.view).struct["axes"];
    // One axis's next value, under its field of the chart's axes, which are written whole.
    const onAxis = useCallback((field: string, name: AxisName, value: unknown): string | undefined => {
        try {
            onEdit({ ...visual, view: withKindField(visual.view, "axes", { ...(axes as Record<string, unknown>), [field]: value }) });
            return undefined;
        } catch {
            return m.cannotSet({ label: m.axisName({ axis: name }) });
        }
    }, [visual, axes, onEdit, m]);
    if (groups.length === 0) return null;
    return (
        <ConfigureSection name="axes" label={m.axes()} said={said} start={start} changed={changed}>
            {groups.map((group) => (
                <Box key={group.name} css={styles.form} role="group" aria-label={m.axisName({ axis: group.name })} data-configure-axis={group.name}>
                    <Box as="span" css={styles.lbl} data-fields-group="">{m.axisName({ axis: group.name })}</Box>
                    {group.kind === "measure" && (
                        <AxisForm axis={group.axis} saved={savedAxis(saved, group.field)} form={group.form} drawn={drawn?.[group.name]} onAxis={(axis) => onAxis(group.field, group.name, axis)} />
                    )}
                    {group.kind === "right" && <RightAxisForm axis={group.axis} saved={savedAxis(saved, "right")} drawn={drawn?.right} onAxis={(axis) => onAxis("right", "right", axis)} />}
                    {group.kind === "span" && <SpanForm span={group.span} saved={savedAxis(saved, "x")} drawn={drawn?.span} onAxis={(span) => onAxis("x", "x", span)} />}
                </Box>
            ))}
        </ConfigureSection>
    );
}

/**
 * A measure axis's form: its least, its greatest, whether it starts at zero, and its ticks — each Set at what the axis
 * draws, a least not under its greatest refused. A number x axis is set by the same four, its help saying what they are
 * along x (`form`).
 */
function AxisForm({ axis, saved, form, drawn, onAxis }: {
    axis: StudioAxis; saved: unknown; form: AxisFormKind; drawn: DrawnMeasure | undefined; onAxis: (axis: StudioAxis) => string | undefined;
}) {
    const m = useStudioMessages();
    const specs = useMemo(() => Fields.specs(StudioAxisType, {
        least: Fields.number({ label: m.axisLeast(), help: m.axisFits() }),
        greatest: Fields.number({ label: m.axisGreatest(), help: m.axisFits() }),
        zero: Fields.select({ label: m.axisZero(), help: m.axisZeroHelp({ number: form === "number" }), labels: { auto: m.axisZeroName({ zero: "auto" }), include: m.axisZeroName({ zero: "include" }), omit: m.axisZeroName({ zero: "omit" }) } }),
        ticks: Fields.number({ label: m.axisTicks(), help: m.axisTicksHelp({ axis: form }), min: 2n, max: 10n }),
    }), [m, form]);
    const renderControl = useMemo(() => segControls(axis), [axis]);
    const onChange = useCallback((path: readonly string[], value: unknown) => {
        const part = path[0] ?? "";
        const next = { ...axis, [part]: startedAt((axis as Readonly<Record<string, unknown>>)[part], value, drawnPart(drawn, part)) };
        if (!isValueOf(next, StudioAxisType)) return m.cannotSet({ label: part });
        if (next.least.type === "some" && next.greatest.type === "some" && compareFloat(next.least.value, next.greatest.value) >= 0) return m.axisBoundsRefused();
        return onAxis(next);
    }, [axis, drawn, onAxis, m]);
    return <FieldForm specs={specs} value={axis} baseline={saved} renderControl={renderControl} onChange={onChange} refusesBreaches />;
}

/**
 * A combo's right axis's form: its scale, its own or its left axis's — tinted while it is not the saved chart's, as a
 * field of a form is — and, its own, a measure axis's form.
 */
function RightAxisForm({ axis, saved, drawn, onAxis }: {
    axis: StudioRightAxis; saved: unknown; drawn: DrawnMeasure | undefined; onAxis: (axis: StudioRightAxis) => string | undefined;
}) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const options = [{ key: "own", label: m.axisScaleName({ shared: false }) }, { key: "shared", label: m.axisScaleName({ shared: true }) }];
    const savedOwn = isRightAxis(saved) && saved.type === "own" ? saved.value : undefined;
    // A chart not saved yet has no scale to differ from, as its form has no baseline.
    const scaleChanged = isRightAxis(saved) && !stringEqual(saved.type, axis.type);
    return (
        <>
            <Box css={styles.fld} data-configure="axis-scale" data-changed={scaleChanged ? "axis-scale" : undefined} role="group" aria-label={m.axisScale()}>
                <Box as="span" css={styles.fldLabel} aria-hidden>{m.axisScale()}</Box>
                <SegStrip label={m.axisScale()} name="scale" options={options} current={axis.type}
                    onPick={(key) => { onAxis(stringEqual(key, "shared") ? variant("shared", null) : variant("own", NO_AXIS)); }} />
            </Box>
            {axis.type === "own" && <AxisForm axis={axis.value} saved={savedOwn} form="measure" drawn={drawn} onAxis={(own) => onAxis(variant("own", own))} />}
        </>
    );
}

/** A time axis's span's form: its start and its end, each a date — each Set at the date the axis draws there, a start not before its end refused. */
function SpanForm({ span, saved, drawn, onAxis }: {
    span: StudioAxisSpan; saved: unknown; drawn: DrawnSpan | undefined; onAxis: (span: StudioAxisSpan) => string | undefined;
}) {
    const m = useStudioMessages();
    const specs = useMemo(() => Fields.specs(StudioAxisSpanType, {
        start: Fields.date({ label: m.axisStart(), help: m.axisStartHelp(), precision: "date" }),
        end: Fields.date({ label: m.axisEnd(), help: m.axisEndHelp(), precision: "date" }),
    }), [m]);
    const onChange = useCallback((path: readonly string[], value: unknown) => {
        const part = path[0] ?? "";
        const at = drawn === undefined ? undefined : stringEqual(part, "start") ? drawn.start : stringEqual(part, "end") ? drawn.end : undefined;
        const next = { ...span, [part]: startedAt((span as Readonly<Record<string, unknown>>)[part], value, at) };
        if (!isValueOf(next, StudioAxisSpanType)) return m.cannotSet({ label: part });
        if (next.start.type === "some" && next.end.type === "some" && compareDateTime(next.start.value, next.end.value) >= 0) return m.axisSpanRefused();
        return onAxis(next);
    }, [span, drawn, onAxis, m]);
    return <FieldForm specs={specs} value={span} baseline={saved} onChange={onChange} />;
}

/** A visual's source: its picker, the sources the surface lists in a Chooser, each with its icon and what one row is. */
function SourcePicker({ sources, current, onPick }: { sources: readonly Source[]; current: string; onPick: (key: string) => void }) {
    const m = useStudioMessages();
    const source = sources.find((s) => stringEqual(s.key, current));
    const sections = useMemo((): ChooserSection[] => [{
        label: m.sourcesListed(),
        options: sources.map((s) => ({
            key: s.key, label: s.name, icon: ["fas", s.icon as IconName] as const,
            line: s.description.type === "some" ? s.description.value : undefined,
            state: stringEqual(s.key, current) ? "current" : "enabled",
        })),
    }], [sources, current, m]);
    return (
        <PickBox label={m.source()} said={source?.name ?? current} icon={source === undefined ? undefined : ["fas", source.icon as IconName]}
            sections={sections} placeholder={m.findSource()} data={{ "data-configure-source": current }}
            onChoose={(key) => {
                if (!stringEqual(key, current)) onPick(key);
            }} />
    );
}

/**
 * What a click on a visual does — a select: filter this page, select it, or
 * nothing, then each of the project's pages, which the click opens. Under it,
 * while it opens one, what that does.
 */
function ClickPicker({ click, changed, pages, onPick }: { click: Click; changed: string | undefined; pages: readonly ConfigurePage[]; onPick: (click: Click) => void }) {
    const m = useStudioMessages();
    const opened = click.type === "open" ? click.value : undefined;
    const page = opened === undefined ? undefined : pages.find((p) => keyEqual(p.key, opened));
    const said = opened === undefined ? m.clickName({ click: click.type }) : m.openPage({ page: page?.title ?? opened.page });
    const sections = useMemo((): ChooserSection[] => [
        {
            label: m.onClick(),
            options: CLICKS.map((c) => ({ key: c, label: m.clickName({ click: c }), state: stringEqual(c, click.type) ? "current" as const : "enabled" as const })),
        },
        {
            label: m.clickName({ click: "open" }),
            options: pages.map((p) => ({
                key: `${PAGE}${p.key.page}`, label: p.title, line: p.key.page,
                state: opened !== undefined && keyEqual(p.key, opened) ? "current" as const : "enabled" as const,
            })),
        },
    ].filter((section) => section.options.length > 0), [pages, opened, click.type, m]);
    const choose = (key: string) => {
        if (key.startsWith(PAGE)) {
            const chosen = pages.find((p) => stringEqual(p.key.page, key.slice(PAGE.length)));
            if (chosen !== undefined && (opened === undefined || !keyEqual(chosen.key, opened))) onPick(variant("open", chosen.key));
            return;
        }
        const to = CLICKS.find((c) => stringEqual(c, key));
        if (to === undefined || stringEqual(to, click.type)) return;
        onPick(to === "filter" ? variant("filter", null) : to === "select" ? variant("select", null) : variant("none", null));
    };
    return (
        <Fld label={m.onClick()} part="click" changed={changed} hint={opened === undefined ? undefined : m.clickOpens()}>
            <PickBox label={m.onClick()} said={said} icon={opened === undefined ? undefined : faArrowUpRightFromSquare}
                sections={sections} placeholder={m.findPage()} data={{ "data-configure-click": click.type, "data-configure-page": opened?.page }}
                onChoose={choose} />
        </Fld>
    );
}
