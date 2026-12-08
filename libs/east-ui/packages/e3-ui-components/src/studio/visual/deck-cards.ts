/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Studio deck (#1879): its answer read into the cards east-ui's Deck draws
 * — one a group of its item, in its order, its first N where its item keeps
 * N: the item's name its title; its caption under it (the caption field's
 * value in the item's first row); its values in short, each with its unit, as
 * its metrics; its status, as its program read it — its latest row's, or the
 * first of the deck's statuses its rows hold, in their order, else the first
 * value they hold — and its fill, against the fill value's goal, or the
 * largest card's. Its cards grouped by its group field's value in its first
 * row, the groups in that value's order; each status the deck colours drawn
 * in its theme colour, and any other a neutral tag of its own words.
 *
 * It imports neither React nor the renderers.
 *
 * @packageDocumentation
 */

import { SortedMap, StringType, compareFor, equalFor, isValueOf, none, printFor, some, variant, type EastType, type option } from "@elaraai/east";
import type { DeckItemValue, DeckStatusesValue } from "@elaraai/east-ui-components/internal";
import type { QueryWords } from "../../query/model/words.js";
import { valueText } from "../../query/results-table.js";
import { optionPayload } from "../../query/steps/shape.js";
import type { VisualAnswer } from "../../query/visual/ask.js";
import type { ClickedGroup } from "../../query/visual/clicks.js";
import { topOf, visualValues, type VisualAsk } from "../../query/visual/print.js";
import { partsAt, readGroups, type ReadGroup } from "../../query/visual/read.js";
import type { StudioMessages } from "../messages.js";
import { groupLabel, shortValue, unitLabel, valueName, visualWords, type VisualShown, type VisualSource, type VisualView } from "./values.js";

/** A deck's view: its item, caption, metrics, status and its colours, fill, group and layout. */
export type DeckView = Extract<VisualView, { type: "deck" }>["value"];

/** A status the deck colours: one value of its status field, its theme colour and whether it pulses. */
type DeckStatus = DeckView["statuses"][number];

const stringEqual = equalFor(StringType);
const compareString = compareFor(StringType);

/** Whether a value is a String — `isValueOf`, which TypeScript then reads it as. */
function isText(value: unknown): value is string {
    return isValueOf(value, StringType);
}

/**
 * One card of a deck: the Deck's item it draws, and the group it stands for.
 *
 * @property item - The card as east-ui's Deck draws it: its key, title, caption, status, metrics and fill
 * @property clicked - The group it stands for: what a click on it is made on
 */
export interface DeckCardModel {
    /** The card as east-ui's Deck draws it. */
    readonly item: DeckItemValue;
    /** The group it stands for: what a click on it is made on. */
    readonly clicked: readonly ClickedGroup[];
}

/**
 * One group of a deck's cards.
 *
 * @property key - What its fold is kept by: its value as East prints it; `""` for a deck not grouped, whose cards stand under no head
 * @property label - What its head says: its value in words
 * @property status - Its value as a status the registry holds, where the deck groups by its status field; `undefined` otherwise
 * @property cards - Its cards, in the deck's order
 */
export interface DeckGroupModel {
    /** What its fold is kept by; `""` for a deck not grouped. */
    readonly key: string;
    /** What its head says. */
    readonly label: string;
    /** Its value as a status, where the deck groups by its status field. */
    readonly status: string | undefined;
    /** Its cards, in the deck's order. */
    readonly cards: readonly DeckCardModel[];
}

/**
 * A deck, read from its answer.
 *
 * @property groups - Its groups, in order — one, of key `""`, for a deck not grouped
 * @property statuses - The status registry its cards' tags are drawn from: each status the deck colours, and each other value a card shows, neutral
 * @property layout - A wrapping grid of cards, or full-width rows
 * @property shown - What its first N, or its cut, holds of how many items; `undefined` when it holds them all
 */
export interface DeckModel {
    /** Its groups, in order. */
    readonly groups: readonly DeckGroupModel[];
    /** The status registry its cards' tags are drawn from. */
    readonly statuses: DeckStatusesValue;
    /** A wrapping grid of cards, or full-width rows. */
    readonly layout: "grid" | "list";
    /** What it holds of how many items, when it holds fewer than there are. */
    readonly shown: VisualShown | undefined;
}

/**
 * The text values of a status as a program answered it, by its East type: a
 * value, or every value an item's rows hold — an option's present ones, and
 * none empty: an empty text is no status.
 *
 * @param type - The answer's type of it; `undefined` for a deck with no status
 * @param value - Its value
 * @returns Its values, in order
 */
export function statusTexts(type: EastType | undefined, value: unknown): string[] {
    if (type === undefined) return [];
    if (type.type === "Array") return (value as readonly unknown[]).flatMap((held) => statusTexts(type.value as EastType, held));
    const payload = optionPayload(type);
    if (payload !== undefined) {
        const held = value as option<unknown>;
        return held.type === "some" ? statusTexts(payload, held.value) : [];
    }
    return isText(value) && !stringEqual(value, "") ? [value] : [];
}

/**
 * An item's status, of the values its program read (§2 of #1879): the first
 * of the deck's statuses among them, in the deck's order — its rank — else the
 * first of them. One value read — its latest row's — is that value.
 *
 * @param values - The values read of the item's rows
 * @param statuses - The statuses the deck colours, in rank order
 * @returns The status; `undefined` for none
 */
export function itemStatus(values: readonly string[], statuses: readonly DeckStatus[]): string | undefined {
    const ranked = statuses.find((status) => values.some((value) => stringEqual(value, status.value)));
    return ranked?.value ?? values[0];
}

/**
 * The status registry a deck's cards are drawn from: each status the deck
 * colours, in its theme colour, still or pulsing, its tag its value; and each
 * other value a card shows, a neutral tag of its own words (§8 of #1879).
 *
 * @param statuses - The statuses the deck colours
 * @param shown - The statuses its cards show
 * @returns The registry
 */
export function deckStatuses(statuses: readonly DeckStatus[], shown: readonly string[]): DeckStatusesValue {
    const registry: DeckStatusesValue = new SortedMap([], compareString);
    for (const status of statuses) {
        if (!registry.has(status.value)) registry.set(status.value, { label: status.value, color: variant("token", status.color), pulse: status.pulse, hint: none });
    }
    for (const value of shown) {
        if (!registry.has(value)) registry.set(value, { label: value, color: variant("token", variant("neutral", null)), pulse: false, hint: none });
    }
    return registry;
}

/**
 * A deck's model, from its answer (#1879).
 *
 * @param deck - The deck
 * @param asks - Its asks, as the printer gave them
 * @param answers - Their answers
 * @param source - Its source
 * @param words - The words and formatters
 * @param m - The Studio's words
 * @returns The model; `undefined` when its program did not answer
 *
 * @remarks
 * - **The cards** are its program's groups, in its item's order — by key, or
 *   by its first value high or low — of its first N where its item keeps N.
 * - **A metric** is its value in short with its unit after it — `612k AUD` —
 *   or `no data`, named by its label, else its measure.
 * - **The fill** is the fill value over its goal, or, with none, over the
 *   largest fill among the cards; a card with none draws its bar empty and
 *   says `no data`.
 * - **The groups** are its group field's values, each card in the group of
 *   its item's first row's, in their value's order; grouped by its status
 *   field, a group's head is drawn as its status.
 */
export function deckModel(deck: DeckView, asks: readonly VisualAsk[], answers: readonly VisualAnswer[], source: VisualSource, words: QueryWords, m: StudioMessages): DeckModel | undefined {
    const values = visualValues(variant("deck", deck));
    const read = readGroups(asks, answers, values, "groups");
    const keyType = read?.keyTypes[0];
    if (read === undefined || keyType === undefined) return undefined;
    const said = visualWords(words, m);
    const f = said.formatters;
    const top = topOf(deck.item);
    const compareKey = compareFor(keyType);
    const orderedGroups = deck.item.sort.type === "natural"
        ? [...read.groups].sort((a, b) => compareKey(a.keys[0], b.keys[0]))
        : deck.item.sort.type === "label"
            ? (() => {
                const labels = new SortedMap<unknown, string>(
                    read.groups.map((group): [unknown, string] => [group.keys[0], groupLabel(group.keys[0], keyType, deck.item, said, m)]),
                    compareKey,
                );
                return [...read.groups].sort((a, b) => {
                    const byLabel = compareString(labels.get(a.keys[0]) ?? "", labels.get(b.keys[0]) ?? "");
                    return byLabel !== 0 ? byLabel : compareKey(a.keys[0], b.keys[0]);
                });
            })()
            : read.groups;
    const kept = top === undefined ? orderedGroups : orderedGroups.slice(0, top);
    const metrics = deck.values.slice(0, 4);
    const fill = deck.fill.type === "some" ? deck.fill.value : undefined;
    const fillAt = metrics.length;
    const units = metrics.map((value) => unitLabel(value, source, m));
    // The largest fill among the cards, where its value has no goal to be drawn against.
    const fills = kept.flatMap((group) => {
        const at = partsAt(group.parts, fillAt);
        return at === undefined || !Number.isFinite(at) ? [] : [at];
    });
    const fullAt = fill === undefined ? 0 : fill.goal.type === "some" && Number.isFinite(fill.goal.value) ? fill.goal.value : Math.max(0, ...fills);
    const statusType = read.extraTypes.get("t");
    const captionType = read.extraTypes.get("c");
    const groupType = read.extraTypes.get("p");
    const printKey = printFor(keyType);
    const card = (group: ReadGroup): DeckCardModel => {
        const status = itemStatus(statusTexts(statusType, group.extras.get("t")), deck.statuses);
        const caption = captionType === undefined || deck.caption.type === "none" ? undefined : valueText(captionType, group.extras.get("c"), said, deck.caption.value);
        const rawFill = fill === undefined ? undefined : partsAt(group.parts, fillAt);
        const at = rawFill !== undefined && Number.isFinite(rawFill) ? rawFill : undefined;
        const item: DeckItemValue = {
            key: printKey(group.keys[0]),
            title: groupLabel(group.keys[0], keyType, deck.item, said, m),
            sublabel: caption === undefined ? none : some(caption),
            icon: none,
            status: status === undefined ? none : some(status),
            metrics: metrics.map((value, v) => {
                const held = partsAt(group.parts, v);
                const unit = units[v];
                const text = held === undefined ? m.noValue() : unit === undefined ? shortValue(held, value, source, f) : m.valueWithUnit({ value: shortValue(held, value, source, f), unit });
                return { label: valueName(value, source, m), value: held === undefined ? none : some(held), format: none, text: some(text), warn: false };
            }),
            fill: fill === undefined ? none : some({
                value: at ?? 0, max: fullAt, format: none, text: some(at === undefined ? m.noValue() : shortValue(at, fill, source, f)),
            }),
            facts: [],
            filtered: false,
            groups: new SortedMap([], compareString),
            face: none,
            detail: none,
            hover: none,
        };
        return { item, clicked: [{ group: deck.item, key: group.keys[0], type: keyType }] };
    };
    const cards = kept.map(card);
    const statuses = deckStatuses(deck.statuses, cards.flatMap((one) => (one.item.status.type === "some" ? [one.item.status.value] : [])));
    const shown: VisualShown | undefined = kept.length < read.of ? { shown: kept.length, of: read.of } : undefined;
    const layout = deck.layout.type;
    if (deck.group.type === "none" || groupType === undefined) return { groups: [{ key: "", label: "", status: undefined, cards }], statuses, layout, shown };
    // Grouped by its status field: each card under the status it shows, the statuses in their rank, then the rest in their
    // own order, then the cards that show none.
    if (deck.status.type === "some" && stringEqual(deck.status.value, deck.group.value)) {
        return { groups: statusGroups(cards, deck.statuses, m), statuses, layout, shown };
    }
    // Grouped by another field: each card in its item's first row's group, the groups in their value's order, each its
    // cards in the deck's.
    const printGroup = printFor(groupType);
    const groups = new SortedMap<unknown, { readonly value: unknown; readonly cards: DeckCardModel[] }>([], compareFor(groupType));
    kept.forEach((group, i) => {
        const value = group.extras.get("p");
        const held = groups.get(value);
        if (held === undefined) groups.set(value, { value, cards: [cards[i]!] });
        else held.cards.push(cards[i]!);
    });
    return {
        groups: [...groups.values()].map(({ value, cards: held }): DeckGroupModel => ({
            key: printGroup(value), label: valueText(groupType, value, said, deck.group.type === "some" ? deck.group.value : undefined), status: undefined, cards: held,
        })),
        statuses, layout, shown,
    };
}

/**
 * The fold key of the cards that show no status: a status is a field's text,
 * never empty ({@link statusTexts}), so the empty text names no status, and a
 * NUL alone — no status's either — keeps its group's fold.
 */
const NO_STATUS = "";
const NO_STATUS_KEY = "\u0000";

/**
 * A deck's cards grouped by the status each shows: a group a status, headed
 * as its status — the deck's statuses in their rank, then the others in their
 * own order — and last the cards that show none, under `no data`.
 *
 * @param cards - The cards, in the deck's order
 * @param ranked - The statuses the deck colours, in rank order
 * @param m - The Studio's words
 * @returns The groups, in order
 */
function statusGroups(cards: readonly DeckCardModel[], ranked: readonly DeckStatus[], m: StudioMessages): DeckGroupModel[] {
    const byStatus = new SortedMap<string, DeckCardModel[]>([], compareString);
    for (const one of cards) {
        const status = one.item.status.type === "some" ? one.item.status.value : NO_STATUS;
        const held = byStatus.get(status);
        if (held === undefined) byStatus.set(status, [one]);
        else held.push(one);
    }
    const groups: DeckGroupModel[] = [];
    const take = (status: string) => {
        const held = byStatus.get(status);
        if (held === undefined) return;
        byStatus.delete(status);
        groups.push(stringEqual(status, NO_STATUS)
            ? { key: NO_STATUS_KEY, label: m.noValue(), status: undefined, cards: held }
            : { key: status, label: status, status, cards: held });
    };
    for (const status of ranked) take(status.value);
    for (const status of [...byStatus.keys()]) {
        if (!stringEqual(status, NO_STATUS)) take(status);
    }
    take(NO_STATUS);
    return groups;
}
