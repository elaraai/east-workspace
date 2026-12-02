/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Accessible segment controls shared by Plan and Calendar toolbars. */
import { useMemo, type KeyboardEvent } from "react";
import { Box, chakra, Menu as ChakraMenu, useRecipe, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { coarseHitArea, FrameMenuLayer, radioGroupKey } from "@elaraai/east-ui-components/internal";
type Styles = Record<string, Record<string, unknown>>;

/** A segment strip's props — shared by the strip and its one-chip menu. */
interface SegProps<K extends string> {
    /** What the strip picks — its radio group's (the menu's) accessible name. */
    label: string;
    /** Which strip it is, as `data-plan-seg` (`data-plan-segmenu`) says. */
    name: string;
    /** Host name for DOM measurements. */
    scope?: string;
    /**
     * The segments, in order. A segment may carry a `count` after its label (east-workspace#1891) — Edit's unsaved
     * changes — which a strip showing icons alone leaves out; `name` is then its accessible name, saying what the count
     * is of (`Edit, 3 unsaved changes`).
     */
    items: ReadonlyArray<{
        key: K; label: string; disabled?: boolean | undefined; hint?: string | undefined; icon?: IconDefinition | undefined;
        count?: string | undefined; name?: string | undefined;
    }>;
    /** The checked segment's key — any other string checks none. */
    active: string;
    /** Fills the available strip width with equal segments; folded menus keep their intrinsic size. */
    fullWidth?: boolean;
    /** Each segment that has an icon shows its icon alone, named by its label: a row short of room's narrower strip. */
    iconsOnly?: boolean;
    /** Picks a segment. */
    onPick: (key: K) => void;
}

/**
 * The compact chrome segment strip (`seg` recipe) — a radio group (#632).
 * It is ONE tab stop, on the checked segment (the first while none is);
 * ← / → and Home / End move between the segments and pick the one they land
 * on, as the WAI-ARIA radio group pattern has it, and a click, Enter or Space
 * picks the one it is on.
 */
export function Seg<K extends string>({ label, name, scope = "plan", items, active, fullWidth = false, iconsOnly = false, onPick }: SegProps<K>) {
    const seg = useSlotRecipe({ key: "seg" });
    const ss = useMemo(() => seg({ fullWidth }) as unknown as Styles, [seg, fullWidth]);
    const stop = items.some((it) => it.key === active && !it.disabled) ? active : items.find(it => !it.disabled)?.key;
    // The radio group's keys (shared with the Sheet's context switch): handled, so the canvas's own keys skip them.
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        radioGroupKey(e, (j) => {
            const it = items[j];
            if (it !== undefined && !it.disabled && it.key !== active) onPick(it.key);
        });
    };
    return (
        <Box css={ss.root} data-slot="seg" {...{ [`data-${scope}-seg`]: name }} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
            {items.map((it) => {
                // Its icon alone, named by its label, on a strip short of room.
                const bare = iconsOnly && it.icon !== undefined;
                return (
                    <chakra.button key={it.key} type="button" css={ss.item} role="radio"
                        disabled={it.disabled} title={bare ? (it.hint ?? it.label) : it.hint} aria-checked={it.key === active} tabIndex={it.key === stop ? 0 : -1}
                        data-state={it.key === active ? "on" : undefined}
                        {...(it.name !== undefined ? { "aria-label": it.name } : bare ? { "aria-label": it.label } : {})}
                        onClick={() => onPick(it.key)}>
                        {it.icon !== undefined && <FontAwesomeIcon icon={it.icon} aria-hidden="true" {...(bare ? {} : { "data-seg-icon": "" })} />}
                        {!bare && it.label}
                        {!bare && it.count !== undefined && <span data-seg-count="">{it.count}</span>}
                    </chakra.button>
                );
            })}
        </Box>
    );
}

/**
 * A segment strip folded into one chip (#952) — the checked segment and a
 * caret, Font Awesome's (#1263), opening a menu of every segment; picking one
 * does what the strip's press does. The toolbar's segments take this form
 * once the row is short of room.
 */
export function SegMenu<K extends string>({ label, name, scope = "plan", items, active, onPick }: SegProps<K>) {
    const chip = useRecipe({ key: "chip" });
    const current = items.find((it) => it.key === active);
    return (
        <ChakraMenu.Root onSelect={(d) => {
            const it = items.find((x) => x.key === d.value);
            if (it !== undefined && !it.disabled) onPick(it.key);
        }}>
            <ChakraMenu.Trigger asChild>
                {/* A 44px touch target on a coarse pointer, by its halo: the row keeps its height (#346, #1221). */}
                <chakra.button type="button" css={[chip({ tone: "neutral" }), coarseHitArea({ position: true })]} data-slot="segMenu"
                    {...{ [`data-${scope}-segmenu`]: name }} aria-label={label}>
                    {current?.label ?? active}
                    <FontAwesomeIcon icon={faCaretDown} data-chip-caret="" />
                </chakra.button>
            </ChakraMenu.Trigger>
            <FrameMenuLayer label={label}>
                        {items.map((it) => (
                            <ChakraMenu.Item key={it.key} value={it.key} disabled={it.disabled} title={it.hint}>{it.label}</ChakraMenu.Item>
                        ))}
                    </FrameMenuLayer>
        </ChakraMenu.Root>
    );
}
