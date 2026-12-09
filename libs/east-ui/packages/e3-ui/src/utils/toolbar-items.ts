/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a builder's toolbar (east-workspace#1844): one
 * option, `toolbarItems`, the same on every builder laid out in the shared
 * frame — the Plan, the Sheet, the Record, the Calendar, the Roster, the
 * Allocation, the Schematic and the Flowchart. An item is a button, a
 * segmented choice or any small component of the app's, placed at the row's
 * start or its end, and it folds with the builder's own items: a button to
 * its icon, a segmented choice to a menu chip, and — where the row still does
 * not fit once every step has been taken — into one More menu before the
 * history.
 *
 * A builder's payload carries the items as one type, {@link ToolbarItemsType},
 * and its renderer draws them with the builder's own parts.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BooleanType, East, FunctionType, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
    none, some, variant, type ExprType, type SubtypeExprOrValue,
} from "@elaraai/east";
import { UIComponentType, type UIElement } from "@elaraai/east-ui";

/** The end of the row an item stands at. */
export const ToolbarSideType = VariantType({ start: NullType, end: NullType });

/** One choice of a segmented item: what `onChange` is handed, and what the viewer reads. */
export const ToolbarOptionType = StructType({ value: StringType, label: StringType });

/** The choices of a segmented item, in order. */
export const ToolbarOptionsType = ArrayType(ToolbarOptionType);

/**
 * A button of the app's in a builder's toolbar.
 *
 * @property key - The item's key, its own among the builder's items
 * @property side - The end of the row it stands at
 * @property label - Its words, and its name where it is its icon alone
 * @property icon - A Font Awesome solid icon's name; with one, a row short of room folds the button to it
 * @property onClick - What a press does
 * @property disabled - Whether it is off, in every form and in More
 * @property tooltip - What its tooltip says; none, its label where it is its icon alone
 * @property rank - The rank of its fold step in the toolbar's ladder; none, after every step of the builder's own
 * @property phone - Whether its icon stands in a phone's row in More's place while it is the app's only item
 */
export const ToolbarButtonType = StructType({
    key: StringType, side: ToolbarSideType, label: StringType, icon: OptionType(StringType),
    onClick: FunctionType([], NullType), disabled: BooleanType, tooltip: OptionType(StringType),
    rank: OptionType(IntegerType), phone: BooleanType,
});

/**
 * A segmented choice of the app's in a builder's toolbar.
 *
 * @property key - The item's key, its own among the builder's items
 * @property side - The end of the row it stands at
 * @property label - What the choice is of: its accessible name, and its group's heading in More
 * @property options - The choices, in order
 * @property value - The chosen one's `value`
 * @property onChange - Told the `value` a viewer picks
 * @property disabled - Whether it is off, in every form and in More
 * @property rank - The rank of its fold step in the toolbar's ladder; none, after every step of the builder's own
 */
export const ToolbarSegmentType = StructType({
    key: StringType, side: ToolbarSideType, label: StringType, options: ToolbarOptionsType, value: StringType,
    onChange: FunctionType([StringType], NullType), disabled: BooleanType, rank: OptionType(IntegerType),
});

/**
 * A component of the app's own in a builder's toolbar, drawn as given.
 *
 * @property key - The item's key, its own among the builder's items
 * @property side - The end of the row it stands at
 * @property forms - What it draws, widest first: a row short of room takes the next
 * @property rank - The rank of its fold steps in the toolbar's ladder; none, after every step of the builder's own
 * @property phone - What it draws in a phone's row while it is the app's only item; none, nothing
 */
export const ToolbarComponentType = StructType({
    key: StringType, side: ToolbarSideType, forms: ArrayType(UIComponentType), rank: OptionType(IntegerType),
    phone: OptionType(UIComponentType),
});

/** One item of the app's in a builder's toolbar. */
export const ToolbarItemType = VariantType({ button: ToolbarButtonType, segment: ToolbarSegmentType, component: ToolbarComponentType });

/** The app's items in a builder's toolbar, in the order given: what every builder's payload carries of them. */
export const ToolbarItemsType = ArrayType(ToolbarItemType);

/** Where an item stands and when it folds: what every kind of item takes. */
export interface ToolbarItemPlace {
    /** The item's key: its own among the builder's `toolbarItems`, and never empty. */
    key: string;
    /**
     * The end of the row it stands at. `"start"` (the default): after the builder's title and before the builder's own
     * items. `"end"`: after the builder's own items and before the Elara eye and the history, which stays last. Items
     * at one end keep the order they are given in.
     */
    side?: "start" | "end";
    /**
     * The rank of the item's fold steps in the toolbar's ladder: a lower rank folds sooner. Left out, 100 — after every
     * step of the builder's own items, so the builder gives way first.
     */
    rank?: bigint;
}

/** What `Toolbar.button` takes. */
export interface ToolbarButtonOptions extends ToolbarItemPlace {
    /** The button's words, and its name where it is its icon alone. */
    label: SubtypeExprOrValue<StringType>;
    /** A Font Awesome solid icon's name (`"paper-plane"`). With one, a row short of room folds the button to its icon. */
    icon?: string;
    /** What a press does: called as the viewer presses, never as the page is built. */
    onClick: SubtypeExprOrValue<FunctionType<[], NullType>>;
    /** Whether it is off: the same in every form and in More. A literal, or an expression data drives. */
    disabled?: SubtypeExprOrValue<BooleanType>;
    /** What its tooltip says, in every form. Left out, its label is its tooltip where it is its icon alone. */
    tooltip?: SubtypeExprOrValue<StringType>;
    /**
     * Whether its icon stands in a phone's row, in More's place, while it is the builder's only item of the app's: a
     * phone's row otherwise holds every item in More. It takes an `icon`.
     */
    phone?: boolean;
}

/** What `Toolbar.segment` takes. */
export interface ToolbarSegmentOptions extends ToolbarItemPlace {
    /** What the choice is of (`"Shift"`): its accessible name, and its group's heading in More. */
    label: SubtypeExprOrValue<StringType>;
    /** The choices, in order: each the `value` `onChange` is handed and the `label` the viewer reads. */
    options: SubtypeExprOrValue<typeof ToolbarOptionsType>;
    /** The chosen one's `value`: the page's own state, read here. */
    value: SubtypeExprOrValue<StringType>;
    /** Told the `value` a viewer picks: called as they pick, never as the page is built. */
    onChange: SubtypeExprOrValue<FunctionType<[StringType], NullType>>;
    /** Whether it is off: the same in every form and in More. A literal, or an expression data drives. */
    disabled?: SubtypeExprOrValue<BooleanType>;
}

/** What `Toolbar.component` takes. */
export interface ToolbarComponentOptions extends ToolbarItemPlace {
    /**
     * What it draws, widest first: a row short of room takes the next. Each fits the row's 28px controls. The
     * component is the app's own, so it is no line of More: a row short of every other step keeps its narrowest form.
     */
    forms: readonly UIElement[];
    /** What it draws in a phone's row, 44px square, while it is the builder's only item of the app's; left out, nothing. */
    phone?: UIElement;
}

/** One declared item: what `Toolbar.button`, `Toolbar.segment` and `Toolbar.component` return, and `toolbarItems` lists. */
export interface ToolbarItemDeclaration {
    /** The item's key. */
    readonly key: string;
    /** The item, as a builder's payload carries it. */
    readonly item: ExprType<typeof ToolbarItemType>;
}

/**
 * An item's side and rank, as the payload carries them.
 *
 * @param place - The item's place
 * @returns Its side and its rank
 */
function placed(place: ToolbarItemPlace) {
    return { key: place.key, side: variant(place.side ?? "start", null), rank: place.rank === undefined ? none : some(place.rank) };
}

/**
 * Declares a button of the app's for a builder's toolbar: drawn as the builder's own buttons are, folding to its icon.
 *
 * @param options - Its key, words, icon and what a press does
 * @returns The declared item
 * @throws {Error} When `phone` is set and no `icon` is given
 *
 * @example
 * ```ts
 * Toolbar.button({ key: "publish", side: "end", label: "Publish plan", icon: "paper-plane", onClick: publish })
 * ```
 */
function toolbarButton(options: ToolbarButtonOptions): ToolbarItemDeclaration {
    if (options.phone === true && options.icon === undefined) {
        throw new Error(`Toolbar.button: \`${options.key}\` sets \`phone\` and gives no \`icon\` — a phone's row draws the button as its icon`);
    }
    const item = East.value(variant("button", {
        ...placed(options), label: options.label, icon: options.icon === undefined ? none : some(options.icon),
        onClick: options.onClick, disabled: options.disabled ?? false,
        tooltip: options.tooltip === undefined ? none : some(options.tooltip), phone: options.phone ?? false,
    }), ToolbarItemType);
    return { key: options.key, item };
}

/**
 * Declares a segmented choice of the app's for a builder's toolbar: drawn as the builder's own segmented controls are,
 * folding to a menu chip that names the chosen one.
 *
 * @param options - Its key, what it chooses, the choices, the chosen one and what a pick does
 * @returns The declared item
 *
 * @example
 * ```ts
 * Toolbar.segment({
 *     key: "shift", label: "Shift", value: shift,
 *     options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }, { value: "night", label: "Night" }],
 *     onChange: setShift,
 * })
 * ```
 */
function toolbarSegment(options: ToolbarSegmentOptions): ToolbarItemDeclaration {
    const item = East.value(variant("segment", {
        ...placed(options), label: options.label, options: options.options, value: options.value,
        onChange: options.onChange, disabled: options.disabled ?? false,
    }), ToolbarItemType);
    return { key: options.key, item };
}

/**
 * Declares a component of the app's own for a builder's toolbar, drawn as given: its forms widest first.
 *
 * @param options - Its key and its forms
 * @returns The declared item
 * @throws {Error} When it gives no form
 *
 * @example
 * ```tsx
 * Toolbar.component({ key: "site", forms: [<Badge>Northern works</Badge>, <Badge>NW</Badge>] })
 * ```
 */
function toolbarComponent(options: ToolbarComponentOptions): ToolbarItemDeclaration {
    if (options.forms.length === 0) throw new Error(`Toolbar.component: \`${options.key}\` gives no form — list what it draws, widest first`);
    const item = East.value(variant("component", {
        ...placed(options), forms: [...options.forms], phone: options.phone === undefined ? none : some(options.phone),
    }), ToolbarItemType);
    return { key: options.key, item };
}

/**
 * A builder's `toolbarItems`, as its payload carries them: none where the option is left out.
 *
 * @param builder - The builder's name, for a refusal's words
 * @param given - The option, as the builder's props hold it
 * @returns The items, in the order given
 * @throws {Error} Naming the builder, when the option is no list of declared items, an item's key is empty or two items share one
 * @internal
 */
export function toolbarItemsOf(builder: string, given: unknown): ExprType<typeof ToolbarItemsType> {
    const declared = (item: unknown): item is ToolbarItemDeclaration =>
        typeof item === "object" && item !== null && typeof (item as { key?: unknown }).key === "string" && "item" in item;
    if (given !== undefined && !(Array.isArray(given) && given.every(declared))) {
        throw new Error(`${builder}: \`toolbarItems\` is a list of items, each declared with \`Toolbar.button\`, \`Toolbar.segment\` or \`Toolbar.component\` — a literal list, never an expression`);
    }
    const items: readonly ToolbarItemDeclaration[] = given ?? [];
    const seen = new Set<string>();
    for (const { key } of items) {
        if (key.trim() === "") throw new Error(`${builder}: a \`toolbarItems\` item has an empty \`key\` — give each item a key of its own`);
        if (seen.has(key)) throw new Error(`${builder}: two \`toolbarItems\` items share the key \`${key}\` — give each item a key of its own`);
        seen.add(key);
    }
    return East.value(items.map((item) => item.item), ToolbarItemsType);
}

/**
 * Items of the app's own for a builder's toolbar (east-workspace#1844): what every builder's `toolbarItems` lists.
 *
 * @remarks `Toolbar.button`, `Toolbar.segment` and `Toolbar.component` each declare one item; `Toolbar.Types` holds the
 * types a payload carries them as.
 *
 * @example
 * ```tsx
 * // .tsx file with the `@jsxImportSource @elaraai/e3-ui` pragma
 * <Record
 *     record={crew}
 *     columns={{ name: Record.column.title(Crew, { header: "Name" }) }}
 *     toolbarItems={[
 *         Toolbar.segment({
 *             key: "shift", label: "Shift", value: shift.read(),
 *             options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }],
 *             onChange: ($, next) => { $(shift.write(next)); },
 *         }),
 *         Toolbar.button({ key: "publish", side: "end", label: "Publish plan", icon: "paper-plane", onClick: ($) => { $(published.write(true)); } }),
 *     ]}
 * />
 * ```
 */
export const Toolbar = {
    button: toolbarButton,
    segment: toolbarSegment,
    component: toolbarComponent,
    Types: { Item: ToolbarItemType, Items: ToolbarItemsType, Side: ToolbarSideType, Option: ToolbarOptionType },
} as const;
