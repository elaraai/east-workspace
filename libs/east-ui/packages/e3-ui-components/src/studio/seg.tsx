/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Configure tab's small controls (#1672), as the spec draws them: a
 * segment group — a visual's view, its kind, an option, a value's period —
 * filling its row: 24px of names (an icon before one that has it) while it has
 * three segments or fewer, else 32px of icons, each named by its tooltip; a
 * switch for a yes or no; the tooltip an icon-only button carries (NFR-1),
 * as the builder's history bar's; and a heading that folds in place, saying
 * while closed what it holds set ({@link Fold}, #1960).
 *
 * A group is the `studioInspector` recipe's `seg` — the design system's
 * segment group, which the spec's editor draws; the switch is the shared
 * `Switch`, labelled by the field it is drawn in. A group of names never cuts
 * one: where they do not fit its row side by side — a pane a scroll bar
 * narrows — it stacks them, a row each.
 *
 * @packageDocumentation
 */

import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Box, Portal, Tooltip, chakra, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons";
import { BooleanType, StringType, defaultValue, equalFor, isValueOf, isVariant, none, some, variant } from "@elaraai/east";
import { Switch, type FieldSpecValue } from "@elaraai/east-ui/internal";
import { EastChakraSwitch, type SwitchValue } from "@elaraai/east-ui-components";
import { WordsLine } from "@elaraai/east-ui-components/internal";
import { useStudioMessages } from "./messages.js";

type Styles = Record<string, SystemStyleObject>;

const stringEqual = equalFor(StringType);
/** A switch with nothing set: East's default for the shared Switch. */
const SWITCH: SwitchValue = defaultValue(Switch.Types.Switch);

/**
 * A tooltip naming what it wraps — an icon-only button.
 *
 * @param props - What it says, and the button
 * @returns The button, with its tooltip
 */
export function Tip({ tip, children }: { tip: string; children: ReactElement }) {
    return (
        <Tooltip.Root openDelay={250}>
            <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
            <Portal><Tooltip.Positioner><Tooltip.Content>{tip}</Tooltip.Content></Tooltip.Positioner></Portal>
        </Tooltip.Root>
    );
}

/**
 * One segment of a strip.
 *
 * @property key - What it stands for
 * @property label - Its name: its words, or its icon's tooltip and accessible name
 * @property icon - A Font Awesome solid icon name, drawn in its words' place where the strip has more than three segments
 * @property disabled - Whether it cannot be chosen
 * @property tone - A theme status colour its icon is drawn in (`data-tone`): a deck's statuses' dots (#1879)
 */
export interface SegOption {
    readonly key: string;
    readonly label: string;
    readonly icon?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly tone?: "success" | "warning" | "danger" | "info" | "neutral" | undefined;
}

/** Props of {@link SegStrip}. */
export interface SegStripProps {
    /** The strip's name, for the keyboard. */
    label: string;
    /** What it is called in the page (`data-seg-strip`). */
    name: string;
    /** Its segments, in order. */
    options: readonly SegOption[];
    /** The chosen segment's key; `undefined` for none. */
    current: string | undefined;
    /** Told the key of a segment chosen — never the chosen one's. */
    onPick: (key: string) => void;
    /** As wide as its names, not its row: a group inside a pill. */
    fit?: boolean | undefined;
}

/**
 * A segment group: one choice of a few, the chosen one pressed. While it has
 * three segments or fewer each says its name, after its icon where it has
 * one, in a group 24px tall; past three, where each has an icon, each draws
 * its icon in a group 32px tall, named by its tooltip and for the keyboard.
 *
 * @param props - Its name, its segments, the chosen one, and what a choice does
 * @returns The group
 */
export function SegStrip({ label, name, options, current, onPick, fit }: SegStripProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const iconic = options.length > 3 && options.every((option) => option.icon !== undefined);
    const root = useRef<HTMLDivElement>(null);
    // Whether its names fit its row side by side, in equal segments: measured as it is laid out, and again as its row
    // or a name's width changes — the pane resized, a scroll bar come, its font arrived.
    const [stacked, setStacked] = useState(false);
    useLayoutEffect(() => {
        const group = root.current;
        if (group === null || iconic || fit === true) return undefined;
        const measure = () => setStacked(!namesFit(group));
        measure();
        if (typeof ResizeObserver !== "function") return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(group);
        for (const said of group.querySelectorAll("[data-seg-name]")) observer.observe(said);
        return () => observer.disconnect();
    }, [iconic, fit, options]);
    return (
        <chakra.div ref={root} css={styles.seg} role="group" aria-label={label} data-seg-strip={name} data-size={iconic ? "md" : "sm"}
            data-fit={fit === true ? "" : undefined} data-stack={stacked ? "" : undefined}>
            {options.map((option) => {
                const on = current !== undefined && stringEqual(option.key, current);
                const button = (
                    <chakra.button key={option.key} type="button" css={styles.segItem} data-state={on ? "on" : "off"} aria-pressed={on}
                        aria-label={iconic ? option.label : undefined} disabled={option.disabled === true} data-seg={option.key} data-tone={option.tone}
                        onClick={() => { if (!on) onPick(option.key); }}>
                        {option.icon !== undefined && <FontAwesomeIcon icon={["fas", option.icon as IconName]} />}
                        {!iconic && <span data-seg-name="">{option.label}</span>}
                    </chakra.button>
                );
                return iconic ? <Tip key={option.key} tip={option.label}>{button}</Tip> : button;
            })}
        </chakra.div>
    );
}

/** A segment's padding at each side, and the room between its icon and its name, in px: the recipe's. */
const SEG_PAD = 8;
const SEG_GAP = 6;

/**
 * Whether a group's names fit its row side by side: the widest segment — its
 * icon, its name whole, its padding — times how many there are, inside the
 * group's edge and its dividers. A group not laid out yet fits.
 *
 * @param group - The group's element
 * @returns Whether they fit
 */
function namesFit(group: HTMLElement): boolean {
    const segments = [...group.querySelectorAll<HTMLElement>("button")];
    const room = group.clientWidth - Math.max(0, segments.length - 1);
    if (room <= 0 || segments.length === 0) return true;
    const widest = Math.max(...segments.map((segment) => {
        const said = segment.querySelector<HTMLElement>("[data-seg-name]");
        const mark = segment.querySelector("svg");
        return 2 * SEG_PAD + (said === null ? 0 : said.scrollWidth) + (mark === null ? 0 : mark.getBoundingClientRect().width + SEG_GAP);
    }));
    return Math.ceil(widest) * segments.length <= room;
}

/**
 * A yes or no, as a switch: one edit as it is flipped. Drawn in a form's
 * field, it is labelled by the field; drawn in a row of its own — a deck's
 * status's pulse (#1879) — by its own label, beside it.
 *
 * @param props - Whether it is on, what a flip does, and its own label where no field labels it
 * @returns The switch
 */
export function YesNo({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label?: string | undefined }) {
    const value = useMemo((): SwitchValue => ({
        ...SWITCH,
        checked,
        label: label === undefined ? none : some(label),
        onChange: some((next: boolean) => { onChange(next); return null; }),
    }), [checked, onChange, label]);
    return <EastChakraSwitch value={value} />;
}

/** Props of {@link Fold}: besides these, its `data-*` attributes, set on its box. */
export interface FoldProps {
    /** Its heading's words, and its body's name. */
    label: string;
    /** What it holds set, said after its heading while it is closed — none says nothing. */
    said: readonly string[];
    /** Whether it is open: its host holds it. */
    open: boolean;
    /** Told whether it is to be open, as its heading is pressed. */
    onOpen: (open: boolean) => void;
    /** Its body, drawn while it is open. */
    children?: ReactNode;
    /** Its box's `data-*` attributes. */
    [data: `data-${string}`]: string | undefined;
}

/**
 * A heading that folds in place (#1960, #1961): one row — a chevron, its
 * label and, closed, what it holds set (`Axes · value, x`) cut at a whole word
 * — that opens its body under it, a form column. Its host holds whether it is
 * open. Its looks are the `studioInspector` recipe's `fold` slots.
 *
 * @param props - Its label, what it holds set, whether it is open, what a press does, its body and its box's data attributes
 * @returns The heading, and its body while open
 */
export function Fold({ label, said, open, onOpen, children, ...data }: FoldProps) {
    const styles = useSlotRecipe({ key: "studioInspector" })() as Styles;
    const m = useStudioMessages();
    const id = useId();
    return (
        <Box data-fold="heading" {...data}>
            <chakra.button type="button" css={styles.fold} aria-expanded={open} aria-controls={id} onClick={() => onOpen(!open)}>
                <chakra.span css={styles.foldMark} aria-hidden><FontAwesomeIcon icon={faChevronDown} /></chakra.span>
                <chakra.span css={styles.foldLabel} data-fold-label="">{label}</chakra.span>
                {said.length > 0 && <>{" "}<WordsLine css={styles.foldSaid} data-fold-said="" text={m.foldSaid({ words: said })} /></>}
            </chakra.button>
            {open && <Box id={id} css={styles.menuForm} role="group" aria-label={label} data-fold-body="">{children}</Box>}
        </Box>
    );
}

/**
 * How a form over a struct draws its fields as the spec's Configure tab does
 * (FieldForm's `renderControl`): a choice of three cases or fewer that hold
 * nothing as a segment group — and one of more where its names are short, a
 * date's buckets — and a yes or no as a switch; any other field as the form
 * draws it, a longer choice as its select. An Option's choice is set to some
 * case — the form wraps it.
 *
 * @param struct - The struct the form edits, as it stands
 * @param short - The fields of more than three cases whose names are short enough for segments
 * @returns The form's `renderControl`
 */
export function segControls(struct: Readonly<Record<string, unknown>>, short: readonly string[] = []) {
    return (spec: FieldSpecValue, change: (value: unknown) => void): ReactNode | undefined => {
        const field = spec.path[0];
        if (field === undefined || spec.path.length !== 1) return undefined;
        const at = struct[field];
        const held = spec.optional ? (isVariant(at) && stringEqual(at.type, "some") ? at.value : undefined) : at;
        if (spec.editor.type === "select") {
            if (spec.editor.value.length > 3 && !short.some((name) => stringEqual(name, field))) return undefined;
            return (
                <SegStrip label={spec.label} name={field} options={spec.editor.value.map((option) => ({ key: option.case, label: option.label }))}
                    current={isVariant(held) ? held.type : undefined} onPick={(key) => change(variant(key, null))} />
            );
        }
        if (spec.editor.type === "checkbox") return <YesNo checked={isValueOf(held, BooleanType) && held} onChange={change} />;
        return undefined;
    };
}
