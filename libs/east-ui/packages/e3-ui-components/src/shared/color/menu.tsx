/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by's menu: what the shared popover holds, and a phone's view.
 *
 * - **The list**: None, then the app's colourings in order, each with its key;
 *   one is on, and a pick applies at once.
 * - **The one that is on**: each of a category's values beside its swatch,
 *   which opens the six colours and Others under it; or a range's steps and
 *   its two ends. A change shows at once. Where the colours are the app's
 *   alone (`readOnly`) there is nothing under the list, and no foot.
 *
 * A phone's is the same list in rows 44px tall, the one that is on ticked, and
 * under it what the legend's strip would say there (`said.ts`), as no strip
 * stands beside it: each value, or each step's words, with its swatch, then
 * Others and Unset; or that the read failed, with Retry, that there are no
 * values, or to zoom in. Where the colours are the app's alone it says the
 * same, and no row of it opens.
 *
 * @packageDocumentation
 */

import { useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Box, chakra, useChakraContext } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faChevronDown, faChevronUp } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { useFormatters } from "@elaraai/east-ui-components";
import { radioGroupKey, resolveColor, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { parseQuantity } from "../../sheet/parse/quantity.js";
import type { CategoryValue } from "./category.js";
import { ITEM_COLOR_CHOICES, choiceToken, paintCss, type ItemColorChoice } from "./colors.js";
import type { JoinedColoring } from "./join.js";
import { ColorKey } from "./key.js";
import { colorWords } from "./messages.js";
import { besideMiddle, takesEnds, type ChosenEnds, type Ends } from "./range.js";
import { useLegendSaid, type ZoomTold } from "./said.js";
import { ENTRY, type ColorScale, type RangeScale } from "./scale.js";
import { SwatchStrip, type SwatchChoice } from "./swatches.js";

const sameText = equalFor(StringType);

/** What the menu shows, and what a choice in it does. */
export interface ColorMenuProps {
    /** The app's colourings, in order. */
    readonly colorings: readonly JoinedColoring[];
    /** The one that is on; `undefined` for None. */
    readonly on: JoinedColoring | undefined;
    /** What it is drawn by; `undefined` until it is known, and where no row holds a number. */
    readonly scale: ColorScale;
    /** Whether the colours are the app's alone: nothing under the list opens. */
    readonly readOnly: boolean;
    /** Turns a colouring on; `undefined` for None. */
    readonly onChoose: (coloring: JoinedColoring | undefined) => void;
    /** Gives a value of the one that is on a colour. */
    readonly onColor: (value: string, color: ItemColorChoice) => void;
    /** Changes one end of the one that is on. */
    readonly onEnd: (end: keyof ChosenEnds, value: number) => void;
    /** The list of choices, for its host to move the focus to. */
    readonly choicesRef: Ref<HTMLDivElement>;
}

/** What a phone's menu shows beside that: what the strip is told, which it stands for there. */
export interface ColorPhoneMenuProps extends ColorMenuProps {
    /** Whether what is on has been answered. */
    readonly known: boolean;
    /** Whether its read failed. */
    readonly failed: boolean;
    readonly onRetry: () => void;
    /** Whether the builder's items are drawn one by one. */
    readonly zoom: ZoomTold;
}

/** What a page finds a colouring's row by: its name, and nothing for None. */
const choiceMark = (coloring: JoinedColoring | undefined) => ({ "data-color-choice": coloring?.key ?? "" });

/** The colours a value may take, the one it has on. */
function ValuePicks({ value, onPick }: { readonly value: CategoryValue; readonly onPick: (color: ItemColorChoice) => void }) {
    const choices = ITEM_COLOR_CHOICES.map((choice): SwatchChoice => ({
        key: choice, token: choiceToken(choice), label: colorWords.choice(choice), on: value.choice !== undefined && sameText(value.choice, choice),
    }));
    return <SwatchStrip label={colorWords.colorOf(value.words)} shape="square" choices={choices} data-color-picks=""
        onPick={(key) => { const picked = ITEM_COLOR_CHOICES.find((choice) => sameText(choice, key)); if (picked !== undefined) onPick(picked); }} />;
}

/** Why a typed end is not taken beside the other; `undefined` for one that is. */
function refusalOf(end: keyof ChosenEnds, next: number | null | undefined, ends: Ends, middle: number | undefined, print: (n: number) => string): string | undefined {
    if (next === null || next === undefined) return colorWords.notNumber;
    if (!takesEnds(end === "from" ? { ...ends, min: next } : { ...ends, max: next })) return colorWords.fromUnderTo;
    return middle === undefined || besideMiddle(end, next, middle) ? undefined : colorWords.aroundMiddle(print(middle));
}

/**
 * One end of a range, typed in place: Enter or leaving it takes the number.
 * One that is none, past the other end, or past the middle from its own side, is
 * said under it on Enter, and goes back to what it was as it is left. Esc puts
 * it back, and is then the menu's.
 */
function EndField({ end, ends, middle, onEnd, describedBy, onRefuse }: {
    readonly end: keyof ChosenEnds; readonly ends: Ends; readonly middle: number | undefined; readonly onEnd: (value: number) => void;
    readonly describedBy: string | undefined; readonly onRefuse: (why: string | undefined) => void;
}) {
    const styles = useSlotStyles("colorBy");
    const { bare, separators } = useFormatters();
    const held = end === "from" ? ends.min : ends.max;
    // What is typed, until it is taken or put back.
    const [typed, setTyped] = useState<string | undefined>(undefined);
    const put = () => { setTyped(undefined); onRefuse(undefined); };
    const take = (refuse: boolean) => {
        if (typed === undefined) return;
        const next = parseQuantity(typed, separators);
        const why = refusalOf(end, next, ends, middle, bare);
        if (why === undefined) { put(); if (next !== held) onEnd(next!); }
        else if (refuse) onRefuse(why);
        else put();
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") { e.preventDefault(); take(true); }
        else if (e.key === "Escape" && typed !== undefined) { e.preventDefault(); e.stopPropagation(); put(); }
    };
    return (
        <chakra.label css={styles.end}>
            {end === "from" ? colorWords.from : colorWords.to}
            <chakra.input css={styles.endInput} type="text" inputMode="decimal" autoComplete="off" value={typed ?? bare(held)} data-color-end={end}
                data-escape-layer={typed === undefined ? undefined : ""} aria-invalid={describedBy === undefined ? undefined : true} aria-describedby={describedBy}
                onChange={(e) => { setTyped(e.currentTarget.value); onRefuse(undefined); }} onBlur={() => take(false)} onKeyDown={onKeyDown} />
        </chakra.label>
    );
}

/** A range's two ends, and why one typed is not taken. */
function RangeEnds({ range, middle, onEnd }: { readonly range: RangeScale; readonly middle: number | undefined; readonly onEnd: ColorMenuProps["onEnd"] }) {
    const styles = useSlotStyles("colorBy");
    const id = useId();
    const [refused, setRefused] = useState<{ readonly end: keyof ChosenEnds; readonly why: string } | undefined>(undefined);
    return (
        <>
            <Box css={styles.ends}>
                {(["from", "to"] as const).map((end) => (
                    <EndField key={end} end={end} ends={range.ends} middle={middle} onEnd={(value) => onEnd(end, value)} describedBy={refused?.end === end ? id : undefined}
                        onRefuse={(why) => setRefused((was) => (why !== undefined ? { end, why } : was?.end === end ? undefined : was))} />
                ))}
            </Box>
            {refused !== undefined && <Box id={id} css={styles.refusal} role="alert" data-color-refusal="">{refused.why}</Box>}
        </>
    );
}

/**
 * Brings a choice into the popover's own body, where its list scrolls there, and moves nothing outside the popover: a
 * choice has the focus before the popover is placed, and a browser's own `scrollIntoView` then took the page to its top.
 */
function bringIntoMenu(choice: HTMLElement): void {
    const menu = choice.closest('[role="dialog"]');
    for (let box = choice.parentElement; box !== null && menu?.contains(box) === true; box = box.parentElement) {
        if (box.scrollHeight <= box.clientHeight) continue;
        const at = choice.getBoundingClientRect(), view = box.getBoundingClientRect();
        if (at.top < view.top) box.scrollTop -= view.top - at.top;
        else if (at.bottom > view.bottom) box.scrollTop += at.bottom - view.bottom;
    }
}

/** What is under the list: the one that is on and what it is drawn by, once it has something to show. */
function sectionOf(on: JoinedColoring | undefined, scale: ColorScale) {
    if (on === undefined || scale === undefined || (scale.type === "category" && scale.values.length === 0)) return undefined;
    return { label: on.label, unit: scale.type === "range" ? scale.words.unit : undefined, scale, middle: on.by.type === "range" ? on.by.middle : undefined };
}

/**
 * The list's choices, and the value whose colours are open: closed as another
 * colouring is chosen, or a colour picked, which gives the focus back to the
 * button that opened them.
 */
function useMenuChoices({ colorings, on, onChoose, onColor }: ColorMenuProps) {
    const [open, setOpen] = useState<string | undefined>(undefined);
    const opener = useRef<HTMLButtonElement | null>(null);
    const choices: readonly (JoinedColoring | undefined)[] = [undefined, ...colorings];
    const choose = (coloring: JoinedColoring | undefined) => { setOpen(undefined); if (!Object.is(coloring, on)) onChoose(coloring); };
    return {
        choices, choose,
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => { radioGroupKey(e, (i) => choose(choices[i])); },
        isOpen: (value: CategoryValue) => open !== undefined && sameText(open, value.value),
        toggle: (value: CategoryValue, button: HTMLButtonElement) => { opener.current = button; setOpen((was) => (was !== undefined && sameText(was, value.value) ? undefined : value.value)); },
        pick: (value: CategoryValue, color: ItemColorChoice) => { opener.current?.focus(); setOpen(undefined); onColor(value.value, color); },
    };
}

/** The menu in the popover (see the module docs). */
export function ColorMenu(props: ColorMenuProps) {
    const { on, scale, readOnly, onEnd } = props;
    const styles = useSlotStyles("colorBy"), swatches = useSlotStyles("colorSwatches", { shape: "square" });
    const system = useChakraContext();
    const resolve = (token: string) => resolveColor(system, token);
    const { choices, choose, onKeyDown, isOpen, toggle, pick } = useMenuChoices(props);
    const section = readOnly ? undefined : sectionOf(on, scale);
    return (
        <>
            {/* The popover gives a choice the focus as it opens with nothing scrolled: one past the end of a list that scrolls is brought into it, and
                again on the next frame, by when the popover is as short as its window leaves it. */}
            <Box ref={props.choicesRef} css={styles.choices} role="radiogroup" aria-label={colorWords.colorBy} onKeyDown={onKeyDown}
                onFocus={({ target }) => { bringIntoMenu(target); requestAnimationFrame(() => bringIntoMenu(target)); }}>
                {choices.map((coloring) => {
                    const checked = Object.is(coloring, on);
                    return (
                        <chakra.button key={coloring?.key ?? ""} type="button" role="radio" css={styles.choice} aria-checked={checked} tabIndex={checked ? 0 : -1}
                            {...choiceMark(coloring)} onClick={() => choose(coloring)}>
                            <Box as="span" css={styles.choiceLabel}>{coloring?.label ?? colorWords.none}</Box>
                            {coloring !== undefined && <ColorKey coloring={coloring} scale={checked ? scale : undefined} />}
                        </chakra.button>
                    );
                })}
            </Box>
            {section !== undefined && (
                <Box css={styles.section} data-color-section="">
                    <Box css={styles.caption}><span>{section.label}</span>{section.unit !== undefined && <Box as="span" css={styles.unit}>{section.unit}</Box>}</Box>
                    {section.scale.type === "category" ? (
                        <Box css={styles.values}>
                            {section.scale.values.map((value) => (
                                <Box key={value.value} data-color-value={value.value}>
                                    <Box css={styles.value}>
                                        <chakra.button type="button" css={swatches.swatch} data-state={isOpen(value) ? "on" : "off"} aria-expanded={isOpen(value)}
                                            aria-label={colorWords.colorOf(value.words)} onClick={(e) => toggle(value, e.currentTarget)}>
                                            <Box as="span" css={swatches.color} style={{ "--swatch-color": resolve(value.token) } as CSSProperties} aria-hidden="true" />
                                        </chakra.button>
                                        <Box as="span" css={styles.valueLabel} title={value.words}>{value.words}</Box>
                                    </Box>
                                    {isOpen(value) && <Box css={styles.picks}><ValuePicks value={value} onPick={(color) => pick(value, color)} /></Box>}
                                </Box>
                            ))}
                        </Box>
                    ) : (
                        <>
                            <Box css={styles.steps} aria-hidden="true">
                                {section.scale.paints.map((paint, i) => <span key={i} style={{ "--key-color": paintCss(paint, resolve) } as CSSProperties} />)}
                            </Box>
                            <RangeEnds range={section.scale} middle={section.middle} onEnd={onEnd} />
                        </>
                    )}
                </Box>
            )}
        </>
    );
}

/** The menu in a phone's view (see the module docs). */
export function ColorPhoneMenu(props: ColorPhoneMenuProps) {
    const { on, scale } = props;
    const styles = useSlotStyles("colorBy"), view = useSlotStyles("sliceFiltersView");
    const menu = useMenuChoices(props), { choices, choose, onKeyDown } = menu;
    const row = [view.row, styles.row], label = [view.rowLabel, styles.rowLabel];
    return (
        <Box css={styles.list}>
            <Box ref={props.choicesRef} role="radiogroup" aria-label={colorWords.colorBy} onKeyDown={onKeyDown}>
                {choices.map((coloring) => {
                    const checked = Object.is(coloring, on);
                    return (
                        <chakra.button key={coloring?.key ?? ""} type="button" role="radio" css={row} aria-checked={checked} tabIndex={checked ? 0 : -1}
                            {...choiceMark(coloring)} onClick={() => choose(coloring)}>
                            <Box as="span" css={label}>{coloring?.label ?? colorWords.none}</Box>
                            {coloring !== undefined && <ColorKey coloring={coloring} scale={checked ? scale : undefined} />}
                            <Box as="span" css={[view.chevron, styles.rowTick]} aria-hidden="true">{checked && <FontAwesomeIcon icon={faCheck} />}</Box>
                        </chakra.button>
                    );
                })}
            </Box>
            {on !== undefined && <PhoneSection {...props} on={on} menu={menu} />}
        </Box>
    );
}

/** What is on, in a phone's view: its caption, what the strip would say of it, and what a person may change. */
function PhoneSection({ on, scale, readOnly, known, failed: unread, onRetry, zoom, onEnd, menu }: ColorPhoneMenuProps & { readonly on: JoinedColoring; readonly menu: ReturnType<typeof useMenuChoices> }) {
    const styles = useSlotStyles("colorBy"), view = useSlotStyles("sliceFiltersView");
    const system = useChakraContext();
    const resolve = (token: string) => resolveColor(system, token);
    const at = useRef<HTMLDivElement>(null);
    const zoomIn = useSyncExternalStore(zoom.subscribe, zoom.get, zoom.get);
    const { entries = [], words, instead, failed } = useLegendSaid(at, { coloring: on, scale, known, failed: unread, zoomIn });
    const { isOpen, toggle, pick } = menu;
    const row = [view.row, styles.row], label = [view.rowLabel, styles.rowLabel];
    const swatch = (css: string | undefined, step: boolean) => (
        <Box as="span" css={styles.rowColor} data-steps={step ? "" : undefined} data-hollow={css === undefined ? "" : undefined} style={{ "--key-color": css } as CSSProperties} aria-hidden="true" />
    );
    /** A row that says what a colour is, and changes nothing. */
    const said = (mark: Readonly<Record<`data-${string}`, string | number>>, color: ReactNode, text: string) => (
        <Box key={Object.values(mark)[0]} role="listitem" css={row} {...mark}>{color}<Box as="span" css={label}>{text}</Box></Box>
    );
    const range = scale?.type === "range" ? scale : undefined, values = scale?.type === "category" ? scale.values : [];
    const steps = range?.words.entries ?? [];
    // The entries that are no value's and no step's own, which the strip ends with.
    const last = entries.filter(({ key }) => sameText(key, ENTRY.others.key) || sameText(key, ENTRY.unset.key));
    return (
        <Box ref={at} data-color-section="">
            <Box css={view.group}>
                <Box as="span" css={view.groupLabel}>{on.label}</Box>
                {range?.words.unit !== undefined && <Box as="span" css={view.groupCount}>{range.words.unit}</Box>}
            </Box>
            {failed && (
                <Box css={styles.rowSaid}>
                    <Box as="span" css={styles.rowWords} role="alert" data-failed="" data-color-said="">{colorWords.failed}</Box>
                    <chakra.button type="button" css={[view.action, styles.rowRetry]} onClick={onRetry}>{colorWords.retry}</chakra.button>
                </Box>
            )}
            {(words ?? instead?.title) !== undefined && <Box css={styles.rowSaid}><Box as="span" css={styles.rowWords} role="status" data-color-said="">{words ?? instead?.title}</Box></Box>}
            {instead !== undefined && (
                <Box role="list" aria-label={instead.title}>
                    {instead.entries.map(({ key, words: text, token }) => said({ "data-color-entry": key }, swatch(resolve(token), true), text))}
                </Box>
            )}
            {values.length + steps.length + last.length > 0 && (
                <Box role="list" aria-label={colorWords.legend(on.label)}>
                    {values.map((value) => readOnly ? said({ "data-color-value": value.value }, swatch(resolve(value.token), false), value.words) : (
                        <Box key={value.value} role="listitem" data-color-value={value.value}>
                            <chakra.button type="button" css={row} aria-expanded={isOpen(value)} onClick={(e) => toggle(value, e.currentTarget)}>
                                {swatch(resolve(value.token), false)}
                                <Box as="span" css={label}>{value.words}</Box>
                                <Box as="span" css={view.chevron} aria-hidden="true"><FontAwesomeIcon icon={isOpen(value) ? faChevronUp : faChevronDown} /></Box>
                            </chakra.button>
                            {isOpen(value) && <Box css={styles.rowPicks}><ValuePicks value={value} onPick={(color) => pick(value, color)} /></Box>}
                        </Box>
                    ))}
                    {steps.map(({ step, words: text }) => said({ "data-color-step": step }, swatch(paintCss(range!.paints[step]!, resolve), true), text))}
                    {last.map(({ key, words: text, swatch: token }) => said({ "data-color-entry": key }, swatch(typeof token === "string" ? resolve(token) : undefined, false), text))}
                </Box>
            )}
            {range !== undefined && !readOnly && <Box css={styles.rowEnds}><RangeEnds range={range} middle={on.by.type === "range" ? on.by.middle : undefined} onEnd={onEnd} /></Box>}
        </Box>
    );
}
