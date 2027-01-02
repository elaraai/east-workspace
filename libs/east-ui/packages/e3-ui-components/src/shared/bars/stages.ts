/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What stacked bars are made of (#1983, #2113): the stages a bar's amounts are
 * split by, each in its colour; what a bar comes to, and what a run of bars is
 * drawn against; the legend of every run on a surface; and which stage the
 * legend holds up, kept outside React's state so only the bars drawn hear it.
 * While a colour is chosen for a builder's items, a run's stages step down the
 * one-hue ramp ({@link oneHue}), so a hue means one thing at a time.
 * The Plan's `Plan.barCells` and the Allocation's summary both draw by it
 * (`stacked-bar.tsx`, `bar-legend.tsx`).
 *
 * @packageDocumentation
 */

import { createContext, useContext, useSyncExternalStore } from "react";
import { StringType, compareFor, equalFor, type ValueTypeOf } from "@elaraai/east";
import type { Plan } from "@elaraai/e3-ui/internal";

const compareString = compareFor(StringType);
const stringEqual = equalFor(StringType);

/** A stage as an app declares it: its key, its label and its colour. */
export type BarStageValue = ValueTypeOf<typeof Plan.Types.BarStage>;
/** A bar's amounts, by stage. */
export type BarValues = ReadonlyMap<string, number>;

/** Design-system accent palette cycled when a stage omits `color` or when stages are auto-discovered. */
export const BAR_STAGE_PALETTE = [
    "brand.solid",
    "accent.teal",
    "accent.purple",
    "accent.blue",
    "accent.orange",
    "accent.yellow",
    "accent.pink",
    "accent.slate",
] as const;

/** A resolved stacked-bar stage ready for rendering, tooltips, and the docked legend. */
export interface ResolvedBarStage {
    /** Category key matching entries in each bar's amounts. */
    readonly key: string;
    /** Display label (defaults to `key`). */
    readonly label: string;
    /** Theme token or CSS colour string (resolved via `resolveColor`). */
    readonly color: string;
    /** Whether its colour is a step of the one-hue ramp: its legend's swatch is then edged, as a number's step's is. */
    readonly step?: boolean | undefined;
}

/** A surface's legend: its caption, and each stage once. */
export interface BarLegendData {
    /** Optional uppercase caption: the first run's that gives one. */
    readonly title: string | undefined;
    /** Deduplicated stages in first-seen declared order. */
    readonly stages: readonly ResolvedBarStage[];
}

/**
 * A run of bars' stages, in order: those declared, each keeping its place (stacked bottom to top, listed left to right in the
 * legend) and taking the palette's next colour where it gives none; or, with none declared, every key its bars name, in East's
 * string order.
 *
 * @param declared - The stages as declared
 * @param bars - Each bar's amounts
 * @returns The stages
 */
export function resolveStages(declared: readonly BarStageValue[], bars: Iterable<BarValues>): ResolvedBarStage[] {
    if (declared.length > 0) {
        return declared.map((stage, i) => ({
            key: stage.key,
            label: stage.label.type === "some" ? stage.label.value : stage.key,
            color: stage.color.type === "some" ? stage.color.value : BAR_STAGE_PALETTE[i % BAR_STAGE_PALETTE.length]!,
        }));
    }
    const keys = new Set<string>();
    for (const values of bars) for (const key of values.keys()) keys.add(key);
    return [...keys].sort(compareString).map((key, i) => ({ key, label: key, color: BAR_STAGE_PALETTE[i % BAR_STAGE_PALETTE.length]! }));
}

/** The ramp's steps stages take, three and more than three: never its palest, which reads as the room a bar has left. */
const FEW_STEPS = [4, 3, 2] as const, RAMP_STEPS = [5, 4, 3, 2] as const;

/**
 * A run's stages in one hue, the brand's ramp: what a surface's bars are drawn by while Colour by is on, whatever colours
 * the app gave them. They step down it from their first; past its last, the rest share that one.
 *
 * @param stages - A run's stages
 * @param among - Every stage of the surface, in its legend's order, so a stage is one colour in each run and in the legend
 * @returns The run's stages, each in its step
 */
export function oneHue(stages: readonly ResolvedBarStage[], among: readonly ResolvedBarStage[] = stages): ResolvedBarStage[] {
    const steps: readonly number[] = among.length <= FEW_STEPS.length ? FEW_STEPS : RAMP_STEPS;
    const last = steps.length - 1;
    return stages.map((stage) => {
        const place = among.findIndex((one) => stringEqual(one.key, stage.key));
        return { ...stage, color: `heat.${steps[place < 0 ? last : Math.min(place, last)]!}`, step: true };
    });
}

/** What a stage of a bar draws: its amount, where it is a number above nothing. */
export function stageAmount(values: BarValues, stage: ResolvedBarStage): number | undefined {
    const v = values.get(stage.key);
    return v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined;
}

/**
 * What a bar comes to: the sum of its stages' positive finite amounts.
 *
 * @param values - The bar's amounts
 * @param stages - The stages to count
 * @returns The total; 0 for a bar of nothing
 */
export function stackTotal(values: BarValues, stages: readonly ResolvedBarStage[]): number {
    let total = 0;
    for (const stage of stages) total += stageAmount(values, stage) ?? 0;
    return total;
}

/**
 * What a run of bars is drawn against, the whole height of one: what it declares, where that is above nothing; else the most
 * any of its bars comes to; else 1.
 *
 * @param declared - What the run is held to, if anything
 * @param bars - Each bar's amounts
 * @param stages - The stages to count
 * @returns The scale's ceiling
 */
export function stackCeiling(declared: number | undefined, bars: Iterable<BarValues>, stages: readonly ResolvedBarStage[]): number {
    if (declared !== undefined && Number.isFinite(declared) && declared > 0) return declared;
    let peak = 0;
    for (const values of bars) peak = Math.max(peak, stackTotal(values, stages));
    return peak > 0 ? peak : 1;
}

/**
 * The legend of every run of bars on a surface: each stage once, where it is first seen, under the first caption given.
 *
 * @param runs - Each run's caption, if it gives one, and its stages
 * @returns The legend; `undefined` with no stage to list
 */
export function legendOf(runs: Iterable<{ readonly title: string | undefined; readonly stages: readonly ResolvedBarStage[] }>): BarLegendData | undefined {
    const seen = new Set<string>(), stages: ResolvedBarStage[] = [];
    let title: string | undefined;
    for (const run of runs) {
        title ??= run.title;
        for (const stage of run.stages) {
            if (seen.has(stage.key)) continue;
            seen.add(stage.key);
            stages.push(stage);
        }
    }
    return stages.length > 0 ? { title, stages } : undefined;
}

/**
 * Which entry of a legend is held up, kept outside React's state so only what draws by it hears it: the one under the
 * pointer or the keyboard, else the one a click holds. A surface's stacked bars have one, and a builder's Colour by another
 * (`../color/`), so an entry of one never dims what the other draws.
 */
export interface BarStageStore {
    /** The entry held up: the pointed one, else the held one; `undefined` for none. */
    get(): string | undefined;
    /** The entry a click holds; `undefined` for none. */
    held(): string | undefined;
    /** Points at an entry; `undefined` as it is left. */
    set(stage: string | undefined): void;
    /** Holds an entry until it is let go; `undefined` lets go. */
    hold(stage: string | undefined): void;
    subscribe(listener: () => void): () => void;
}

/** Whether two entries are one, or both none. */
const sameStage = (a: string | undefined, b: string | undefined): boolean =>
    a === undefined || b === undefined ? a === undefined && b === undefined : stringEqual(a, b);

/** Create one highlight store, a surface's own. */
export function createBarStageStore(): BarStageStore {
    let pointed: string | undefined, held: string | undefined;
    const listeners = new Set<() => void>();
    const notify = () => { for (const listener of [...listeners]) listener(); };
    return {
        get: () => pointed ?? held,
        held: () => held,
        set(next) {
            if (sameStage(next, pointed)) return;
            pointed = next;
            notify();
        },
        hold(next) {
            if (sameStage(next, held)) return;
            held = next;
            notify();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

/** Context supplying a surface's highlight store (`null` outside one). */
export const BarStageContext = createContext<BarStageStore | null>(null);

const NO_SUBSCRIBE = () => () => undefined;
const NO_STAGE = () => undefined;

/** Subscribe to the currently highlighted legend stage key (`undefined` when none). */
export function useBarStage(): string | undefined {
    const store = useContext(BarStageContext);
    return useSyncExternalStore(store === null ? NO_SUBSCRIBE : store.subscribe, store === null ? NO_STAGE : store.get, NO_STAGE);
}
