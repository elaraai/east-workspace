/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The stacked bars' legend (#1983, #2113): a strip on the builder's footer,
 * its caption, then each stage's swatch and name. A name under the pointer, or
 * the keyboard's, stands out, and every other stage's slices are dimmed on the
 * bars of the surface (`BarStageContext`), without drawing anything else
 * again; a click on a name holds it so, and another lets it go, as does its
 * leaving the legend: no name would be left to let it go by.
 *
 * The strip is any legend's: Colour by's is drawn by the same parts
 * (`../color/legend.tsx`), and a builder that has both draws one strip, the
 * colours' part first and the bars' after a rule. Each part has its own store,
 * so pointing at an entry of one never dims the other's.
 *
 * @packageDocumentation
 */

import { useContext, useEffect, useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Box, useChakraContext, type SystemStyleObject } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { resolveColor, useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { BarStageContext, type BarLegendData, type BarStageStore } from "./stages.js";

const stringEqual = equalFor(StringType);

/** One entry of a legend: its swatch and its words. */
export interface LegendEntry {
    /** What its store names it by. */
    readonly key: string;
    readonly label: string;
    /** Its swatch's colour, as CSS; `undefined` for a hollow one: no value. */
    readonly color: string | undefined;
    /** Whether its swatch is edged, as a number's step's is. */
    readonly edged?: boolean | undefined;
}

/** Props of {@link LegendPart}. */
export interface LegendPartProps {
    /** Its caption. */
    readonly title: string | undefined;
    readonly entries: readonly LegendEntry[];
    /** Where its entry held up is kept: `null` for a legend that holds none up. */
    readonly store: BarStageStore | null;
    /** What a page finds its caption and its entries by: `data-plan-bar-legend-title`, `data-plan-bar-stage`. */
    readonly marks: { readonly title: `data-${string}`; readonly entry: `data-${string}` };
    /** Whether it follows another part of the strip, a rule before it. */
    readonly next?: boolean | undefined;
    /** What it says in its entries' place. */
    readonly children?: ReactNode;
}

const NO_SUBSCRIBE = () => () => undefined;
const NO_ENTRY = () => undefined;

/**
 * Lets the entry pointed at, and the one a click holds, go once the legend lists it no more. A legend does so itself while
 * it is drawn; a host whose legend may go with what it dims still drawn does beside it, with no entries then. Going from one
 * place of the host's to another, a legend lets go of nothing.
 *
 * @param store - Where the entry held up is kept; `null` for nowhere
 * @param entries - What the legend lists
 */
export function useLetGo(store: BarStageStore | null, entries: readonly { readonly key: string }[]): void {
    useEffect(() => {
        if (store === null) return;
        const gone = (key: string | undefined) => key !== undefined && !entries.some((one) => stringEqual(one.key, key));
        if (gone(store.held())) store.hold(undefined);
        if (gone(store.get())) store.set(undefined);
    }, [store, entries]);
}

/**
 * One legend of a strip: its caption, and its entries, each a button that
 * holds its entry up — or, where none is held up, its swatch and its words.
 * An entry held up is let go as it leaves the legend.
 *
 * @param props - Its caption, its entries, and where the one held up is kept
 * @returns The part
 */
export function LegendPart({ title, entries, store, marks, next, children }: LegendPartProps) {
    const styles = useSlotStyles("stackedBars"), slot = useSlotClass();
    const subscribe = store === null ? NO_SUBSCRIBE : store.subscribe;
    const active = useSyncExternalStore(subscribe, store === null ? NO_ENTRY : store.get, NO_ENTRY);
    const held = useSyncExternalStore(subscribe, store === null ? NO_ENTRY : store.held, NO_ENTRY);
    useLetGo(store, entries);
    return (
        <div className={slot(styles.legendPart)}>
            {title !== undefined && (
                <span className={next === true ? slot(styles.legendTitle, styles.legendNext) : slot(styles.legendTitle)} {...{ [marks.title]: "" }}>{title}</span>
            )}
            {(entries.length > 0 || children === undefined) && <div className={next === true && title === undefined ? slot(styles.legendItems, styles.legendNext) : slot(styles.legendItems)}>
                {entries.map((entry) => {
                    const isActive = active !== undefined && stringEqual(active, entry.key);
                    const isHeld = held !== undefined && stringEqual(held, entry.key);
                    const inside = <>
                        <span className={slot(styles.legendSwatch)} style={{ "--bar-swatch-bg": entry.color } as CSSProperties} aria-hidden="true"
                            data-edged={entry.edged === true ? "" : undefined} data-hollow={entry.color === undefined ? "" : undefined} />
                        <span>{entry.label}</span>
                    </>;
                    const mark = { [marks.entry]: entry.key };
                    if (store === null) return <span key={entry.key} className={slot(styles.legendItem)} {...mark}>{inside}</span>;
                    return (
                        <button
                            key={entry.key}
                            type="button"
                            className={slot(styles.legendItem)}
                            {...mark}
                            aria-pressed={isHeld}
                            data-active={isActive ? "" : undefined}
                            data-held={isHeld ? "" : undefined}
                            data-dim={active !== undefined && !isActive ? "" : undefined}
                            onPointerEnter={() => store.set(entry.key)}
                            onPointerLeave={() => store.set(undefined)}
                            onFocus={() => store.set(entry.key)}
                            onBlur={() => store.set(undefined)}
                            onClick={() => store.hold(isHeld ? undefined : entry.key)}
                        >
                            {inside}
                        </button>
                    );
                })}
            </div>}
            {children}
        </div>
    );
}

/** Props of {@link BarLegend}. */
export interface BarLegendProps {
    /** The surface's stages, each once, and their caption. */
    readonly legend: BarLegendData;
    /** What the strip is called where it has no caption. */
    readonly label: string;
    /** Its place among what its host draws, from the host's own recipe. */
    readonly css?: SystemStyleObject | undefined;
}

/** What a page finds the bars' caption and stages by. */
const BAR_MARKS = { title: "data-plan-bar-legend-title", entry: "data-plan-bar-stage" } as const;

/**
 * The bars' part of a strip: on a strip of its own, or after the colours'.
 *
 * @param props - The stages and their caption, and whether it follows another part
 * @returns The part
 */
export function BarLegendPart({ legend, next }: { readonly legend: BarLegendData; readonly next?: boolean | undefined }) {
    const system = useChakraContext(), store = useContext(BarStageContext);
    const entries = useMemo(() => legend.stages.map((stage): LegendEntry => ({ key: stage.key, label: stage.label, color: resolveColor(system, stage.color), edged: stage.step })), [legend, system]);
    return <LegendPart title={legend.title} entries={entries} store={store} marks={BAR_MARKS} next={next} />;
}

/** The legend (see the module docs). */
export function BarLegend({ legend, label, css }: BarLegendProps) {
    const styles = useSlotStyles("stackedBars");
    return (
        <Box css={css === undefined ? styles.legend : [styles.legend, css]} role="region" aria-label={legend.title ?? label} data-plan-bar-legend="">
            <BarLegendPart legend={legend} />
        </Box>
    );
}
