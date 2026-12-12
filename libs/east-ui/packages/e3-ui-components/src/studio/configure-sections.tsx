/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Configure tab's folding sections (#1961): every section under a
 * visual's wells — its Filter, its Display, its Axes, its Clicks and links,
 * its Alerts and its Fields — is a heading that folds in place ({@link Fold}),
 * saying while it is closed what is set under it (`Display · legend hidden`),
 * its label alone where nothing differs from the kind's own. A kind with
 * nothing in a section draws no such section.
 *
 * Each section starts open, but Axes, which starts open where the selected
 * placement has an axis set. Once the author opens or closes one, it stays so
 * for the builder's life, across selections ({@link useConfigureFolds}): the
 * renderer's state alone, never stored, and never an edit.
 *
 * @packageDocumentation
 */

import { createContext, createElement, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Box } from "@chakra-ui/react";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";

import { Fold } from "./seg.js";

/** The sections the author opened or closed, by name, and how one is opened or closed. */
export interface ConfigureFolds {
    /** Whether each section the author opened or closed is open, by its name; a section not here starts as it starts. */
    readonly open: ReadonlyMap<string, boolean>;
    /** Opens or closes a section, by its name. */
    readonly set: (section: string, open: boolean) => void;
}

/**
 * The sections the author opens and closes, held where it is called: a
 * builder holds them for its life, so they stay as left across selections.
 *
 * @returns The sections opened or closed, and how one is
 */
export function useConfigureFolds(): ConfigureFolds {
    const [open, setOpen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
    const set = useCallback((section: string, next: boolean) => {
        setOpen((was) => new Map([...was, [section, next]]));
    }, []);
    return useMemo(() => ({ open, set }), [open, set]);
}

const ConfigureFoldsContext = createContext<ConfigureFolds | undefined>(undefined);

/**
 * Gives the sections under it the folds they keep.
 *
 * @param props - The folds, and the sections under them
 * @returns The provider
 */
export function ConfigureFoldsProvider({ folds, children }: { folds: ConfigureFolds; children?: ReactNode }) {
    return createElement(ConfigureFoldsContext.Provider, { value: folds }, children);
}

/**
 * Whether a section is open — as the author left it, else as it starts — and
 * how it is opened or closed. With no folds above it, it keeps its own.
 *
 * @param section - Its name
 * @param start - Whether it starts open
 * @returns Whether it is open, and its opener
 */
export function useSectionFold(section: string, start: boolean): readonly [boolean, (open: boolean) => void] {
    const folds = useContext(ConfigureFoldsContext);
    const [own, setOwn] = useState<boolean | undefined>(undefined);
    const left = folds === undefined ? own : folds.open.get(section);
    const set = useCallback((next: boolean) => {
        if (folds === undefined) setOwn(next);
        else folds.set(section, next);
    }, [folds, section]);
    return [left ?? start, set];
}

/** Props of {@link ConfigureSection}. */
export interface ConfigureSectionProps {
    /** Its name (`data-configure-section`): what the author's opening and closing it is kept by. */
    name: string;
    /** Its heading's words. */
    label: string;
    /** What is set under it, said after its heading while it is closed — none says nothing. */
    said: readonly string[];
    /** Whether it starts open — it does unless told otherwise. */
    start?: boolean | undefined;
    /** The part an edit changed under it, tinting its heading while unsaved. */
    changed?: string | undefined;
    /** What it holds, drawn while it is open. */
    children?: ReactNode;
}

/**
 * One section of the Configure tab, a heading that folds in place — see the
 * module docs.
 *
 * @param props - Its name, its heading, what is set under it, how it starts, what changed and what it holds
 * @returns The section
 */
export function ConfigureSection({ name, label, said, start = true, changed, children }: ConfigureSectionProps) {
    const styles = useSlotStyles("studioInspector");
    const [open, setOpen] = useSectionFold(name, start);
    return (
        <Box css={styles.part} data-configure-section={name}>
            <Fold label={label} said={said} open={open} onOpen={setOpen} data-changed={changed}>{children}</Fold>
        </Box>
    );
}
