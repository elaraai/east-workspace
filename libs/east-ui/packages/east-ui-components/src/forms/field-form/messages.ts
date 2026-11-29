/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The field form's own words (#1147) — what it adds around the shared inputs:
 * an Option's Set and Clear, a reference's Unassigned and why a choice of it
 * changed nothing, a number's help line and why its box emptied changed
 * nothing, a checklist's count. A builder's
 * message table carries them (as the Sheet's carries the editing session's),
 * so a host translates the form where it translates the builder, and hands
 * the form its words.
 *
 * @packageDocumentation
 */

import type { Formatters } from "../../format/index.js";

/**
 * The field form's message table.
 *
 * @remarks
 * `label` is a field's label, the author's; `choice` a reference's choice's
 * words, the host's; `min`, `max`, `step`, `done` and `total` are numbers
 * already formatted for the locale.
 */
export interface FieldFormMessages {
    /** A reference's choice for no key, first in its select. */
    unassigned: () => string;
    /**
     * Why a reference's choice changed nothing, under the field: its key reads as none of the values the field holds —
     * `Can't choose Back bench — Bench holds whole numbers`.
     */
    unheld: (p: { choice: string; label: string; holds: "integer" | "float" | "datetime" | "boolean" | "other" }) => string;
    /** An Option's choice for none, first in its select; what an empty Option shows. */
    notSet: () => string;
    /** The button that gives an empty Option a value. */
    set: () => string;
    /** The button that empties an Option — `Clear Crew`. */
    clear: (p: { label: string }) => string;
    /** An empty Option, printed. */
    noValue: () => string;
    /** A Boolean, printed. */
    yesNo: (p: { value: boolean }) => string;
    /** A number's help line — `1–20 people · step 1`, `at least 1 pallet`. */
    numberHelp: (p: {
        min: string | undefined;
        max: string | undefined;
        unit: string | undefined;
        step: string | undefined;
        minValue?: number | undefined;
        maxValue?: number | undefined;
    }) => string;
    /** Why a number's box, emptied, shows what its field holds again, under the field: the field takes no emptying — `Crew can't be left empty`. */
    noEmpty: (p: { label: string }) => string;
    /** What the tags' box shows while empty. */
    tagPlaceholder: () => string;
    /** A checklist's items done of all — `2 / 5 done`. */
    checklistCount: (p: { done: string; total: string }) => string;
    /** The box an item is added in. */
    addItem: () => string;
    /** An item's remove control — `Remove Torque check`. */
    removeItem: (p: { text: string }) => string;
}

/** Irregular plural units whose singular does not drop a trailing `s`. */
const IRREGULAR_SINGULAR_UNITS: Readonly<Record<string, string>> = {
    people: "person",
    children: "child",
};

/**
 * Singular form of an English unit word for a bound of 1 (`pallets` → `pallet`, `people` → `person`, `deliveries` →
 * `delivery`, `boxes` → `box`). Short symbols (`m`, `s`, `%`, `kg`), compound rates (`m/s`), and words ending in
 * `ss`/`us`/`is` stay unchanged.
 */
function singularUnit(unit: string): string {
    const irregular = IRREGULAR_SINGULAR_UNITS[unit.toLowerCase()];
    if (irregular !== undefined) {
        return unit[0] === unit[0]!.toUpperCase() ? irregular[0]!.toUpperCase() + irregular.slice(1) : irregular;
    }
    if (unit.length <= 2 || unit.includes("/") || /(ss|us|is)$/i.test(unit)) return unit;
    if (/[bcdfghjklmnpqrstvwxz]ies$/i.test(unit)) return `${unit.slice(0, -3)}y`;
    if (/(ss|sh|ch|x|z)es$/i.test(unit)) return unit.slice(0, -2);
    if (/s$/i.test(unit)) return unit.slice(0, -1);
    return unit;
}

/** The English table — the default. */
export const fieldFormMessages: FieldFormMessages = {
    unassigned: () => "Unassigned",
    unheld: ({ choice, label, holds }) => `Can't choose ${choice} — ${label} holds ${holds === "integer" ? "whole numbers" : holds === "float" ? "numbers"
        : holds === "datetime" ? "dates and times" : holds === "boolean" ? "yes or no" : "keys of another kind"}`,
    notSet: () => "Not set",
    set: () => "Set",
    clear: ({ label }) => `Clear ${label}`,
    noValue: () => "—",
    yesNo: ({ value }) => (value ? "Yes" : "No"),
    numberHelp: ({ min, max, minValue, maxValue, unit, step }) => {
        const range = min !== undefined && max !== undefined ? `${min}–${max}`
            : min !== undefined ? `at least ${min}`
                : max !== undefined ? `at most ${max}` : undefined;
        const singular = unit !== undefined && (
            (min !== undefined && max === undefined && (minValue !== undefined ? minValue === 1 : min === "1"))
            || (max !== undefined && min === undefined && (maxValue !== undefined ? maxValue === 1 : max === "1"))
        );
        const namedUnit = unit === undefined ? undefined : singular ? singularUnit(unit) : unit;
        const counted = range === undefined ? (namedUnit === undefined ? undefined : `in ${namedUnit}`) : namedUnit === undefined ? range : `${range} ${namedUnit}`;
        return [counted, step === undefined ? undefined : `step ${step}`].filter((part) => part !== undefined).join(" · ");
    },
    noEmpty: ({ label }) => `${label} can't be left empty`,
    tagPlaceholder: () => "Add a tag",
    checklistCount: ({ done, total }) => `${done} / ${total} done`,
    addItem: () => "Add item ⏎",
    removeItem: ({ text }) => `Remove ${text}`,
};

/** The words a field form speaks: its message table, and its locale's formatters. */
export interface FieldFormWords extends Formatters {
    /** The message table in effect. */
    m: FieldFormMessages;
}
