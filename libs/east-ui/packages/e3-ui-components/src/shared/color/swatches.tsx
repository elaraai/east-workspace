/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A strip of colours to choose one of: a Studio series' (#1873), each colour a
 * dot, and the ones Colour by offers for a value, each the legend's square
 * swatch. A choice said in words — Auto — is its words, and one of a colour
 * alone is named by its tooltip. The one that is on does nothing pressed.
 *
 * @packageDocumentation
 */

import type { CSSProperties } from "react";
import { Box, chakra, useChakraContext } from "@chakra-ui/react";
import { resolveColor, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { Tip } from "../tip.js";

/** One choice of a strip: a colour, words, or a colour and its words. */
export interface SwatchChoice {
    /** What it is called in the page (`data-swatch`), and what choosing it tells. */
    readonly key: string;
    /** Its colour, as a theme token; `undefined` for one said in words alone. */
    readonly token: string | undefined;
    /** Its name, for its tooltip and the keyboard: one of a colour alone. */
    readonly label?: string | undefined;
    /** Its words, drawn in it. */
    readonly words?: string | undefined;
    /** Whether it is the one that is on. */
    readonly on: boolean;
}

/** Props of {@link SwatchStrip}: besides these, its `data-*` attributes, set on its group. */
export interface SwatchStripProps {
    /** The strip's name. */
    readonly label: string;
    /** `round`, a dot each; `square`, the legend's swatch each. */
    readonly shape: "round" | "square";
    readonly choices: readonly SwatchChoice[];
    /** Told the key of a choice pressed, never the one's that is on. */
    readonly onPick: (key: string) => void;
    /** Its group's `data-*` attributes. */
    readonly [data: `data-${string}`]: string | undefined;
}

/** The strip (see the module docs). */
export function SwatchStrip({ label, shape, choices, onPick, ...data }: SwatchStripProps) {
    const styles = useSlotStyles("colorSwatches", { shape });
    const system = useChakraContext();
    return (
        <Box css={styles.root} role="group" aria-label={label} {...data}>
            {choices.map((choice) => {
                const { on } = choice;
                const button = (
                    <chakra.button key={choice.key} type="button" css={styles.swatch} data-swatch={choice.key} data-state={on ? "on" : "off"}
                        aria-pressed={on} aria-label={choice.words === undefined ? choice.label : undefined} onClick={() => { if (!on) onPick(choice.key); }}>
                        {choice.token !== undefined && (
                            <Box as="span" css={styles.color} data-token={choice.token} aria-hidden="true"
                                style={{ "--swatch-color": resolveColor(system, choice.token) } as CSSProperties} />
                        )}
                        {choice.words}
                    </chakra.button>
                );
                return choice.words === undefined && choice.label !== undefined ? <Tip key={choice.key} tip={choice.label}>{button}</Tip> : button;
            })}
        </Box>
    );
}
