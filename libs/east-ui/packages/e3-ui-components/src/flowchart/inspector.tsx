/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Flowchart's inspector (#1504, `Flowchart Records Spec.md` R13, R15–R17):
 * its end pane — on unless `inspector={false}` — its tabs Details and Issues,
 * Issues with its count; collapsed, a rail with its icon, the issues' count
 * and what is selected.
 *
 * Details shows what is selected: a row of the app's, under its head — its
 * kind's name and the name the Flowchart gives it everywhere (`State · SCN`,
 * `Transition · DSP → DLV`), and a Pending or New chip while its drafts hold
 * it otherwise than its record. A state's and a transition's head is followed
 * by the reads its kind's details show there, in their order and in full
 * (`details-pane.tsx`, R35, R36) — then:
 *
 * - **a state**: its key, printed — a new state's the viewer's to change until
 *   Save, the transitions naming it following (R9), in the form's own editor
 *   for its key type: a struct key's fields, a date's input, a number's
 *   (#1549), a key of several parts typed a part at a time and taken whole by
 *   Set key (#1581, `shared/schedule/key-draft.tsx`); a key its kind builds
 *   from the row is printed — its label and its lane,
 *   the lane chosen from the lanes, each written as the canvas's rename and
 *   move write them (R8); its kind's form over the fields no role writes, or
 *   its kind's own Details in the form's place; Duplicate and Delete; and its
 *   transitions, In, Out and In place, each with its volume and each a control
 *   that selects it. A key no state is keyed by — an unresolved end, its ghost
 *   — says so, with its transitions;
 * - **a transition**: its ends, each chosen from the states drawn, and its
 *   decision, chosen from the decisions, written as a retarget writes them;
 *   its kind's form or own Details; Delete; and its evidence, read only. Its
 *   key is minted and never drawn;
 * - **a decision**: its key, printed; its kind's form or own Details; Delete;
 *   and the transitions it governs;
 * - **a lane**, which a click on its header selects: its key — a new lane's the
 *   viewer's to change until Save, its states following — and its label; its
 *   kind's form or own Details; how many states it holds; and Delete, off
 *   while it holds any, saying why;
 * - **several states**: how many; a lane every one moves to; and Delete;
 * - **nothing**: the flowchart, as the Schematic's names its drawing (R15) —
 *   the lanes, states, transitions and decisions it holds, counted; its
 *   transitions planned · observed · unresolved; each record's last save and
 *   who made it; and its hints.
 *
 * Every list Details chooses from — a state's lane, a transition's ends and
 * its decision, the lane several states move to — offers its rows in their
 * keys' order at their kind's key type (#1584): never the drawing's, where a
 * state second in its lane comes after every lane's first, nor their texts',
 * where 10 comes before 9.
 *
 * A key is said as its row draws it, a composite record's inside its source
 * (`KindKeys.drawnOfText`, east-workspace#2079); of a list's choices, two that
 * read the same each say their source too.
 *
 * Every edit is one step of the history, through the gestures the canvas
 * makes (`edits.ts`): a role through its kind's `write`, a field of the form
 * through its kind's `set`, and the row an own Details hands back, whole. A
 * field its drafts changed is tinted against its record. Read only — a kind
 * bound read only, or the Flowchart `readOnly` (R13) — Details prints every
 * field and edits none, an own Details giving way to the form; while a record
 * takes no edit — a Save in flight, or what the canvas draws standing in while
 * a new narrowing is read — its controls are off. A field's edit refused leaves
 * the field showing what its row holds: one the Flowchart says why of — a key
 * typed that a row stands under already, or left empty; a key its fields build
 * that another row holds; a row that would move while what may name it isn't
 * held — says so under the field, as the footer does, the keyboard where the
 * edit left it (`FieldForm`'s refusal); one refused with nothing to say — its
 * kind's own `set` or `write` refusing it — draws its form again. A key whose
 * row a draft deletes is free (#1581). A number a row holds outside its
 * field's bounds is said in the tone the row's Save stands in (#1585): a
 * warning as stored, an error once its record's session refuses the row's
 * change, holding Save. A field its record's session's refusal names — the
 * app's check of the row's change, a new row's key still to be typed — takes
 * the warn wash and says the refusal's words under it (ruled 13 Nov 2026):
 * Details lists no issue, so the field itself says why it is named. An issue
 * gone to, from the toolbar or from its line in
 * Issues, puts the keyboard in the field it names, the inspector opened at
 * Details where it is collapsed or at Issues.
 *
 * Details keeps the keyboard (#1398): a control that goes with the view it
 * belongs to — Delete, which leaves nothing selected; Duplicate and a
 * transition's line, which select another; a refused edit's form drawn again
 * — leaves the focus on the heading of the view drawn in its place
 * (`../shared/focus-home.ts`), never on the page's body.
 *
 * While a view's head has scrolled wholly out of the pane's body, a compact
 * bar at the body's top says what the view shows — the head's eyebrow and its
 * name, the eyebrow alone where the head has none, or how many states are
 * selected (east-ui-components' `PinnedBar`, 8 Dec 2026).
 *
 * Issues (R16) lists the Flowchart's issues (`issues.ts`), each a control that
 * selects what it names and brings it into view, the field it names taking
 * the keyboard in its Details, as the toolbar's issue gone to puts it there:
 * the viewer lands where the issue is fixed, not left on Issues. An issue of
 * an unsaved change the narrowing hides says on a line of its own which of the
 * rail's choices hide it, asked of e3 through its source's hidden pick, and Go
 * to issue on it is the frame's hidden pick: those choices cleared, then
 * selected once it is drawn (R11).
 *
 * Its look is the `flowchartInspector` recipe's, the form's `fieldForm`'s and
 * the buttons the shared `button`'s; the pane — its tab row, its collapse
 * control and its rail — is the Dock's.
 *
 * @packageDocumentation
 */

import { Fragment, memo, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Box, chakra, useRecipe, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import {
    DateTimeType, IntegerType, OptionType, StringType, StructType, equalFor, none, some, type option,
} from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui/internal";
import {
    BannerView, EastChakraComponent, FieldForm, fieldFormMessages, getSomeorUndefined, type BuilderFrameDock, type FieldFormWords, type FieldOption,
} from "@elaraai/east-ui-components";
import { FrameDrawer, PinnedBar } from "@elaraai/east-ui-components/internal";
import { breachTone } from "../shared/bounds.js";
import { FOCUS_HOME_PROPS, useFocusHome, viewSubject } from "../shared/focus-home.js";
import { lockText } from "../shared/lock.js";
import { useFieldAsk } from "../shared/schedule/field-ask.js";
import { askHiding, hiddenLine, hiddenOf, type RowHidden, type RowHiding, type SourceHiding } from "../shared/schedule/hidden.js";
import type { HiddenPicks } from "../shared/schedule/hidden-pick.js";
import { draftedRow, fieldWrite, rowCodec } from "../shared/schedule/records.js";
import { entryRefusals, refusedFields, type RefusedFields } from "../shared/schedule/refusals.js";
import type { FlowchartDetailsModel } from "./details.js";
import { FlowchartPaneReads } from "./details-pane.js";
import { kindOf, type FlowchartEditing } from "./editing.js";
import {
    deleteDecision, deleteLane, deleteLink, deleteStates, duplicateState, editLink, moveStates, rekey, renameLane, renameState, setFields, setRow,
    type FlowchartGesture, type FlowchartHolding, type GestureEdits,
} from "./edits.js";
import { KeySetButton, useKeyDraft, type KeyDraft } from "../shared/schedule/key-draft.js";
import { keyFieldSpecs, type KindKeys } from "../shared/schedule/kind-keys.js";
import type { FlowchartLastSaves } from "./footer.js";
import type { FlowchartIssue } from "./issues.js";
import type { FlowchartWords } from "./messages.js";
import {
    endsLabel, fmtVolume, ownLabel, rowLabel, type FlowchartModel, type FlowchartRow, type FlowchartRows, type FlowchartTransitionRoles, type FlowchartValue, type LinkClass,
} from "./model.js";
import type { FlowchartHeld, FlowchartSort } from "./read.js";
import type { FlowchartSelection } from "./selection.js";

type Styles = Record<string, SystemStyleObject>;
/** A kind of any sort, as the payload carries it. */
type AnyKind = NonNullable<ReturnType<typeof kindOf>>;
/** An author's own Details, decoded: the row as bytes and its writer, to UI. */
type OwnDetails = Extract<AnyKind["inspector"], { type: "some" }>["value"];

/** The inspector open: the design system's 320px, as the Schematic's, the Plan's and the Sheet's are. */
const INSPECTOR_SIZE = "320px";

/** A form that takes no edit: read only. */
const NO_EDIT = (): void => {};
/** What a new row's form is tinted against: nothing — every field it has is a change. */
const NEW_ROW: Readonly<Record<string, unknown>> = {};

const stringEqual = equalFor(StringType);

/** A state's roles as its form edits them past its key, whose field is its key type's own (`keyFieldSpecs`): its label and its lane. */
const StateRolesForm = StructType({ label: StringType, lane: StringType });
/** A transition's roles as its form edits them: its ends and its decision. */
const TransitionRolesForm = StructType({ from: StringType, to: StringType, decision: OptionType(StringType) });
/** A lane's roles as its form edits them past its key: its label. */
const LaneRolesForm = StructType({ label: StringType });
/** A decision's key, as its form prints it. */
const DecisionKeyForm = StructType({ key: StringType });
/** A transition's evidence as its form prints it: the volume with its unit, the count, and when it was measured. */
const EvidenceForm = StructType({ volume: OptionType(StringType), count: OptionType(IntegerType), measured: OptionType(DateTimeType) });
/** Several states as the form moves them: the lane each goes to. */
const MoveForm = StructType({ lane: StringType });

/** A chip in a view's head: drafted since the record held it, new, a key no state is keyed by, a transition naming one. */
type Chip = "pending" | "new" | "noRow" | "unresolved";

/** What the inspector reads of the Flowchart. */
export interface FlowchartInspectorProps {
    /** The payload, decoded: each kind's name, form, own Details and row type. */
    readonly value: FlowchartValue;
    /** What the canvas draws, the drafts in place. */
    readonly model: FlowchartModel;
    /** The rows it draws, the drafts in place. */
    readonly rows: FlowchartRows;
    /** Each kind's stored rows the read holds: what a form is tinted against. */
    readonly held: FlowchartHeld;
    /** What is selected, as the canvas draws it. */
    readonly selection: FlowchartSelection | null;
    /** The editing: each record's session and drafts, and which kinds take an edit. */
    readonly editing: FlowchartEditing;
    /**
     * Records a gesture's edits as one step, as the canvas's are — what the gesture reads the latest the frame holds —
     * clearing the footer's refusal.
     *
     * @param gesture - The gesture
     * @param edits - Its edits, over what it reads; `undefined` where it makes none
     * @returns The edits recorded; `undefined` where nothing was
     */
    readonly act: (gesture: FlowchartGesture, edits: (holding: FlowchartHolding) => GestureEdits | undefined) => GestureEdits | undefined;
    /**
     * Records a form's edit as one step, as `act` does a gesture's: refused, why — the footer's words, which the form says
     * under its field too.
     *
     * @param gesture - The gesture
     * @param edits - Its edits, over what it reads; `undefined` where it makes none
     * @returns `true` once recorded; refused, why — or `false` where nothing says
     */
    readonly edit: (gesture: FlowchartGesture, edits: (holding: FlowchartHolding) => GestureEdits | undefined) => boolean | string;
    /** Says why an edit was refused, in the footer. */
    readonly refuse: (words: string) => void;
    /** Selects something, or nothing — a transition in a state's Details, an issue's row — bringing it into view unless `scroll` is `false`. */
    readonly reveal: (selection: FlowchartSelection | null, scroll?: boolean) => void;
    /** The Flowchart's issues, and its sessions'. */
    readonly issues: readonly FlowchartIssue[];
    /** Each source's hidden pick, by its kind: what an issue of a change the narrowing hides asks e3 which choices hide its row through. */
    readonly picks: HiddenPicks;
    /**
     * Goes to a change the narrowing hides — the frame's hidden pick, as Find's is: the choices hiding it cleared, and
     * selected once the narrowing they leave draws it.
     *
     * @param at - What the issue names
     * @param hidden - What hides it, as far as e3 has said; `undefined` where nothing does
     */
    readonly goToWaiting: (at: FlowchartSelection, hidden: readonly SourceHiding[] | undefined) => void;
    /**
     * Asks a row's Details for a field, which takes the keyboard there, the inspector opened at Details: what an issue's
     * line in Issues asks, as the toolbar's issue gone to does. Asked for none, any ask standing is dropped.
     *
     * @param sort - The row's kind
     * @param key - Its key
     * @param field - The field the issue names, by its form's key; none for an issue naming none
     */
    readonly ask: (sort: FlowchartSort, key: string, field: option<string>) => void;
    /** Why a row the Flowchart draws is locked, read only too (`../shared/lock.ts`); `undefined` for one that is not. */
    readonly locked: (sort: FlowchartSort, key: string) => string | undefined;
    /** Each record's last save, and who made it. */
    readonly saves: FlowchartLastSaves;
    /** The details: the reads a state's or a transition's Details shows after its head. */
    readonly details: FlowchartDetailsModel;
    /** Where an own Details keeps its own state. */
    readonly storageKey: string;
    /** The Flowchart's words. */
    readonly words: FlowchartWords;
}

/** Every view's props: the inspector's, and the recipe's styles. */
interface ViewProps extends FlowchartInspectorProps {
    readonly styles: Styles;
}

/** A row's view: the inspector's, and the key of what it shows. */
interface RowViewProps extends ViewProps {
    readonly at: string;
}

/** A kind's name, as the payload gives it: what one is called. */
function kindName(value: FlowchartValue, sort: FlowchartSort): string {
    return kindOf(value, sort)?.name ?? "";
}

/** A transition the canvas draws, by its key, its drafts in place. */
function transitionAt(rows: FlowchartRows, key: string): FlowchartRow<FlowchartTransitionRoles> | undefined {
    return rows.transitions.find((transition) => stringEqual(transition.key, key));
}

/**
 * What is selected, as the head and the collapsed rail name it — `State · SCN`,
 * `Transition · DSP → DLV`, `Decision · R`, `Lane · Sort`, `3 states` — by the
 * name Issues gives it too.
 *
 * @param props - The inspector's props
 * @param selection - What is selected
 * @returns Its name
 */
function whatOf(props: FlowchartInspectorProps, selection: FlowchartSelection): string {
    const { value, model, rows, words } = props;
    const m = words.m;
    switch (selection.kind) {
        case "state": return m.inspectorWhat({ what: "row", kind: value.states.name, name: rows.keys.states.drawnOfText(selection.key) });
        case "link": {
            const roles = transitionAt(rows, selection.key)?.roles;
            return m.inspectorWhat({ what: "row", kind: kindName(value, "transitions"), name: roles === undefined ? rows.keys.transitions.drawnOfText(selection.key) : endsLabel(rows.keys, roles) });
        }
        case "trigger": return m.inspectorWhat({ what: "row", kind: kindName(value, "decisions"), name: model.triggers.get(selection.key)?.letter ?? rows.keys.decisions.drawnOfText(selection.key) });
        case "lane": return m.inspectorWhat({ what: "row", kind: kindName(value, "lanes"), name: rowLabel(model, "lanes", selection.key) });
        case "states": {
            const n = selection.keys.length;
            return m.inspectorWhat({ what: "several", n, count: words.number(n), name: value.states.name.toLocaleLowerCase(words.locale) });
        }
    }
}

/**
 * The inspector pane, as `BuilderFrame` draws it — see the module docs.
 *
 * @param props - The payload, what the canvas draws, what is selected, the editing, the issues, the saves and the words
 * @returns The pane — 320px wide, its collapsed state kept per viewer — or `undefined`, no pane, given `inspector={false}`
 */
export function flowchartInspectorPane(props: FlowchartInspectorProps): BuilderFrameDock | undefined {
    if (!props.value.inspector) return undefined;
    const { words, issues, selection } = props;
    const m = words.m;
    const n = issues.length;
    return {
        label: m.inspectorPane(),
        icon: "sliders",
        size: INSPECTOR_SIZE,
        persist: "local",
        // Collapsed, the rail counts the issues and names what is selected.
        badge: n > 0 ? n : undefined,
        detail: selection === null ? undefined : whatOf(props, selection),
        tabs: [
            { key: "details", label: m.inspectorTab({ tab: "details" }), body: <FlowchartInspectorDetails {...props} /> },
            { key: "issues", label: m.inspectorTab({ tab: "issues" }), count: n, body: <FlowchartInspectorIssues {...props} /> },
        ],
    };
}

// ============================================================================
// The shared parts
// ============================================================================

/**
 * A view's head: what it shows, its name under that, and its chips — their row kept while there is none where its view
 * takes edits (`writes`, #1584), so a draft's chip arriving moves nothing under it — its view's home, where the keyboard
 * lands as a control goes with the view. After it, the compact bar at the top of the pane's body while the head has
 * scrolled wholly out of it — what it shows and its name, or what it shows alone where it has none (`PinnedBar`) — so
 * each view draws its head as a child of its own root, which the bar pins within.
 */
function Head({ styles, what, name, chips, writes = false, words }: {
    styles: Styles; what: string; name: string | undefined; chips: readonly Chip[]; writes?: boolean; words: FlowchartWords;
}) {
    const head = (
        <Box css={styles.head} {...FOCUS_HOME_PROPS}>
            <Box css={styles.eyebrow} data-inspector-what="">{what}</Box>
            {name !== undefined && <Box css={styles.name} data-inspector-name="">{name}</Box>}
            <Box css={styles.marks} data-writes={writes ? "" : undefined}>
                {chips.map((chip) => (
                    <Box as="span" key={chip} css={styles.chip} data-inspector-chip="" data-state={chip}>{words.m.inspectorChip({ state: chip })}</Box>
                ))}
            </Box>
        </Box>
    );
    return <>{head}<PinnedBar lead={name === undefined ? undefined : what} title={name ?? what} /></>;
}

/** One gesture's button: Duplicate, Delete. */
function Action({ action, onClick, disabled, words }: { action: "duplicate" | "delete"; onClick: () => void; disabled?: boolean; words: FlowchartWords }) {
    const button = useRecipe({ key: "button" });
    return (
        <chakra.button type="button" css={button({ variant: "outline", size: "xs" })} disabled={disabled} data-inspector-action={action} onClick={onClick}>
            {words.m.inspectorAction({ action })}
        </chakra.button>
    );
}

/** A view's edits: its forms — or an own Details — and its gestures, in one fieldset, off while its record takes no edit. */
function Edits({ styles, available, children, actions }: { styles: Styles; available: boolean; children: ReactNode; actions: ReactNode | undefined }) {
    return (
        <chakra.fieldset css={styles.edits} disabled={!available} data-inspector-edits="">
            {children}
            {actions !== undefined && <Box css={styles.actions} data-inspector-actions="">{actions}</Box>}
        </chakra.fieldset>
    );
}

/** A fact on a line of its own. */
function Fact({ styles, fact, children }: { styles: Styles; fact: string; children: ReactNode }) {
    return <Box css={styles.section}><Box css={styles.fact} data-inspector-fact={fact}>{children}</Box></Box>;
}

/**
 * A new row's key field (#1549): the form's own editor for its kind's key
 * type, taking an edit while the row is new — a key its kind builds from the
 * row never does — the warn wash and the keyboard while it holds a placeholder,
 * which Issues points at, and under it what its record's session says of it
 * while it waits, `Type this state's key: Save waits for it` (ruled 13 Nov
 * 2026): the refusal names the key's field, and no check of the app's is asked
 * of a row under a placeholder. A key of several parts says it is set whole
 * (#1581), in its help line.
 *
 * @param keys - The kind's keys
 * @param at - The row's key
 * @param keyed - Whether its key takes an edit
 * @param m - The Flowchart's messages
 * @param refused - The fields its record's session's refusals name, each with their words
 * @returns The key's specs, and what the form washes — each field with what it says under it — and focuses
 */
function useKeyField(keys: KindKeys, at: string, keyed: boolean, m: FlowchartWords["m"], refused: RefusedFields) {
    const placeholder = !keys.isKey(at);
    const specs = useMemo(() => keyFieldSpecs(keys, m.inspectorField({ field: "key" }), keys.specs.length > 1 ? m.inspectorKeyPartsHelp() : m.inspectorKeyHelp(), keyed),
        [keys, m, keyed]);
    const issues: RefusedFields | undefined = !placeholder ? undefined
        : new Map(specs.map((spec) => { const key = spec.path.join("."); return [key, refused.get(key) ?? []] as const; }));
    return { specs, issues, focus: placeholder && keyed ? specs[0]?.path.join(".") : undefined };
}

/**
 * A row's key in a form of its own (#1549, #1581): printed, or the viewer's to type while the row is new — a key of
 * several parts into its draft, which Set key takes whole.
 */
function KeyForm({ styles, keyField, draft, keyed, refused, baseline, writes, words }: {
    styles: Styles; keyField: ReturnType<typeof useKeyField>; draft: KeyDraft; keyed: boolean; refused: number; baseline: unknown; writes: boolean;
    words: FlowchartWords;
}) {
    return (
        <>
            <FieldForm key={refused} specs={keyField.specs} value={{ key: draft.value }} baseline={baseline}
                onChange={writes ? draft.onChange : NO_EDIT} readOnly={!writes} issues={keyField.issues} focus={keyField.focus} />
            {keyed && draft.parts && (
                <Box css={styles.actions} data-inspector-actions="key"><KeySetButton draft={draft} label={words.m.inspectorKeySet()} /></Box>
            )}
        </>
    );
}

/** A remount counter for a form whose edit was refused with nothing to say: its inputs show what the row holds again. */
function useRefused(): [number, () => void] {
    const [refused, setRefused] = useState(0);
    const bump = useCallback(() => setRefused((n) => n + 1), []);
    return [refused, bump];
}

/**
 * A list's choices in their keys' order at their kind's key type (#1584) — the form holds a key's text, a String, and
 * offers its choices in the order given — then what the field holds, where that is none of them. Each says its key as its
 * row draws it; two that would read the same, a row of each of two sources, say their sources too.
 *
 * @param keys - The kind's keys
 * @param offered - The rows offered, by key, in any order
 * @param held - What the field holds, by key; `undefined` for nothing
 * @param say - A choice's words, from its key's text and that key in words
 * @returns The choices
 */
function choicesOf(keys: KindKeys, offered: Iterable<string>, held: readonly (string | undefined)[], say: (key: string, code: string) => string): FieldOption[] {
    const listed = keys.order(offered).map(({ text }) => text);
    const texts = new Set([...listed, ...held.filter((key): key is string => key !== undefined && key.length > 0)]);
    const choices = [...texts].map((key): FieldOption => ({ key, label: say(key, keys.drawnOfText(key)) }));
    const times = new Map<string, number>();
    for (const { label } of choices) times.set(label, (times.get(label) ?? 0) + 1);
    return choices.map((choice) => (times.get(choice.label) === 1 ? choice : { key: choice.key, label: say(choice.key, keys.labelOfText(choice.key)) }));
}

/** The lanes a state goes to, as a list's choices: each by its label, and those the field holds. */
function laneChoices({ model, rows }: Pick<FlowchartInspectorProps, "model" | "rows">, held: readonly (string | undefined)[]): FieldOption[] {
    const keys = rows.keys.lanes;
    return choicesOf(keys, model.lanes.filter((lane) => lane.band === "lane").map((lane) => lane.key), held, (key, code) => {
        // A lane with no label is headed by its key.
        const label = ownLabel(model, "lanes", key);
        return label === undefined || stringEqual(label, keys.drawnOfText(key)) ? code : label;
    });
}

/** The form's words where it chooses a decision: the field form's, its reference with no key the Flowchart's no decision. */
function useDecisionWords(words: FlowchartWords): FieldFormWords {
    return useMemo(() => ({ ...words, m: { ...fieldFormMessages, unassigned: words.m.noDecision } }), [words]);
}

/**
 * An own Details for a row: what the author's function returns for its bytes,
 * its `update` writing the edited row back — or, where it fails, nothing, and
 * the form shows.
 *
 * @param author - The kind's own Details; `undefined` for none, or a kind read only
 * @param bytes - The row, as bytes
 * @param update - The writer of the edited row's bytes
 * @param what - What the row is, for the console
 * @returns The UI it returns, or `undefined`
 */
function useOwnDetails(author: OwnDetails | undefined, bytes: Uint8Array | undefined, update: (edited: Uint8Array) => null, what: string): unknown {
    return useMemo(() => {
        if (author === undefined || bytes === undefined) return undefined;
        try {
            return author(bytes, update);
        } catch (err) {
            console.error(`[Flowchart] ${what}'s own Details failed; its form shows instead:`, err);
            return undefined;
        }
    }, [author, bytes, update, what]);
}

/** A row as Details holds it: as its drafts hold it, else its record; what its form is tinted against; its chip. */
interface RowState {
    /** The app's row now, decoded: drafted, else as its record holds it; `undefined` for none. */
    readonly row: unknown;
    /** The row now, as bytes: what an own Details is handed. */
    readonly bytes: Uint8Array | undefined;
    /** What its form is tinted against: its record's row, or — a new row — nothing. */
    readonly baseline: unknown;
    /** New while its record holds none of it; Pending while its drafts hold it otherwise. */
    readonly chip: "pending" | "new" | undefined;
    /** Whether a gesture made it, unsaved: its key is the viewer's to change. */
    readonly created: boolean;
}

/**
 * A record's row as Details holds it: drafted, its session's version; else as
 * its record holds it, from the read's bytes.
 *
 * @param editing - The editing
 * @param sort - The row's kind
 * @param kind - The kind: its row type
 * @param key - The row's key
 * @param stored - Its stored row's bytes, as the read holds them
 * @returns The row's state
 */
function useRowState(editing: FlowchartEditing, sort: FlowchartSort, kind: AnyKind | undefined, key: string, stored: Uint8Array | undefined): RowState {
    const codec = useMemo(() => (kind === undefined ? undefined : rowCodec(kind.rowType)), [kind]);
    const decoded = useMemo(() => (stored === undefined || codec === undefined ? undefined : codec.decode(stored)), [stored, codec]);
    const drafted = editing.schedule.draftsOf(sort).has(key);
    const session = drafted ? editing.schedule.sessions.find((part) => stringEqual(part.kind, sort))?.session : undefined;
    const draft = drafted ? draftedRow(session?.entries.get(key))?.row : undefined;
    const row = drafted ? draft : decoded;
    const bytes = useMemo(() => {
        if (row === undefined || codec === undefined) return undefined;
        return !drafted && stored !== undefined ? stored : codec.encode(row);
    }, [row, codec, drafted, stored]);
    const kindDrafts: ReadonlyMap<string, { readonly created: boolean } | undefined> = editing.drafts[sort];
    const created = kindDrafts.get(key)?.created === true;
    return { row, bytes, baseline: decoded ?? NEW_ROW, chip: drafted ? (created ? "new" : "pending") : undefined, created };
}

/**
 * A row's side of its record, as Details edits it: its kind's form or its own
 * Details over the row as its drafts and its record hold it; each field one
 * step through the kind's `set`, the own Details' row one step whole.
 *
 * @param props - The view's props
 * @param sort - The row's kind
 * @param key - Its key
 * @param what - What it is, for the console
 * @returns The kind, whether it writes and takes an edit now, the row's state, the form's edit, the own Details, the
 *   tone a bound its row breaks is said in, the fields its session's refusals name with their words, and the field an
 *   issue gone to asks of it
 */
function useSide(props: ViewProps, sort: FlowchartSort, key: string, what: string) {
    const { value, editing, held, act, edit } = props;
    const kind = kindOf(value, sort);
    const rows: ReadonlyMap<string, { readonly row: Uint8Array }> | undefined = held[sort];
    const state = useRowState(editing, sort, kind, key, rows?.get(key)?.row);
    // A kind the Flowchart edits asks its session, whose drafts it reads; one it doesn't has none, and says it still.
    const lockedReason = editing.editable(sort) ? editing.schedule.locked(sort, key, state.bytes) : props.locked(sort, key);
    const writes = kind !== undefined && editing.editable(sort) && lockedReason === undefined;
    const available = writes && editing.available(sort);
    const [refused, bump] = useRefused();
    // A field's edit refused shows what the row holds again: saying why under the field, or with nothing to say, the
    // form drawn again.
    const onField = useCallback((path: readonly string[], next: unknown): string | undefined => {
        if (kind === undefined) return undefined;
        const write = fieldWrite(kind.fields, kind.rowType, path, next);
        const done = write === undefined ? false : edit("form", (holding) => setFields(holding, sort, key, [write]));
        if (done === false) bump();
        return done === true || done === false ? undefined : done;
    }, [kind, sort, key, edit, bump]);
    const update = useCallback((edited: Uint8Array): null => {
        if (writes) act("details", (holding) => setRow(holding, sort, key, edited));
        return null;
    }, [writes, sort, key, act]);
    // Read only, the form prints every field: an own Details is for a record that takes its edits.
    const own = useOwnDetails(writes && kind !== undefined ? getSomeorUndefined(kind.inspector) : undefined, state.bytes, update, what);
    // What its record's session refuses of the row, holding Save. A bound its row breaks (#1585) is said in the tone its
    // Save stands in: as stored it warns; its change refused, it is an error. And each field a refusal names says the
    // refusal's words under it (ruled 13 Nov 2026): Details lists no issue, so the field says why it is named.
    const refusals = entryRefusals(editing.schedule.sessions, sort, key);
    const breaches = breachTone(refusals);
    const issues = refusedFields(refusals);
    // The field an issue gone to names, from the toolbar or from Issues: it takes the keyboard, the inspector opened at
    // Details.
    const focus = useFieldAsk(sort, key);
    return { kind, writes, available, lockedReason, state, onField, own, refused, bump, breaches, issues, focus };
}

/**
 * A row's fields: its roles' form, then its kind's form over the fields no
 * role writes, each field its session's refusal names saying why under it —
 * or its kind's own Details in that form's place.
 */
function RowFields({ styles, roles, side, storageKey }: {
    styles: Styles; roles: ReactNode; side: ReturnType<typeof useSide>; storageKey: string;
}) {
    const { kind, writes, state, onField, own, refused, breaches, issues, focus } = side;
    const specs = kind?.fields ?? [];
    return (
        <>
            <Box css={styles.rowForms} data-inspector-fields="row">
                {roles}
                {own === undefined && specs.length > 0 && (
                    <Box data-inspector-form="fields">
                        <FieldForm key={refused} specs={specs} value={state.row} baseline={state.baseline} onChange={writes ? onField : NO_EDIT} readOnly={!writes}
                            breaches={breaches} issues={issues} focus={focus} />
                    </Box>
                )}
            </Box>
            {own !== undefined && (
                <Box css={styles.custom} data-inspector-fields="custom">
                    <EastChakraComponent value={own as never} storageKey={storageKey} />
                </Box>
            )}
        </>
    );
}

/** A transition as a list shows it: its key, its ends by their keys and in words, its kind and its decision, and its volume. */
interface LinkLine {
    readonly key: string;
    readonly from: string;
    readonly to: string;
    readonly ends: string;
    readonly meta: string;
    readonly volume: string;
}

/**
 * Transitions as a list shows them, in their keys' order at their key type
 * (R37, #1549): each its ends' keys, its kind — unresolved where an end is no
 * state's — and its decision, and its evidence's volume with its unit — *not
 * measured* without one. What the narrowing draws as context is left out.
 *
 * @param props - The inspector's props: what the canvas draws
 * @param pick - Which of its transitions
 * @returns The lines
 */
function linkLines(props: FlowchartInspectorProps, pick: (roles: FlowchartTransitionRoles) => boolean): LinkLine[] {
    const { model, rows, words } = props;
    const unresolved = (key: string): boolean => model.nodesByKey.get(key)?.ghost !== false;
    const picked = new Map(rows.transitions.filter((transition) => !transition.dimmed && pick(transition.roles)).map((transition) => [transition.key, transition] as const));
    return rows.keys.transitions.order(picked.keys())
        .map(({ text }) => picked.get(text)!)
        .map((transition) => {
            const { from, to } = transition.roles;
            const kind: LinkClass = unresolved(from) || unresolved(to) ? "unresolved" : transition.roles.kind.type;
            const decision = getSomeorUndefined(transition.roles.decision);
            const evidence = getSomeorUndefined(transition.roles.evidence);
            const volume = evidence === undefined ? undefined : getSomeorUndefined(evidence.volume);
            const unit = evidence === undefined ? undefined : getSomeorUndefined(evidence.unit);
            return {
                key: transition.key, from, to, ends: endsLabel(rows.keys, transition.roles),
                meta: words.m.inspectorLinkKind({ kind, decision: decision === undefined ? undefined : rowLabel(model, "decisions", decision) }),
                volume: words.m.inspectorVolume({
                    volume: volume === undefined ? undefined : unit === undefined ? fmtVolume(volume, words) : `${fmtVolume(volume, words)} ${unit}`,
                }),
            };
        });
}

/** One group of a list of transitions: its head — `In · 2` — and its lines. */
interface LinkGroup {
    readonly key: string;
    readonly head: string | undefined;
    readonly lines: readonly LinkLine[];
}

/** A list of transitions under its head, in groups, each line a control that selects its transition and brings it into view. */
function Transitions({ styles, title, groups, reveal }: { styles: Styles; title: string; groups: readonly LinkGroup[]; reveal: FlowchartInspectorProps["reveal"] }) {
    const shown = groups.filter((group) => group.lines.length > 0);
    if (shown.length === 0) return null;
    return (
        <Box css={styles.section} data-inspector-links="">
            <Box css={styles.sectionHead}>{title}</Box>
            {shown.map((group) => (
                <Fragment key={group.key}>
                    {group.head !== undefined && <Box css={styles.linkGroup} data-inspector-link-group={group.key}>{group.head}</Box>}
                    <Box as="ul" css={styles.links} data-inspector-link-list={group.key}>
                        {group.lines.map((line) => (
                            <Box as="li" key={line.key}>
                                <chakra.button type="button" css={styles.link} data-inspector-link={line.key} onClick={() => reveal({ kind: "link", key: line.key })}>
                                    <Box as="span" css={styles.linkText}>{line.ends}</Box>
                                    <Box as="span" css={styles.linkMeta}>{line.meta}</Box>
                                    <Box as="span" css={styles.linkVolume} data-inspector-link-volume="">{line.volume}</Box>
                                </chakra.button>
                            </Box>
                        ))}
                    </Box>
                </Fragment>
            ))}
        </Box>
    );
}

/**
 * A state's transitions in their groups: In, Out and In place.
 *
 * @param props - The inspector's props
 * @param key - The state's key
 * @returns Its transitions' count, and the groups
 */
function stateGroups(props: FlowchartInspectorProps, key: string): { n: number; groups: LinkGroup[] } {
    const m = props.words.m;
    const lines = linkLines(props, (roles) => stringEqual(roles.from, key) || stringEqual(roles.to, key));
    const into = lines.filter((line) => stringEqual(line.to, key) && !stringEqual(line.from, key));
    const out = lines.filter((line) => stringEqual(line.from, key) && !stringEqual(line.to, key));
    const inPlace = lines.filter((line) => stringEqual(line.from, key) && stringEqual(line.to, key));
    const head = (section: "in" | "out" | "inPlace", group: readonly LinkLine[]) =>
        m.inspectorSection({ section, n: group.length, count: props.words.number(group.length), name: "" });
    return {
        n: lines.length,
        groups: [
            { key: "in", head: head("in", into), lines: into },
            { key: "out", head: head("out", out), lines: out },
            { key: "inPlace", head: head("inPlace", inPlace), lines: inPlace },
        ],
    };
}

// ============================================================================
// Details
// ============================================================================

/**
 * The Details tab: what is selected — a state, a transition, a decision, a lane, several states — or the flowchart; the
 * keyboard kept as a control goes with the view it belongs to, on the heading of the view drawn in its place.
 */
const FlowchartInspectorDetails = memo(function FlowchartInspectorDetails(props: FlowchartInspectorProps) {
    const styles = useSlotRecipe({ key: "flowchartInspector" })() as Styles;
    const view = detailsView({ ...props, styles });
    // A new subject is shown from the pane's start, its heading in view (#1680's review): its view's key names it.
    const home = useFocusHome(viewSubject(view));
    return (
        <Box ref={home.ref} css={styles.home} onFocus={home.onFocus} onBlur={home.onBlur} data-inspector-home="">
            {view}
        </Box>
    );
});

/** What Details shows, a view a selection: what was typed for one never lands on the next. */
function detailsView(view: ViewProps): ReactNode {
    const { selection, model } = view;
    if (selection === null) return <FlowchartView key="flowchart" {...view} />;
    switch (selection.kind) {
        case "state": return model.nodesByKey.get(selection.key)?.ghost === true
            ? <GhostView key={`ghost:${selection.key}`} {...view} at={selection.key} />
            : <StateView key={`state:${selection.key}`} {...view} at={selection.key} />;
        case "link": return <LinkView key={`link:${selection.key}`} {...view} at={selection.key} />;
        case "trigger": return <DecisionView key={`trigger:${selection.key}`} {...view} at={selection.key} />;
        case "lane": return <LaneView key={`lane:${selection.key}`} {...view} at={selection.key} />;
        case "states": return <SeveralView key="states" {...view} picked={selection.keys} />;
    }
}

/**
 * A key typed for a new row (R9): refused — the field showing the key it has,
 * saying why under it as the footer does — when it is empty or a row of the
 * Flowchart stands under it already; else the row under it, the rows naming it
 * following, and the selection with it. A key whose row a draft deletes is free
 * (#1581).
 *
 * @param props - The view's props
 * @param sort - The row's kind: a state's or a lane's
 * @param from - Its key
 * @param typed - The key typed
 * @param bump - Draws the form again, showing the key it has
 * @returns Why it was refused, where the Flowchart says: what the form says under the field
 */
function typedKey(props: RowViewProps, sort: "states" | "lanes", from: string, typed: string, bump: () => void): string | undefined {
    const { value, rows, editing, edit, refuse, reveal, words } = props;
    const to = typed.trim();
    if (stringEqual(to, from)) {
        bump();
        return undefined;
    }
    const why = to.length === 0 ? "empty" as const : editing.stands(sort, to) ? "taken" as const : undefined;
    if (why !== undefined) {
        const said = words.m.inspectorKeyRefused({ name: kindName(value, sort).toLocaleLowerCase(words.locale), key: rows.keys[sort].drawnOfText(to), why });
        refuse(said);
        return said;
    }
    const done = edit("rekey", (holding) => rekey(holding, sort, from, to));
    if (done === true) reveal(sort === "states" ? { kind: "state", key: to } : { kind: "lane", key: to }, false);
    else if (done === false) bump();
    return done === true || done === false ? undefined : done;
}

// ── A state ─────────────────────────────────────────────────────────────────

/** A state: its head, its roles and its kind's form — or own Details — Duplicate and Delete, and its transitions. */
function StateView(props: RowViewProps) {
    const { at, styles, words, value, model, rows, held, editing, act, edit, reveal, storageKey } = props;
    const m = words.m;
    const side = useSide(props, "states", at, value.states.name);
    const { created } = side.state;
    const lanes = getSomeorUndefined(value.lanes);
    const keys = rows.keys.states;
    const keyed = created && side.writes && !editing.builds("states");
    const key = useKeyField(keys, at, keyed, m, side.issues);
    const specs = useMemo(() => Fields.specs(StateRolesForm, {
        label: Fields.text({ label: m.inspectorField({ field: "label" }) }),
        lane: Fields.reference({ of: "lanes", label: lanes?.name ?? "" }),
    }, lanes === undefined ? ["lane"] : []), [m, lanes]);
    const roles = rows.states.find((state) => stringEqual(state.key, at))?.roles;
    const lane = roles === undefined ? undefined : getSomeorUndefined(roles.lane);
    const options = useMemo(() => ({ lanes: laneChoices({ model, rows }, [lane]) }), [model, rows, lane]);
    const stored = held.states.get(at)?.roles;
    const { bump, refused } = side;
    const draft = useKeyDraft(keys, at, useCallback((typed: string) => typedKey(props, "states", at, typed, bump), [props, at, bump]));
    const onRole = useCallback((path: readonly string[], next: unknown): string | undefined => {
        const done = stringEqual(path[0]!, "label") ? edit("renameState", (holding) => renameState(holding, at, next as string))
            : edit("moveStates", (holding) => moveStates(holding, [at], next as string));
        if (done === false) bump();
        return done === true || done === false ? undefined : done;
    }, [at, edit, bump]);
    if (roles === undefined) return null;
    const transitions = stateGroups(props, at);
    // Off where the states' keys can't be typed and their kind builds none: no copy has a key (#1549).
    const untyped = editing.untyped("states");
    const actions = !side.writes ? undefined : (
        <>
            <Action action="duplicate" words={words} disabled={untyped !== undefined} onClick={() => {
                const copy = act("duplicateState", (holding) => duplicateState(holding, at));
                if (copy?.key !== undefined) reveal({ kind: "state", key: copy.key });
            }} />
            <Action action="delete" words={words} onClick={() => {
                if (act("deleteStates", (holding) => deleteStates(holding, [at])) !== undefined) reveal(null);
            }} />
            {untyped !== undefined && (
                <Box css={styles.why} data-inspector-why="">{m.keysUntyped({ name: value.states.name.toLocaleLowerCase(words.locale), type: untyped })}</Box>
            )}
        </>
    );
    const label = roles.label.length === 0 ? undefined : roles.label;
    return (
        <Box css={styles.root} data-flowchart-inspector="state">
            <Head styles={styles} words={words} what={m.inspectorWhat({ what: "row", kind: value.states.name, name: keys.drawnOfText(at) })} name={label}
                chips={side.state.chip === undefined ? [] : [side.state.chip]} writes={side.writes} />
            {side.lockedReason !== undefined && (
                <Box css={styles.section} data-inspector-locked="">
                    <BannerView status="neutral" title={lockText(side.lockedReason, words.m)} description={words.m.lockStops()} />
                </Box>
            )}
            <FlowchartPaneReads styles={styles} kind={props.details.states} at={at} words={words} />
            <Edits styles={styles} available={side.available} actions={actions}>
                <RowFields styles={styles} side={side} storageKey={`${storageKey}.inspector.states`} roles={(
                    <Box css={styles.roleForms} data-inspector-form="roles">
                        <KeyForm styles={styles} keyField={key} draft={draft} keyed={keyed} refused={refused} words={words}
                            baseline={created || stored === undefined ? NEW_ROW : { key: keys.keyOf(at) }} writes={side.writes} />
                        <FieldForm key={refused} specs={specs} value={{ label: roles.label, lane: getSomeorUndefined(roles.lane) }}
                            baseline={created || stored === undefined ? NEW_ROW : { label: stored.label, lane: getSomeorUndefined(stored.lane) }}
                            options={options} onChange={side.writes ? onRole : NO_EDIT} readOnly={!side.writes} />
                    </Box>
                )} />
            </Edits>
            <Transitions styles={styles} reveal={reveal} groups={transitions.groups}
                title={m.inspectorSection({ section: "transitions", n: transitions.n, count: words.number(transitions.n), name: kindName(value, "transitions") })} />
        </Box>
    );
}

/** A key no state is keyed by — an unresolved end, its ghost: says so, with its transitions; Delete takes them away. */
function GhostView(props: RowViewProps) {
    const { at, styles, words, value, rows, editing, act, reveal } = props;
    const m = words.m;
    const code = rows.keys.states.drawnOfText(at);
    const transitions = stateGroups(props, at);
    const writes = editing.editable("transitions");
    const actions = !writes ? undefined : (
        <Action action="delete" words={words} onClick={() => {
            if (act("deleteStates", (holding) => deleteStates(holding, [at])) !== undefined) reveal(null);
        }} />
    );
    const n = transitions.n;
    const lower = (sort: FlowchartSort) => kindName(value, sort).toLocaleLowerCase(words.locale);
    return (
        <Box css={styles.root} data-flowchart-inspector="ghost">
            <Head styles={styles} words={words} what={m.inspectorWhat({ what: "row", kind: value.states.name, name: code })} name={code} chips={["noRow"]} />
            <Fact styles={styles} fact="ghost">
                {m.inspectorNoRow({ n, count: words.number(n), key: code, state: lower("states"), transition: lower("transitions") })}
            </Fact>
            <Transitions styles={styles} reveal={reveal} groups={transitions.groups}
                title={m.inspectorSection({ section: "transitions", n, count: words.number(n), name: kindName(value, "transitions") })} />
            {actions !== undefined && <Edits styles={styles} available={editing.available("transitions")} actions={actions}>{null}</Edits>}
        </Box>
    );
}

// ── A transition ────────────────────────────────────────────────────────────

/** A transition: its head, its ends and its decision, its kind's form — or own Details — Delete, and its evidence. */
function LinkView(props: RowViewProps) {
    const { at, styles, words, value, model, rows, held, act, edit, reveal, storageKey } = props;
    const m = words.m;
    const name = kindName(value, "transitions");
    const side = useSide(props, "transitions", at, name);
    const decisions = getSomeorUndefined(value.decisions);
    const decisionWords = useDecisionWords(words);
    const specs = useMemo(() => Fields.specs(TransitionRolesForm, {
        from: Fields.reference({ of: "from", label: m.inspectorField({ field: "from" }) }),
        to: Fields.reference({ of: "to", label: m.inspectorField({ field: "to" }) }),
        decision: Fields.reference({ of: "decisions", label: decisions?.name ?? "" }),
    }, decisions === undefined ? ["decision"] : []), [m, decisions]);
    const transition = transitionAt(rows, at);
    const ends = transition?.roles;
    // The states the canvas draws as themselves, and the decisions, each in their keys' order: a choice always holds its
    // own value, one the list leaves out by its key alone.
    const options = useMemo(() => {
        const drawn = model.nodes.filter((node) => !node.ghost && !node.dimmed).map((node) => node.key);
        const listed = new Set(drawn);
        const states = (held: string | undefined) => choicesOf(rows.keys.states, drawn, [held], (key, code) => {
            const label = listed.has(key) ? ownLabel(model, "states", key) : undefined;
            return label === undefined ? code : m.inspectorChoice({ key: code, label });
        });
        return {
            from: states(ends?.from), to: states(ends?.to),
            decisions: choicesOf(rows.keys.decisions, model.triggers.keys(), [ends === undefined ? undefined : getSomeorUndefined(ends.decision)],
                (key, code) => ownLabel(model, "decisions", key) ?? code),
        };
    }, [model, rows.keys, ends, m]);
    const { bump, refused } = side;
    const onRole = useCallback((path: readonly string[], next: unknown): string | undefined => {
        const field = path[0]!;
        const write = stringEqual(field, "from") ? { from: some(next as string), to: none, decision: none }
            : stringEqual(field, "to") ? { from: none, to: some(next as string), decision: none }
                : { from: none, to: none, decision: some(next as option<string>) };
        const done = edit("editLink", (holding) => editLink(holding, at, write));
        if (done === false) bump();
        return done === true || done === false ? undefined : done;
    }, [at, edit, bump]);
    if (transition === undefined) return null;
    const roles = transition.roles;
    const stored = held.transitions?.get(at)?.roles;
    const unresolved = [roles.from, roles.to].some((end) => model.nodesByKey.get(end)?.ghost !== false);
    const chips: Chip[] = [...(side.state.chip === undefined ? [] : [side.state.chip]), ...(unresolved ? ["unresolved" as const] : [])];
    const evidence = getSomeorUndefined(roles.evidence);
    const volume = evidence === undefined ? undefined : getSomeorUndefined(evidence.volume);
    const unit = evidence === undefined ? undefined : getSomeorUndefined(evidence.unit);
    const actions = !side.writes ? undefined : (
        <Action action="delete" words={words} onClick={() => {
            if (act("deleteLink", (holding) => deleteLink(holding, at)) !== undefined) reveal(null);
        }} />
    );
    return (
        <Box css={styles.root} data-flowchart-inspector="transition">
            <Head styles={styles} words={words} what={m.inspectorWhat({ what: "row", kind: name, name: endsLabel(rows.keys, roles) })}
                name={`${rowLabel(model, "states", roles.from)} → ${rowLabel(model, "states", roles.to)}`} chips={chips} writes={side.writes} />
            {side.lockedReason !== undefined && (
                <Box css={styles.section} data-inspector-locked="">
                    <BannerView status="neutral" title={lockText(side.lockedReason, words.m)} description={words.m.lockStops()} />
                </Box>
            )}
            <FlowchartPaneReads styles={styles} kind={props.details.transitions} at={at} words={words} />
            <Edits styles={styles} available={side.available} actions={actions}>
                <RowFields styles={styles} side={side} storageKey={`${storageKey}.inspector.transitions`} roles={(
                    <Box css={styles.roleForms} data-inspector-form="roles">
                        <FieldForm key={refused} specs={specs} value={{ from: roles.from, to: roles.to, decision: roles.decision }}
                            baseline={side.state.created || stored === undefined ? NEW_ROW : { from: stored.from, to: stored.to, decision: stored.decision }}
                            options={options} onChange={side.writes ? onRole : NO_EDIT} readOnly={!side.writes} words={decisionWords} />
                    </Box>
                )} />
            </Edits>
            {evidence !== undefined && (
                <Box css={styles.section} data-inspector-evidence="">
                    <Box css={styles.sectionHead}>{m.inspectorSection({ section: "evidence", n: 0, count: "", name })}</Box>
                    <FieldForm specs={EVIDENCE_SPECS(m)} onChange={NO_EDIT} readOnly value={{
                        volume: volume === undefined ? none : some(unit === undefined ? words.number(volume) : `${words.number(volume)} ${unit}`),
                        count: evidence.count,
                        measured: evidence.measuredAt,
                    }} />
                </Box>
            )}
        </Box>
    );
}

/** The evidence's form, read only: its specs, made once for a message table. */
const evidenceSpecs = new WeakMap<FlowchartWords["m"], readonly FieldSpecValue[]>();

/**
 * The evidence's specs for a message table, made once.
 *
 * @param m - The message table
 * @returns The specs
 */
function EVIDENCE_SPECS(m: FlowchartWords["m"]): readonly FieldSpecValue[] {
    let specs = evidenceSpecs.get(m);
    if (specs === undefined) {
        specs = Fields.specs(EvidenceForm, {
            volume: Fields.readonly({ label: m.inspectorField({ field: "volume" }) }),
            count: Fields.readonly({ label: m.inspectorField({ field: "count" }) }),
            measured: Fields.readonly({ label: m.inspectorField({ field: "measured" }) }),
        });
        evidenceSpecs.set(m, specs);
    }
    return specs;
}

// ── A decision ──────────────────────────────────────────────────────────────

/** A decision: its head, its key and its kind's form — or own Details — Delete, and the transitions it governs. */
function DecisionView(props: RowViewProps) {
    const { at, styles, words, value, model, rows, act, reveal, storageKey } = props;
    const m = words.m;
    const name = kindName(value, "decisions");
    const side = useSide(props, "decisions", at, name);
    const specs = useMemo(() => Fields.specs(DecisionKeyForm, { key: Fields.readonly({ label: m.inspectorField({ field: "key" }) }) }), [m]);
    const trigger = model.triggers.get(at);
    if (trigger === undefined) return null;
    const lines = linkLines(props, (roles) => roles.decision.type === "some" && stringEqual(roles.decision.value, at));
    const actions = !side.writes ? undefined : (
        <Action action="delete" words={words} onClick={() => {
            if (act("deleteDecision", (holding) => deleteDecision(holding, at)) !== undefined) reveal(null);
        }} />
    );
    return (
        <Box css={styles.root} data-flowchart-inspector="decision">
            <Head styles={styles} words={words} what={m.inspectorWhat({ what: "row", kind: name, name: trigger.letter })}
                name={trigger.label.length === 0 ? undefined : trigger.label} chips={side.state.chip === undefined ? [] : [side.state.chip]} writes={side.writes} />
            {side.lockedReason !== undefined && (
                <Box css={styles.section} data-inspector-locked="">
                    <BannerView status="neutral" title={lockText(side.lockedReason, words.m)} description={words.m.lockStops()} />
                </Box>
            )}
            <Edits styles={styles} available={side.available} actions={actions}>
                <RowFields styles={styles} side={side} storageKey={`${storageKey}.inspector.decisions`} roles={(
                    <Box css={styles.roleForms} data-inspector-form="roles">
                        <FieldForm specs={specs} value={{ key: rows.keys.decisions.drawnOfText(at) }} onChange={NO_EDIT} readOnly />
                    </Box>
                )} />
            </Edits>
            <Transitions styles={styles} reveal={reveal} groups={[{ key: "governs", head: undefined, lines }]}
                title={m.inspectorSection({ section: "governs", n: lines.length, count: words.number(lines.length), name: kindName(value, "transitions") })} />
        </Box>
    );
}

// ── A lane ──────────────────────────────────────────────────────────────────

/** A lane: its head, its key and its label, its kind's form — or own Details — how many states it holds, and Delete. */
function LaneView(props: RowViewProps) {
    const { at, styles, words, value, model, rows, held, editing, act, edit, reveal, storageKey } = props;
    const m = words.m;
    const name = kindName(value, "lanes");
    const side = useSide(props, "lanes", at, name);
    const { created } = side.state;
    const keys = rows.keys.lanes;
    const keyed = created && side.writes && !editing.builds("lanes");
    const key = useKeyField(keys, at, keyed, m, side.issues);
    const specs = useMemo(() => Fields.specs(LaneRolesForm, {
        label: Fields.text({ label: m.inspectorField({ field: "label" }) }),
    }), [m]);
    const { bump, refused } = side;
    const draft = useKeyDraft(keys, at, useCallback((typed: string) => typedKey(props, "lanes", at, typed, bump), [props, at, bump]));
    const onRole = useCallback((_path: readonly string[], next: unknown): string | undefined => {
        const done = edit("renameLane", (holding) => renameLane(holding, at, next as string));
        if (done === false) bump();
        return done === true || done === false ? undefined : done;
    }, [at, edit, bump]);
    const lane = rows.lanes?.find((row) => stringEqual(row.key, at));
    if (lane === undefined) return null;
    const stored = held.lanes?.get(at)?.roles;
    const holds = model.laneStates.get(at) ?? 0;
    const states = value.states.name.toLocaleLowerCase(words.locale);
    const actions = !side.writes ? undefined : (
        <>
            <Action action="delete" words={words} disabled={holds > 0} onClick={() => {
                if (act("deleteLane", (holding) => deleteLane(holding, at)) !== undefined) reveal(null);
            }} />
            {holds > 0 && <Box css={styles.why} data-inspector-why="">{m.laneHoldsStates({ n: holds, count: words.number(holds), name: states })}</Box>}
        </>
    );
    return (
        <Box css={styles.root} data-flowchart-inspector="lane">
            <Head styles={styles} words={words} what={m.inspectorWhat({ what: "row", kind: name, name: rowLabel(model, "lanes", at) })} name={undefined}
                chips={side.state.chip === undefined ? [] : [side.state.chip]} writes={side.writes} />
            {side.lockedReason !== undefined && (
                <Box css={styles.section} data-inspector-locked="">
                    <BannerView status="neutral" title={lockText(side.lockedReason, words.m)} description={words.m.lockStops()} />
                </Box>
            )}
            <Edits styles={styles} available={side.available} actions={actions}>
                <RowFields styles={styles} side={side} storageKey={`${storageKey}.inspector.lanes`} roles={(
                    <Box css={styles.roleForms} data-inspector-form="roles">
                        <KeyForm styles={styles} keyField={key} draft={draft} keyed={keyed} refused={refused} words={words}
                            baseline={created || stored === undefined ? NEW_ROW : { key: keys.keyOf(at) }} writes={side.writes} />
                        <FieldForm key={refused} specs={specs} value={{ label: lane.roles.label }}
                            baseline={created || stored === undefined ? NEW_ROW : { label: stored.label }}
                            onChange={side.writes ? onRole : NO_EDIT} readOnly={!side.writes} />
                    </Box>
                )} />
            </Edits>
            <Fact styles={styles} fact="lane">{m.inspectorLaneStates({ n: holds, count: words.number(holds), name: states })}</Fact>
        </Box>
    );
}

// ── Several states ──────────────────────────────────────────────────────────

/** Several states: how many; the lane every one moves to; and Delete. */
function SeveralView(props: ViewProps & { readonly picked: readonly string[] }) {
    const { picked, styles, words, value, model, editing, act, edit, reveal } = props;
    const m = words.m;
    const lanes = getSomeorUndefined(value.lanes);
    const unlocked = useMemo(() => picked.filter((key) => {
        if (!props.rows.keys.states.isKey(key)) return true;
        if (editing.schedule.externalLock("states", key) !== undefined) return false;
        const found = props.rows.states.find((row) => stringEqual(row.key, key));
        if (found !== undefined) return found.roles.locked.type !== "some";
        return editing.schedule.locked("states", key) === undefined;
        // `editing.version` moves when drafts or live external-source drift change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [picked, props.rows.states, props.rows.keys.states, editing, editing.version]);
    const lockedCount = picked.length - unlocked.length;
    const writes = editing.editable("states") && unlocked.length > 0;
    const specs = useMemo(() => Fields.specs(MoveForm, {
        lane: Fields.reference({ of: "lanes", label: m.inspectorField({ field: "moveTo", name: (lanes?.name ?? "").toLocaleLowerCase(words.locale) }) }),
    }), [m, lanes, words.locale]);
    const [refused, bump] = useRefused();
    const onChange = useCallback((_path: readonly string[], next: unknown): string | undefined => {
        const done = edit("moveStates", (holding) => moveStates(holding, unlocked, next as string));
        if (done === false) bump();
        return done === true || done === false ? undefined : done;
    }, [edit, unlocked, bump]);
    // The lane they share, when they do.
    const held = picked.map((key) => model.nodesByKey.get(key)?.lane);
    const first = held[0];
    const shared = first !== undefined && held.every((lane) => lane !== undefined && stringEqual(lane, first)) ? first : undefined;
    const rows = props.rows;
    const options = useMemo(() => ({ lanes: laneChoices({ model, rows }, [shared]) }), [model, rows, shared]);
    const n = picked.length;
    // How many: what the head says, and its bar while the head has scrolled out of the pane's body.
    const summary = m.inspectorWhat({ what: "several", n, count: words.number(n), name: value.states.name.toLocaleLowerCase(words.locale) });
    const actions = !writes ? undefined : (
        <Action action="delete" words={words} onClick={() => {
            if (act("deleteStates", (holding) => deleteStates(holding, picked)) !== undefined) reveal(null);
        }} />
    );
    return (
        <Box css={styles.root} data-flowchart-inspector="several">
            <Box css={styles.head} {...FOCUS_HOME_PROPS}>
                <Box css={styles.summary} data-inspector-several="">{summary}</Box>
            </Box>
            <PinnedBar title={summary} />
            {lockedCount > 0 && (
                <Box css={styles.section} data-inspector-locked="">
                    <BannerView status="neutral" title={m.lockLeft({ n: lockedCount, count: words.number(lockedCount) })} />
                </Box>
            )}
            {(lanes !== undefined || actions !== undefined) && (
                <Edits styles={styles} available={writes && editing.available("states")} actions={actions}>
                    {lanes !== undefined && (
                        <Box css={styles.bulk} data-inspector-fields="move">
                            <FieldForm key={refused} specs={specs} value={{ lane: shared }} options={options}
                                onChange={writes ? onChange : NO_EDIT} readOnly={!writes} />
                        </Box>
                    )}
                </Edits>
            )}
        </Box>
    );
}

// ── Nothing selected: the flowchart ─────────────────────────────────────────

/** Nothing selected: the flowchart's counts, its transitions' split, each record's last save with who made it, and its hints. */
function FlowchartView({ styles, words, value, model, saves, editing }: ViewProps) {
    const m = words.m;
    // In a phone's pane, the hint is a tap's: no several selected or renamed in place there.
    const touch = useContext(FrameDrawer);
    const counts = model.counts;
    const stats = [
        ...(value.lanes.type === "some" ? [{ key: "lanes", name: value.lanes.value.name, n: counts.lanes }] : []),
        { key: "states", name: value.states.name, n: counts.states },
        ...(value.transitions.type === "some" ? [{ key: "transitions", name: value.transitions.value.name, n: counts.transitions }] : []),
        ...(value.decisions.type === "some" ? [{ key: "decisions", name: value.decisions.value.name, n: counts.decisions }] : []),
    ];
    const hints = editing.edits ? [1, 2, 3] as const : [1, 2] as const;
    // The head's eyebrow, with no name under it: its bar's title while the head has scrolled out of the pane's body.
    const what = m.inspectorWhat({ what: "flowchart" });
    return (
        <Box css={styles.root} data-flowchart-inspector="flowchart">
            <Box css={styles.head} {...FOCUS_HOME_PROPS}>
                <Box css={styles.eyebrow} data-inspector-what="">{what}</Box>
            </Box>
            <PinnedBar title={what} />
            <Box css={styles.stats} data-inspector-counts="">
                {stats.map((stat) => (
                    <Box key={stat.key} css={styles.stat} data-count={stat.key}>
                        <Box as="span" css={styles.statValue}>{words.number(stat.n)}</Box>
                        <Box as="span" css={styles.statLabel}>{m.inspectorCount({ name: stat.name, n: stat.n })}</Box>
                    </Box>
                ))}
            </Box>
            {value.transitions.type === "some" && (
                <Fact styles={styles} fact="split">
                    {m.inspectorSplit({ planned: words.number(counts.planned), observed: words.number(counts.observed), unresolved: words.number(counts.unresolved) })}
                </Fact>
            )}
            {saves.records.length > 0 && (
                <Box css={styles.section}>
                    {saves.records.map((save) => (
                        <Box key={save.sort} css={styles.fact} data-inspector-saved={save.sort}>{m.inspectorSaved({ name: save.name, when: save.when, by: save.by })}</Box>
                    ))}
                </Box>
            )}
            <Box as="ul" css={styles.hints}>
                {touch ? <Box as="li" css={styles.hint}>{m.inspectorHintTouch()}</Box>
                    : hints.map((n) => <Box as="li" key={n} css={styles.hint}>{m.inspectorHint({ n, edits: editing.edits })}</Box>)}
            </Box>
        </Box>
    );
}

// ============================================================================
// Issues (R16)
// ============================================================================

/**
 * The Issues tab: every issue of the Flowchart and of its unsaved changes, each a control that selects what it names and
 * brings it into view, the field it names taking the keyboard in its Details. An issue of a change the narrowing hides
 * says on a line of its own which of the rail's choices hide its row, asked of e3 through its source's hidden pick, and
 * Go to issue on it is the frame's hidden pick (`goToWaiting`): those choices cleared, then selected once it is drawn.
 */
const FlowchartInspectorIssues = memo(function FlowchartInspectorIssues({ issues, value, picks, reveal, goToWaiting, ask, words }: FlowchartInspectorProps) {
    const styles = useSlotRecipe({ key: "flowchartInspector" })() as Styles;
    const m = words.m;
    // Each issue's rows of the rail's sources whose narrowing hides what it names: each source's hidden pick, and the row.
    const hidingsOf = (issue: FlowchartIssue): RowHiding[] => issue.hiding.flatMap((hiding) => {
        const pick = picks.get(hiding.sort);
        return pick === undefined ? [] : [{ pick, id: hiding.key }];
    });
    const hidings = issues.flatMap(hidingsOf);
    // The narrowing hides each, as the Flowchart knows: each says so at once while e3 is asked which choices do — asked
    // once at its record's revision and its narrowing, so a render that moves neither asks nothing. Asked after every
    // render: the revision and the narrowing land in renders of their own.
    useEffect(() => {
        if (hidings.length > 0) askHiding(hidings, true);
    });
    // What hides an issue's row, as far as e3 has said: `undefined` for any other issue, and for one nothing hides.
    const hiddenOfIssue = (issue: FlowchartIssue): readonly RowHidden[] | undefined => {
        const of = hidingsOf(issue);
        return of.length === 0 ? undefined : hiddenOf(of);
    };
    // Go to issue: what it names selected and brought into view — a change the narrowing hides through the frame's hidden
    // pick, the choices hiding it cleared first. Its row's Details is asked for the field it names, as the toolbar's issue
    // gone to asks, so Details opens where it is fixed; an issue naming none drops an earlier ask, which would otherwise
    // take the keyboard when that row's Details is next drawn.
    const goTo = (issue: FlowchartIssue) => {
        const sort = issue.where.sort;
        if (sort !== undefined && issue.at !== null && issue.at.kind !== "states") {
            ask(sort, issue.at.key, issue.field === undefined ? none : some(issue.field));
        }
        if (issue.at !== null && issue.hiding.length > 0) goToWaiting(issue.at, hiddenOfIssue(issue));
        else reveal(issue.at);
    };
    if (issues.length === 0) {
        return (
            <Box css={styles.empty} data-inspector-no-issues="">
                <Box as="span" css={styles.emptyTitle}>{m.inspectorNoIssues({ part: "title" })}</Box>
                <Box as="span" css={styles.emptyHint}>{m.inspectorNoIssues({ part: "hint" })}</Box>
            </Box>
        );
    }
    return (
        <Box as="ul" css={styles.issueList} data-inspector-issue-list="">
            {issues.map((issue, i) => {
                const hiddenBy = hiddenOfIssue(issue);
                const hidden = hiddenBy === undefined ? undefined : hiddenLine(hiddenBy, words, m);
                const sort = issue.where.sort;
                return (
                    <Box as="li" key={i}>
                        <chakra.button type="button" css={styles.issueItem} data-inspector-issue={issue.word.issue} onClick={() => goTo(issue)}>
                            <Box as="span" css={styles.issueWhere}>{m.issueWhere({ kind: sort === undefined ? undefined : kindName(value, sort), name: issue.where.name })}</Box>
                            <Box as="span" css={styles.issueMessage} data-kind={issue.blocking ? "invalid" : "warning"}>{m.issueText(issue.word)}</Box>
                            {hidden !== undefined && <Box as="span" css={styles.issueHidden} data-inspector-issue-hidden="">{hidden}</Box>}
                        </chakra.button>
                    </Box>
                );
            })}
        </Box>
    );
});
