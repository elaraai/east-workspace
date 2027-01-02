/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by's control, as an item of the builder's toolbar, straight after its
 * filters: the rail's own chip, led by the key of what is on in an icon's
 * place, its menu on the shared popover.
 *
 * Its words are the name of what is on, "Customer", and "Colour by" only while
 * nothing is; it folds to the key alone. On a phone it is
 * the key in a 44px button, its menu a view over the whole builder that says
 * what the legend's strip would, as none stands there.
 *
 * The keyboard keeps its place: its menu opens on the choice that is on, the
 * list's one tab stop, and a phone's view on its Back; the control is one button
 * in every form, so the focus its menu gives back stays on it as it is drawn
 * shorter; and Reset, which a press leaves with nothing to do, hands the focus
 * to the choice then on.
 *
 * Where the colours are the app's alone there is nothing to reset: the popover
 * has no foot, and a phone's view Done alone.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Box, Button, chakra, useRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRotateLeft, faCaretDown } from "@fortawesome/free-solid-svg-icons";
import { SliceEditPopover, type ToolbarItem } from "@elaraai/east-ui-components";
import { HOST_RANK, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { ColorKey, keySize } from "./key.js";
import { ColorMenu, ColorPhoneMenu, type ColorPhoneMenuProps } from "./menu.js";
import { colorWords } from "./messages.js";

/** The item's key in the toolbar's row: what a page finds it by (`data-toolbar-item`). */
export const COLOR_BY_ITEM = "color-by";

/** Its place among a phone's row's items: the filters' own, which it follows. */
const PHONE_ORDER = 1;

/** What the control shows, and what its menu does. */
export interface ColorByItemProps extends Omit<ColorPhoneMenuProps, "choicesRef"> {
    /** Whether there is anything to reset. */
    readonly changed: boolean;
    readonly onReset: () => void;
    /** Its fold steps' rank among the row's: past the filters' and the counts'. */
    readonly rank?: number | readonly number[] | undefined;
}

/** How much of its words the control has room for. */
type Form = "name" | "key";
const FORMS: readonly Form[] = ["name", "key"];

/** The control and its menu, in one of its forms. */
function ColorByControl({ form, open, onOpen, item }: { readonly form: Form | "phone"; readonly open: boolean; readonly onOpen: (open: boolean) => void; readonly item: ColorByItemProps }) {
    const styles = useSlotStyles("colorBy"), rail = useSlotStyles("sliceFrame"), phoneRow = useSlotStyles("toolbarPhone"), view = useSlotStyles("sliceFiltersView");
    const chip = useRecipe({ key: "chip" });
    const { on, scale, readOnly, changed, onReset } = item;
    const label = on?.label;
    const phone = form === "phone";
    const key = <ColorKey coloring={on} scale={scale} />;
    const trigger: ReactElement = phone ? (
        <chakra.button type="button" css={[phoneRow.filters, styles.phone]} data-color-by-trigger="" data-form={form} aria-label={colorWords.control(label)}>{key}</chakra.button>
    ) : (
        <chakra.button type="button" css={[rail.railTrigger, chip({ tone: "neutral" }), styles.trigger]} data-color-by-trigger="" data-form={form}
            title={colorWords.controlTip(label)} aria-label={colorWords.control(label)}>
            {key}
            {form === "name" && <Box as="span" css={on === undefined ? styles.word : styles.name}>{on?.label ?? colorWords.colorBy}</Box>}
            <FontAwesomeIcon icon={faCaretDown} data-chip-caret="" />
        </chakra.button>
    );
    const close = () => onOpen(false);
    const choices = useRef<HTMLDivElement>(null), pressed = useRef(false);
    const choiceOn = useCallback(() => choices.current?.querySelector<HTMLElement>("[role='radio'][aria-checked='true']") ?? null, []);
    // Reset is off once nothing is changed, and a button turned off drops the focus: the choice it left on takes it.
    const putBack = () => { pressed.current = true; onReset(); };
    useLayoutEffect(() => {
        if (changed || !pressed.current) return;
        pressed.current = false;
        choiceOn()?.focus();
    }, [changed, choiceOn]);
    // A phone's foot is its two actions side by side, as Filters' is; the popover's, a quiet one at its start and Done at its end.
    const foot: { readonly left?: ReactNode; readonly actions?: ReactNode } = phone ? {
        actions: <>
            {!readOnly && <chakra.button type="button" css={view.action} disabled={!changed} data-color-reset="" onClick={putBack}>{colorWords.reset}</chakra.button>}
            <chakra.button type="button" css={view.action} data-primary="" onClick={close}>{colorWords.done}</chakra.button>
        </>,
    } : readOnly ? {} : {
        left: <Button size="xs" variant="ghost" disabled={!changed} data-color-reset="" onClick={putBack}><FontAwesomeIcon icon={faArrowRotateLeft} />{colorWords.reset}</Button>,
        actions: <Button size="xs" variant="solid" onClick={close}>{colorWords.done}</Button>,
    };
    return (
        <SliceEditPopover open={open} onOpenChange={onOpen} trigger={trigger} ariaLabel={colorWords.colorBy} footLeft={foot.left} footActions={foot.actions}
            initialFocusEl={phone ? undefined : choiceOn}
            label={phone ? <>{colorWords.colorBy}{label !== undefined && <Box as="span" css={styles.title}>{label}</Box>}</> : colorWords.colorBy}>
            {phone ? <ColorPhoneMenu {...item} choicesRef={choices} /> : <ColorMenu {...item} choicesRef={choices} />}
        </SliceEditPopover>
    );
}

/**
 * The control as an item of a builder's toolbar (see the module docs).
 *
 * @param props - What it shows and what its menu does; the same object while nothing of it moves, so the row is not drawn again
 * @returns The item
 */
export function useColorByItem(props: ColorByItemProps): ToolbarItem {
    const [open, setOpen] = useState(false);
    return useMemo((): ToolbarItem => {
        const control = (form: Form | "phone") => <ColorByControl form={form} open={open} onOpen={setOpen} item={props} />;
        const { rank = HOST_RANK } = props;
        return {
            key: COLOR_BY_ITEM,
            forms: FORMS.map(control),
            rank: typeof rank === "number" ? rank : [...rank],
            held: open,
            version: `${props.on?.label ?? ""}\u0000${keySize(props.on, props.scale)}`,
            phone: { form: control("phone"), order: PHONE_ORDER },
        };
    }, [props, open]);
}
