/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The eye beside its menu — where the app's optimiser takes one decision at a
 * time as well as them all. One box of two parts, as Save and its chevron are:
 * the eye starts the run that may change everything, and the chevron lists
 * every run, each by what it decides. With no run over everything the eye
 * opens the menu. While a run is out the eye is Stop and the chevron is off.
 *
 * The entry under the pointer, or the keyboard, is told to the builder
 * (`onAim`), which lights what that run would change.
 *
 * @packageDocumentation
 */

import { Fragment, useCallback, useMemo, useState } from "react";
import { Box, chakra, Menu as ChakraMenu, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight, faChevronDown } from "@fortawesome/free-solid-svg-icons";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { FrameMenuLayer } from "../layout/builder-frame/frame-layer.js";
import { OptimiseButton, type OptimiseButtonProps } from "./button.js";
import { ElaraEye } from "./eye.js";

type Styles = Record<string, SystemStyleObject>;

/** One run of the app's optimiser, as the menu lists it. */
export interface OptimiseChoice {
    /** Its key, which `onPick` and `onAim` are given. */
    readonly key: string;
    /** What it decides: `Whole day`, `Bays → Shelves`. */
    readonly label: string;
    /** What of it changes, after its label: `Bay and time`. */
    readonly detail?: string | undefined;
    /** The icons of the parts it decides, an arrow between two; none for a run over everything, which has the eye. */
    readonly icons: readonly string[];
    /** Whether it may change everything: listed first, apart from the rest. */
    readonly whole: boolean;
}

/** Props of {@link OptimiseMenuButton}: the eye's own, and its menu's. */
export interface OptimiseMenuButtonProps extends Omit<OptimiseButtonProps, "onRun"> {
    /** Every run, in the order the app gives them. */
    readonly choices: readonly OptimiseChoice[];
    /** Starts a run. */
    readonly onPick: (key: string) => void;
    /** The entry the menu is on; `undefined` as it leaves them, or closes. */
    readonly onAim?: ((key: string | undefined) => void) | undefined;
}

/**
 * The eye beside its menu — see the module docs.
 *
 * @param props - The eye's props, the runs, and what picking one does ({@link OptimiseMenuButtonProps})
 * @returns The two, one box
 */
export function OptimiseMenuButton({ choices, onPick, onAim, ...eye }: OptimiseMenuButtonProps) {
    const recipe = useSlotRecipe({ key: "optimise" });
    const styles = useMemo(() => recipe({ size: eye.size ?? "md" }) as Styles, [recipe, eye.size]);
    const [open, setOpen] = useState(false);
    const whole = choices.find(choice => choice.whole), title = `Optimise ${eye.period}`;
    const listed = useMemo(() => [...choices.filter(choice => choice.whole), ...choices.filter(choice => !choice.whole)], [choices]);
    const change = useCallback((next: boolean) => { setOpen(next); if (!next) onAim?.(undefined); }, [onAim]);
    return (
        <Box css={styles.split} data-optimise-split="" data-running={eye.running ? "" : undefined}>
            <OptimiseButton {...eye} onRun={() => { if (whole === undefined) change(true); else onPick(whole.key); }} />
            <ChakraMenu.Root open={open} onOpenChange={details => change(details.open)} onSelect={details => onPick(details.value)} positioning={{ placement: "bottom-end" }}
                onHighlightChange={details => onAim?.(details.highlightedValue ?? undefined)}>
                <ChakraMenu.Trigger asChild>
                    <chakra.button type="button" css={styles.splitMore} disabled={eye.disabled === true || eye.running} aria-label="Choose what to optimise" title="Choose what to optimise" data-optimise-more="">
                        <FontAwesomeIcon icon={faChevronDown} />
                    </chakra.button>
                </ChakraMenu.Trigger>
                <FrameMenuLayer label={title} data-optimise-menu="">
                    <ChakraMenu.ItemGroup>
                        <ChakraMenu.ItemGroupLabel css={styles.choiceTitle}>{title}</ChakraMenu.ItemGroupLabel>
                        {listed.map((choice, i) => <Fragment key={choice.key}>
                            {i > 0 && listed[i - 1]!.whole && !choice.whole && <ChakraMenu.Separator />}
                            <ChakraMenu.Item value={choice.key} css={styles.choice} data-optimise-choice={choice.key}>
                                <Box as="span" css={styles.choiceIcons} aria-hidden="true">
                                    {choice.icons.length === 0 ? <ElaraEye size={14} /> : choice.icons.map((icon, at) => <Fragment key={at}>
                                        {at > 0 && <FontAwesomeIcon icon={faArrowRight} data-choice-arrow="" />}<FontAwesomeIcon icon={["fas", icon as IconName]} />
                                    </Fragment>)}
                                </Box>
                                <Box as="span" css={styles.choiceLabel}>{choice.label}</Box>
                                {choice.detail !== undefined && <Box as="span" css={styles.choiceDetail}>{choice.detail}</Box>}
                            </ChakraMenu.Item>
                        </Fragment>)}
                    </ChakraMenu.ItemGroup>
                </FrameMenuLayer>
            </ChakraMenu.Root>
        </Box>
    );
}
