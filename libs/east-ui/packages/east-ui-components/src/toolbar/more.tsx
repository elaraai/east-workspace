/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * More: a toolbar's menu of what its row has no room to show (east-workspace#1844, A8; #1915, B5-12). In the row it
 * is the theme's ghost icon button at the row's 28px, an ellipsis, named More; in a phone's row, the 44px square the
 * row's other controls are. Its lines stand in groups, a separator between each two that hold any: a press is a line,
 * its icon in the line's mark, and does what the button it stands for does; a choice is its name over its options,
 * the chosen one marked, and picks as its control does.
 *
 * What a press opens — a form, a menu of reasons — hangs from More, the control that opened it, as it would hang from
 * the button the line stands for: the press is handed More's button. The menu gives the focus back to More as it
 * closes, in the very turn the line is chosen — ahead of the frame after which a popover the press opened listens for
 * the focus leaving it — and what the press opened then takes the focus as it would from its own button.
 *
 * The app's items gather in one (`app-items.tsx`), and so do the Record's cases on its ticked rows past their first
 * (e3-ui-components' `record/toolbar.tsx`).
 *
 * @packageDocumentation
 */

import { Fragment, useRef } from "react";
import { Box, chakra, Menu as ChakraMenu, useRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconProp } from "@fortawesome/fontawesome-svg-core";
import { faCheck, faEllipsis } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { FrameMenuLayer } from "../layout/builder-frame/frame-layer.js";
import { useSlotStyles } from "../theme/slot-styles.js";
import { toolbarMessages } from "./messages.js";

const stringEqual = equalFor(StringType);

/** A line of More that does what a button does: its words, its icon in the line's mark. */
export interface ToolbarMorePress {
    readonly kind: "press";
    /** Its key, its own among More's lines: what its line's `data-toolbar-more-item` says. */
    readonly key: string;
    /** The line's words. */
    readonly label: string;
    /** Its icon; none leaves the mark empty. */
    readonly icon?: IconProp | undefined;
    /** What the line's tooltip says. */
    readonly tooltip?: string | undefined;
    /** Whether it is off. */
    readonly disabled: boolean;
    /** What choosing it does — what the button's press does — handed More's button, which what it opens hangs from. */
    readonly onPress: (anchor: HTMLElement) => void;
}

/** A choice, as More lists it: its name over its options, the chosen one marked. */
export interface ToolbarMoreChoice {
    readonly kind: "choice";
    /** Its key, its own among More's lines. */
    readonly key: string;
    /** What the choice is of: the group's heading. */
    readonly label: string;
    /** The options, in order. */
    readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    /** The chosen option's value. */
    readonly value: string;
    /** Whether it is off. */
    readonly disabled: boolean;
    /** What choosing an option does: what the control's pick does. */
    readonly onPick: (value: string) => void;
}

/** A line of More. */
export type ToolbarMoreLine = ToolbarMorePress | ToolbarMoreChoice;

/**
 * The data attributes a host marks its More's button with — what its tests and its own recipe find it by: the app's
 * items' More is `data-toolbar-more`, the Record's cases' `data-record-cases-more`, so each is found apart from the other.
 */
export type ToolbarMoreAttributes = { readonly [name: `data-${string}`]: string | undefined };

/** Props of {@link ToolbarMore}: its lines, where it stands, and its host's data attributes on its button. */
export type ToolbarMoreProps = {
    /** Its lines, a group at a time, in order: a separator stands between each two groups that hold any. */
    readonly groups: ReadonlyArray<ReadonlyArray<ToolbarMoreLine>>;
    /** Whether it stands in a phone's row: the 44px square. */
    readonly phone?: boolean | undefined;
} & ToolbarMoreAttributes;

/** A press's line, as the menu names it: its own among every line's — an option of a choice may be valued as a press is keyed. */
const pressValue = (key: string) => `press:${key}`;

/** An option's line, as the menu names it: its own among every line's — two choices may hold an option of one value. */
const optionValue = (key: string, value: string) => `option:${JSON.stringify([key, value])}`;

/** One group's lines: each press a line, each choice its name over its options. */
function MoreLines({ lines }: { lines: ReadonlyArray<ToolbarMoreLine> }) {
    const menu = useSlotStyles("menu");
    return (
        <>
            {lines.map((line) => {
                if (line.kind === "press") {
                    return (
                        <ChakraMenu.Item key={line.key} value={pressValue(line.key)} disabled={line.disabled} title={line.tooltip} data-toolbar-more-item={line.key}>
                            <Box as="span" css={menu.itemIndicator}>{line.icon !== undefined && <FontAwesomeIcon icon={line.icon} />}</Box>
                            {line.label}
                        </ChakraMenu.Item>
                    );
                }
                return (
                    <ChakraMenu.RadioItemGroup key={line.key} value={optionValue(line.key, line.value)} data-toolbar-more-item={line.key}
                        onValueChange={(d) => {
                            const picked = line.options.find((option) => stringEqual(optionValue(line.key, option.value), d.value));
                            if (!line.disabled && picked !== undefined && !stringEqual(picked.value, line.value)) line.onPick(picked.value);
                        }}>
                        {/* The group's name, by which its options are read out: `Shift`, then `Late, checked`. */}
                        <ChakraMenu.ItemGroupLabel>{line.label}</ChakraMenu.ItemGroupLabel>
                        {line.options.map((option) => (
                            <ChakraMenu.RadioItem key={option.value} value={optionValue(line.key, option.value)} disabled={line.disabled}>
                                <Box as="span" css={menu.itemIndicator}>{stringEqual(option.value, line.value) && <FontAwesomeIcon icon={faCheck} />}</Box>
                                {option.label}
                            </ChakraMenu.RadioItem>
                        ))}
                    </ChakraMenu.RadioItemGroup>
                );
            })}
        </>
    );
}

/**
 * More, and its menu while open — see the module docs.
 *
 * @param props - Its groups of lines, whether it stands in a phone's row, and its host's data attributes on its button
 * @returns The button, and its menu while open
 */
export function ToolbarMore({ groups, phone = false, ...attributes }: ToolbarMoreProps) {
    const iconButton = useRecipe({ key: "iconButton" });
    const phoneStyles = useSlotStyles("toolbarPhone");
    const trigger = useRef<HTMLButtonElement | null>(null);
    const label = toolbarMessages.more();
    const shown = groups.filter((group) => group.length > 0);
    return (
        <ChakraMenu.Root positioning={{ placement: "bottom-end" }} onSelect={(d) => {
            for (const group of shown) {
                const line = group.find((it) => it.kind === "press" && stringEqual(pressValue(it.key), d.value));
                if (line === undefined || line.kind !== "press") continue;
                const anchor = trigger.current;
                if (!line.disabled && anchor !== null) line.onPress(anchor);
                return;
            }
        }}>
            <ChakraMenu.Trigger asChild>
                <chakra.button ref={trigger} type="button" css={phone ? phoneStyles.search : iconButton({ variant: "ghost", size: "sm" })}
                    aria-label={label} title={label} {...attributes}>
                    <FontAwesomeIcon icon={faEllipsis} />
                </chakra.button>
            </ChakraMenu.Trigger>
            <FrameMenuLayer label={label}>
                {shown.map((group, i) => (
                    <Fragment key={i}>
                        {i > 0 && <ChakraMenu.Separator />}
                        <MoreLines lines={group} />
                    </Fragment>
                ))}
            </FrameMenuLayer>
        </ChakraMenu.Root>
    );
}
