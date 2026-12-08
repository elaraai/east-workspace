/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The app's own items in a builder's toolbar (east-workspace#1844): what every
 * builder laid out in the shared frame takes beside its own items, and where
 * it places them. An app's item is the toolbar's own {@link ToolbarItem} —
 * its forms, widest first, and a rank in the row's ladder — so it folds with
 * the builder's items by being one of them, and nothing marks it as the
 * app's.
 *
 * **Where they stand.** A start item follows the builder's title and leads
 * the builder's own items; an end item follows the builder's own and stands
 * before the Elara eye and the history, which stays last. Among themselves
 * they keep the order given ({@link placeAppItems}).
 *
 * **More.** An item that says what it is in a menu (`menu`) leaves the row
 * with every other such item once the whole ladder has applied and the row
 * still does not fit, and one More menu — an ellipsis, before the eye and the
 * history, the toolbar's shared More (`more.tsx`) — takes them: the start
 * side's items, then the end side's, a choice
 * as its name over its options and a button as a line with its icon. Choosing
 * a line does what the control does. It is one bundle on the row's floor
 * ({@link APP_MORE_RANK}): each item's last step, to nothing, and More's one
 * step, from nothing, apply together and come back together, and More's open
 * menu holds them as any open menu holds its item. It stands after the rail's
 * and the eye's own rungs of the floor, so the builder gives way first. An
 * item with no `menu` — a component of the app's own — is no line of a menu,
 * and keeps its narrowest form in the row.
 *
 * **A phone's frame.** Each item's phone form is nothing and More stands in
 * the first row, 44px square, before the controls the builder places there —
 * the rail's Filters and what follows it — its menu a view over the frame.
 * The app's only item, where it gives a phone form of its own, stands there
 * in More's place.
 *
 * @packageDocumentation
 */

import { useMemo, type ReactNode } from "react";
import type { IconProp } from "@fortawesome/fontawesome-svg-core";
import { DEFAULT_RANK, FLOOR_RANK, type ToolbarItem } from "./index.js";
import { ToolbarMore, type ToolbarMoreLine } from "./more.js";

/**
 * The rank of the floor's rung that takes the app's items into More: after the rail's own rung ({@link FLOOR_RANK}) and
 * the Elara eye's step into its builder's View, so the builder gives way first.
 */
export const APP_MORE_RANK = FLOOR_RANK + 2;

/** The bundle the app's items' last steps and More's one step make. */
const MORE_BUNDLE = "app.more";

/** More's key in the row. */
const MORE_KEY = "app.more";

/**
 * Where More stands in a phone's row: after the items that keep their places — the title, the count — and before every
 * control the builder places there, the rail's Filters (1) the first of them.
 */
const MORE_PHONE_ORDER = 0.5;

/** The keys of the items the app's end items stand before: the Elara eye's and the history's. */
const LAST_KEYS: ReadonlySet<string> = new Set(["optimise", "history"]);

/** A button of the app's, as More lists it: one line, its icon in the line's mark. */
export interface AppItemPress {
    readonly kind: "press";
    /** The line's words. */
    readonly label: string;
    /** Its icon; none leaves the mark empty. */
    readonly icon?: IconProp | undefined;
    /** What the line's tooltip says. */
    readonly tooltip?: string | undefined;
    /** Whether it is off. */
    readonly disabled: boolean;
    /** What choosing it does: what the button's press does. */
    readonly onPress: () => void;
}

/** A choice of the app's, as More lists it: its name over its options, the chosen one marked. */
export interface AppItemChoice {
    readonly kind: "choice";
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

/** What an app's item is in More. */
export type AppItemMenu = AppItemPress | AppItemChoice;

/** One item of the app's in a builder's toolbar. */
export interface AppToolbarItem {
    /** Its key, its own among the app's items. */
    readonly key: string;
    /** The end of the row it stands at. */
    readonly side: "start" | "end";
    /** Its forms, widest first: each fits the row's 28px controls. */
    readonly forms: ReadonlyArray<ReactNode>;
    /** The rank of its fold steps; left out, {@link DEFAULT_RANK} — after every step of the builder's own. */
    readonly rank?: number | undefined;
    /** What it is in More; left out, it is no line of a menu and keeps its narrowest form in the row. */
    readonly menu?: AppItemMenu | undefined;
    /** Its own form in a phone's row, 44px square: drawn in More's place while it is the app's only item. */
    readonly phone?: ReactNode;
    /** Changes when its content does, as {@link ToolbarItem.version} does. */
    readonly version?: unknown;
}

/** The app's items as a builder's toolbar takes them: those of each end of the row, More the last of the end's. */
export interface AppToolbarItems {
    readonly start: ReadonlyArray<ToolbarItem>;
    readonly end: ReadonlyArray<ToolbarItem>;
}

/** No item of the app's: what a builder given none places. */
const NONE: AppToolbarItems = { start: [], end: [] };

/** An app's item as a line of More: a button's press, or a choice; none for an item that says nothing of itself in a menu. */
function moreLineOf(it: AppToolbarItem): ToolbarMoreLine | undefined {
    const line = it.menu;
    if (line === undefined) return undefined;
    if (line.kind === "choice") {
        return { kind: "choice", key: it.key, label: line.label, options: line.options, value: line.value, disabled: line.disabled, onPick: line.onPick };
    }
    const press = line.onPress;
    return { kind: "press", key: it.key, label: line.label, icon: line.icon, tooltip: line.tooltip, disabled: line.disabled, onPress: () => press() };
}

/**
 * More: the one menu the app's items gather in — see the module docs — the toolbar's shared More ({@link ToolbarMore}):
 * the start side's items, then the end side's.
 *
 * @param props - The items it lists, and whether it stands in a phone's row
 * @returns The button, and its menu while open
 */
function AppMore({ items, phone = false }: { items: ReadonlyArray<AppToolbarItem>; phone?: boolean }) {
    const linesOf = (side: "start" | "end") => items.filter((it) => it.side === side).flatMap((it) => {
        const line = moreLineOf(it);
        return line === undefined ? [] : [line];
    });
    return <ToolbarMore groups={[linesOf("start"), linesOf("end")]} phone={phone} data-toolbar-more="" />;
}

/**
 * The app's items as a builder's toolbar takes them: each the toolbar's own item, and More after the end's where any
 * says what it is in a menu.
 *
 * @param items - The app's items, in the order given
 * @returns Those of each end of the row, in that order, More the last of the end's
 */
export function appToolbarItems(items: ReadonlyArray<AppToolbarItem>): AppToolbarItems {
    if (items.length === 0) return NONE;
    const listed = items.filter((it) => it.menu !== undefined);
    // The app's only item, giving a phone form of its own, stands in a phone's row in More's place.
    const alone = items.length === 1 && items[0]!.phone !== undefined && items[0]!.phone !== null ? items[0] : undefined;
    const itemOf = (it: AppToolbarItem): ToolbarItem => {
        const steps = Math.max(0, it.forms.length - 1);
        const rank = it.rank ?? DEFAULT_RANK;
        const phone = it === alone ? { form: it.phone, order: MORE_PHONE_ORDER } : { form: null };
        if (it.menu === undefined) return { key: `app.item.${it.key}`, side: it.side, forms: it.forms, rank, version: it.version, phone };
        return {
            key: `app.item.${it.key}`,
            side: it.side,
            // Its last step, to nothing, is More's: every such item's and More's own apply together.
            forms: [...it.forms, null],
            rank: [...Array.from({ length: steps }, () => rank), APP_MORE_RANK],
            bundle: [...Array.from({ length: steps }, () => undefined), MORE_BUNDLE],
            version: it.version,
            phone,
        };
    };
    const more: ToolbarItem | undefined = listed.length === 0 ? undefined : {
        key: MORE_KEY,
        side: "end",
        forms: [null, <AppMore key="row" items={listed} />],
        rank: APP_MORE_RANK,
        bundle: MORE_BUNDLE,
        phone: { form: alone !== undefined ? null : <AppMore key="phone" items={listed} phone />, order: MORE_PHONE_ORDER },
    };
    return {
        start: items.filter((it) => it.side === "start").map(itemOf),
        end: [...items.filter((it) => it.side === "end").map(itemOf), ...(more === undefined ? [] : [more])],
    };
}

/**
 * A builder's toolbar with the app's items in their places: the start's after the builder's title — or leading the row,
 * for a builder whose row has none — and the end's before the Elara eye and the history, or ending the row where the
 * builder lists neither.
 *
 * @param own - The builder's own items, in the row's order
 * @param app - The app's items
 * @param title - The key of the builder's title item, where its row has one
 * @returns The row's items; `own` itself while the app gives none
 */
export function placeAppItems(
    own: ReadonlyArray<ToolbarItem | false | null | undefined>, app: AppToolbarItems, title?: string,
): ReadonlyArray<ToolbarItem | false | null | undefined> {
    if (app.start.length === 0 && app.end.length === 0) return own;
    const row = [...own];
    const keyOf = (it: ToolbarItem | false | null | undefined) => (typeof it === "object" && it !== null ? it.key : undefined);
    const last = row.findIndex((it) => { const key = keyOf(it); return key !== undefined && LAST_KEYS.has(key); });
    row.splice(last < 0 ? row.length : last, 0, ...app.end);
    const lead = title === undefined ? -1 : row.findIndex((it) => keyOf(it) === title);
    row.splice(lead + 1, 0, ...app.start);
    return row;
}

/**
 * A builder's toolbar with the app's items in their places ({@link placeAppItems}), the same array while neither the
 * builder's items nor the app's move — so the toolbar draws again only as its items do.
 *
 * @param own - The builder's own items, in the row's order
 * @param app - The app's items
 * @param title - The key of the builder's title item, where its row has one
 * @returns The row's items
 */
export function useToolbarWithApp(
    own: ReadonlyArray<ToolbarItem | false | null | undefined>, app: AppToolbarItems, title?: string,
): ReadonlyArray<ToolbarItem | false | null | undefined> {
    return useMemo(() => placeAppItems(own, app, title), [own, app, title]);
}
