/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The app's own items in a builder's toolbar, from its payload
 * (east-workspace#1844): every builder laid out in the shared frame carries
 * `toolbarItems`, and hands its own items and the payload's to
 * {@link useAppToolbar}, which draws each with the builders' own parts and
 * places it in the row.
 *
 * - A button is the outline button the builders' own are, 28px in the row,
 *   its icon the label's size and its off look theirs (the toolbar recipe's
 *   `action`); with an icon, a row short of room folds it to its icon, named
 *   by its label, which is then its tooltip.
 * - A segmented choice is the shared segment strip, and folds to its menu
 *   chip: the chosen option and a caret, named by what it chooses and the
 *   chosen option (`Shift: Late`).
 * - A component of the app's own is drawn as given, its forms widest first.
 *
 * Where the row still does not fit once every step has been taken, the
 * buttons and the choices gather in the shared More menu, and a phone's row
 * holds them there: east-ui-components' `toolbar/app-items.tsx` owns the
 * placing, the fold and the menu. An item's disabled state and its tooltip
 * are the same in every form and in More.
 *
 * A choice's pick shows at once and tells the page, whose state it is: the
 * pick stands until the page's own value moves.
 *
 * @packageDocumentation
 */

import { useMemo, useState } from "react";
import { chakra, Portal, Tooltip, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName, IconProp } from "@fortawesome/fontawesome-svg-core";
import { equalFor, type ValueTypeOf } from "@elaraai/east";
import { EastChakraComponent, getSomeorUndefined, useValueSync, type ToolbarItem } from "@elaraai/east-ui-components";
import { appToolbarItems, useSlotStyles, useToolbarWithApp, type AppToolbarItem } from "@elaraai/east-ui-components/internal";
import { ToolbarItemsType } from "@elaraai/e3-ui/internal";
import { Seg, SegMenu } from "./schedule/segments.js";

/** A builder's `toolbarItems`, as its payload carries them. */
export type AppToolbarValue = ValueTypeOf<typeof ToolbarItemsType>;

/** Whether two payloads' items hold the same data: a viewer's picks stand until it moves. */
const itemsEqual = equalFor(ToolbarItemsType);

/** No pick made since the page's own values last moved. */
const NO_PICKS: ReadonlyMap<string, string> = new Map();

/** What {@link AppButton} draws. */
interface AppButtonProps {
    /** The item's key: what a test finds the button by. */
    item: string;
    /** Its words, and its name where it is its icon alone. */
    label: string;
    /** Its icon; none, its words alone. */
    icon: IconProp | undefined;
    /** What its tooltip says; none, its label where it is its icon alone. */
    tooltip: string | undefined;
    /** Whether it is off. */
    disabled: boolean;
    /** Its words beside its icon; folded, its icon alone. */
    labelled: boolean;
    /** What a press does. */
    onPress: () => void;
}

/**
 * A button of the app's in the row: the outline button the builders' own are, or its icon alone.
 *
 * @param props - Its words, icon, tooltip and what a press does
 * @returns The button, under its tooltip where it has one
 */
function AppButton({ item, label, icon, tooltip, disabled, labelled, onPress }: AppButtonProps) {
    const button = useRecipe({ key: "button" });
    const iconButton = useRecipe({ key: "iconButton" });
    // The dress a builder's own acting buttons wear over the theme's (`toolbar-row.ts`): nothing marks this one as the app's.
    const action = useSlotStyles("toolbar").action;
    const tip = tooltip ?? (labelled ? undefined : label);
    const control = (
        <chakra.button type="button" css={[labelled ? button({ variant: "outline", size: "sm" }) : iconButton({ variant: "outline", size: "sm" }), action] as SystemStyleObject[]}
            aria-label={labelled ? undefined : label} disabled={disabled} data-app-button={item} onClick={onPress}>
            {icon !== undefined && <FontAwesomeIcon icon={icon} />}
            {labelled && label}
        </chakra.button>
    );
    if (tip === undefined) return control;
    return (
        <Tooltip.Root openDelay={250}>
            <Tooltip.Trigger asChild>
                {/* A span holds the hover: a disabled button takes no pointer events, and its tooltip still says what it is. */}
                <span>{control}</span>
            </Tooltip.Trigger>
            <Portal><Tooltip.Positioner><Tooltip.Content>{tip}</Tooltip.Content></Tooltip.Positioner></Portal>
        </Tooltip.Root>
    );
}

/**
 * A button of the app's in a phone's row: its icon, the 44px square the row's own controls are.
 *
 * @param props - Its name, icon, tooltip and what a press does
 * @returns The button
 */
function AppPhoneButton({ item, label, icon, tooltip, disabled, onPress }: Omit<AppButtonProps, "labelled">) {
    const phone = useSlotStyles("toolbarPhone");
    return (
        <chakra.button type="button" css={phone.search} aria-label={label} title={tooltip ?? label} disabled={disabled} data-app-button={item} onClick={onPress}>
            {icon !== undefined && <FontAwesomeIcon icon={icon} />}
        </chakra.button>
    );
}

/**
 * A builder's toolbar with the app's items in their places — see the module docs.
 *
 * @param own - The builder's own items, in the row's order
 * @param value - The payload's `toolbarItems`
 * @param storageKey - The builder's storage key: a component of the app's keeps its own state under it, by its item's key
 * @param title - The key of the builder's title item, where its row has one: the app's start items follow it
 * @returns The row's items; `own` itself while the app gives none
 */
export function useAppToolbar(
    own: ReadonlyArray<ToolbarItem | false | null | undefined>, value: AppToolbarValue, storageKey: string, title?: string,
): ReadonlyArray<ToolbarItem | false | null | undefined> {
    // A choice's pick, by its item's key, until the page's own values move.
    const [picked, setPicked] = useState(NO_PICKS);
    useValueSync(value, itemsEqual, () => setPicked(NO_PICKS));
    const app = useMemo(() => appToolbarItems(value.map((declared): AppToolbarItem => {
        if (declared.type === "button") {
            const item = declared.value;
            const name = getSomeorUndefined(item.icon);
            const icon: IconProp | undefined = name === undefined ? undefined : ["fas", name as IconName];
            const tooltip = getSomeorUndefined(item.tooltip);
            const rank = getSomeorUndefined(item.rank);
            const onPress = () => { queueMicrotask(() => item.onClick()); };
            const drawn = { item: item.key, label: item.label, icon, tooltip, disabled: item.disabled, onPress };
            return {
                key: item.key,
                side: item.side.type,
                forms: icon === undefined ? [<AppButton key="words" {...drawn} labelled />] : [<AppButton key="words" {...drawn} labelled />, <AppButton key="icon" {...drawn} labelled={false} />],
                rank: rank === undefined ? undefined : Number(rank),
                menu: { kind: "press", label: item.label, icon, tooltip, disabled: item.disabled, onPress },
                phone: item.phone && icon !== undefined ? <AppPhoneButton {...drawn} /> : undefined,
                version: `${item.label}\u0000${tooltip ?? ""}\u0000${item.disabled ? "off" : "on"}`,
            };
        }
        if (declared.type === "segment") {
            const item = declared.value;
            const active = picked.get(item.key) ?? item.value;
            const rank = getSomeorUndefined(item.rank);
            const options = item.options.map((option) => ({ key: option.value, label: option.label, disabled: item.disabled }));
            const chosen = item.options.find((option) => option.value === active)?.label;
            const onPick = (next: string) => {
                setPicked(new Map(picked).set(item.key, next));
                queueMicrotask(() => item.onChange(next));
            };
            return {
                key: item.key,
                side: item.side.type,
                forms: [
                    <Seg key="strip" label={item.label} name={item.key} scope="app" items={options} active={active} onPick={onPick} />,
                    <SegMenu key="chip" label={chosen === undefined ? item.label : `${item.label}: ${chosen}`} name={item.key} scope="app" items={options} active={active}
                        onPick={onPick} />,
                ],
                rank: rank === undefined ? undefined : Number(rank),
                menu: { kind: "choice", label: item.label, options: item.options, value: active, disabled: item.disabled, onPick },
                version: `${item.label}\u0000${active}\u0000${item.options.map((option) => option.label).join("\u0000")}`,
            };
        }
        const item = declared.value;
        const rank = getSomeorUndefined(item.rank);
        const phone = getSomeorUndefined(item.phone);
        return {
            key: item.key,
            side: item.side.type,
            forms: item.forms.map((form, i) => <EastChakraComponent key={i} value={form} storageKey={`${storageKey}.toolbar.${item.key}.${i}`} />),
            rank: rank === undefined ? undefined : Number(rank),
            phone: phone === undefined ? undefined : <EastChakraComponent value={phone} storageKey={`${storageKey}.toolbar.${item.key}.phone`} />,
            version: item,
        };
    })), [value, picked, storageKey]);
    return useToolbarWithApp(own, app, title);
}
