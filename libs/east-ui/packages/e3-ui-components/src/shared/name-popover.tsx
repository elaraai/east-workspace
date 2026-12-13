/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The popover a screen names something new in — a page in Studio's page
 * library and a template in its builder (#997), a query in the query builder
 * (#936). It asks for a name its host does not hold, takes any further fields
 * its host puts under it, and hands the name to its host's write: it closes
 * once the write is made, and says what refused it otherwise, so a name
 * another write took first is never lost silently.
 *
 * It is the design system's edit popover (`SliceEditPopover`), in the grammar
 * of its Save as cohort: the name field with its hint — help while the name
 * is missing, the field's error while its host holds it — and Cancel and
 * the named commit in the foot, both Default, the commit disabled while a
 * hint shows and loading while the write runs. ⏎ in the name commits, as a
 * field its host adds does: by submitting the form (`requestSubmit`), through
 * its commit — said by the field, so it holds however many fields its host
 * puts under the name. A key that is an input method's — pressed while it
 * composes, or ending its composition — is the composition's, and ⌘ or Ctrl ⏎
 * its host's, left as it came: a query builder runs its query on it. Esc, ×, a
 * click outside and Cancel close it. It is never a modal: the design system's
 * one modal is a confirmation step, not a form.
 *
 * It says no words of its own: its host passes each one, from its own message
 * table. Its layout is the `sliceEdit` recipe's `form` and `field` slots, and
 * its field the `input` recipe's.
 *
 * It hangs from its trigger — the one button that opens it — or, opened from
 * a toolbar chip's menu (#1229), from that chip, as its anchor.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Box, Button as ChakraButton, chakra, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { SliceEditPopover, composingKey, type SliceEditPopoverAnchor } from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";

/** Props of {@link NamePopover}: the button it hangs from (`trigger`) or its `anchor`, and the rest. */
export type NamePopoverProps = SliceEditPopoverAnchor & {
    /** Whether it is open. */
    open: boolean;
    /** Opens or closes it — its trigger, ×, Esc, a click outside, Cancel, or a write that was made. */
    onOpenChange: (open: boolean) => void;
    /** Its head — what it makes, and where. */
    label: ReactNode;
    /** The name field's placeholder, and its accessible name. */
    placeholder: string;
    /** The name it offers when it opens. */
    initial: string;
    /** The names its host holds — the new one must be none of them. */
    taken: ReadonlySet<string>;
    /** The hint while the name is empty. */
    missing: string;
    /** The field's error while its host holds the name — given the name, as typed and trimmed. */
    nameTaken: (name: string) => string;
    /** Its commit verb — the commit button's words. */
    confirm: string;
    /** The cancel button's words. */
    cancel: string;
    /** Further fields, under the name. */
    children?: ReactNode;
    /** The name field's label, above it: a phone's view. */
    nameLabel?: string | undefined;
    /** The name field's help under it, while no hint shows. */
    nameHelp?: string | undefined;
    /** The commit as the Primary: a phone's view. */
    primary?: boolean | undefined;
    /** Makes the thing under the name — resolves to what refused it, or `undefined` once it is made. */
    onConfirm: (name: string) => Promise<string | undefined>;
};

/**
 * Renders the popover — see the module docs.
 *
 * @param props - What it names, in its host's words, and what it does with the name
 * @returns The trigger or the anchor, and the popover while open
 */
export function NamePopover(props: NamePopoverProps) {
    const { open, onOpenChange, label, placeholder, initial, taken, missing, nameTaken, confirm, cancel, children, onConfirm, nameLabel, nameHelp, primary = false } = props;
    const hangs: SliceEditPopoverAnchor = props.trigger !== undefined ? { trigger: props.trigger } : { anchor: props.anchor };
    const edit = useSlotStyles("sliceEdit");
    const input = useRecipe({ key: "input" })({}) as SystemStyleObject;
    const id = useId();
    const [name, setName] = useState(initial);
    const [touched, setTouched] = useState(false);
    const [refused, setRefused] = useState<string | undefined>(undefined);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const genRef = useRef(0);
    const suppressSubmitRef = useRef(false);
    const explicitSubmitRef = useRef(false);
    const clearSuppress = useCallback(() => { suppressSubmitRef.current = false; }, []);
    const markExplicit = useCallback(() => {
        suppressSubmitRef.current = false;
        explicitSubmitRef.current = true;
    }, []);
    const clearExplicit = useCallback(() => { explicitSubmitRef.current = false; }, []);
    // Each time it opens, it starts from the name it offers.
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setName(initial);
            setTouched(false);
            setRefused(undefined);
            setBusy(false);
        }
    }
    useEffect(() => {
        genRef.current += 1;
        busyRef.current = false;
        return () => {
            genRef.current += 1;
            busyRef.current = false;
        };
    }, [open]);

    const trimmed = name.trim();
    const isTaken = trimmed !== "" && taken.has(trimmed);
    // ⏎ in the name submits the form, whose commit checks the name. An input method's key is its own, and ⌘ or Ctrl ⏎
    // its host's.
    const onNameKey = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== "Enter" || e.metaKey || e.ctrlKey || composingKey(e)) return;
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
    };
    const submit = async () => {
        if (trimmed === "") { setTouched(true); return; }
        if (isTaken || busyRef.current) return;
        busyRef.current = true;
        const gen = genRef.current;
        setBusy(true);
        setRefused(undefined);
        try {
            const why = await onConfirm(trimmed);
            if (genRef.current !== gen) return;
            if (why === undefined) onOpenChange(false);
            else setRefused(why);
        } catch (err) {
            if (genRef.current !== gen) return;
            setRefused(err instanceof Error ? err.message : String(err));
        } finally {
            if (genRef.current === gen) {
                busyRef.current = false;
                setBusy(false);
            }
        }
    };

    return (
        <SliceEditPopover
            {...hangs}
            open={open}
            // While the write runs it stays: nothing closes it under its own commit.
            onOpenChange={(next) => { if (next || (!busy && !busyRef.current)) onOpenChange(next); }}
            label={label}
            footActions={
                <>
                    <ChakraButton type="button" variant="outline" size="xs" disabled={busy} onClick={() => onOpenChange(false)}>
                        {cancel}
                    </ChakraButton>
                    <ChakraButton type="submit" form={`${id}-form`} variant={primary ? "solid" : "outline"} size="xs" loading={busy}
                        disabled={trimmed === "" || isTaken}
                        onPointerDown={markExplicit}
                        onPointerCancel={clearExplicit}
                        onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                            if (e.key === "Enter" || e.key === " ") markExplicit();
                        }}>
                        {confirm}
                    </ChakraButton>
                </>
            }
        >
            <chakra.form id={`${id}-form`} css={edit.form} noValidate
                onKeyDownCapture={(e: KeyboardEvent<HTMLFormElement>) => {
                    // TagsInput uses Enter to commit tags; suppress any implicit form submit triggered by that Enter (#1963).
                    if (e.key === "Enter" && e.target instanceof Element && e.target.closest("[data-scope=tags-input]") !== null) {
                        explicitSubmitRef.current = false;
                        suppressSubmitRef.current = true;
                        setTimeout(clearSuppress, 0);
                    }
                }}
                onKeyDown={(e: KeyboardEvent<HTMLFormElement>) => {
                    if (e.key === "Enter" && e.target instanceof Element && e.target.closest("[data-scope=tags-input]") !== null) {
                        e.preventDefault();
                    }
                }}
                onSubmit={(e: React.FormEvent) => {
                    e.preventDefault();
                    if (suppressSubmitRef.current) {
                        suppressSubmitRef.current = false;
                        return;
                    }
                    const active = document.activeElement;
                    if (active instanceof Element && active.closest("[data-scope=tags-input]") !== null && !explicitSubmitRef.current) {
                        return;
                    }
                    explicitSubmitRef.current = false;
                    void submit();
                }}>
                <Box css={edit.field}>
                    {nameLabel !== undefined && <chakra.label htmlFor={`${id}-name`} css={edit.viewFieldLabel}>{nameLabel}</chakra.label>}
                    <chakra.input id={`${id}-name`} css={input} value={name} placeholder={placeholder} aria-label={placeholder}
                        autoComplete="off" autoFocus aria-invalid={isTaken ? true : undefined}
                        aria-describedby={(touched && trimmed === "") || isTaken ? `${id}-hint` : undefined}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setTouched(true); setName(e.target.value); }}
                        onBlur={() => setTouched(true)}
                        onKeyDown={onNameKey} />
                    {touched && trimmed === "" && <Box as="span" id={`${id}-hint`} css={edit.hint}>{missing}</Box>}
                    {isTaken && <Box as="span" id={`${id}-hint`} css={edit.hintError}>{nameTaken(trimmed)}</Box>}
                    {nameHelp !== undefined && !(touched && trimmed === "") && !isTaken && <Box as="span" css={edit.hint}>{nameHelp}</Box>}
                </Box>
                {children}
                {refused !== undefined && <Box as="span" role="alert" css={edit.hintError} data-refused="">{refused}</Box>}
            </chakra.form>
        </SliceEditPopover>
    );
}
