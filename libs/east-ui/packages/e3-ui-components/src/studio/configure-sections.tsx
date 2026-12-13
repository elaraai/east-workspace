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
import { usePersistedState } from "@elaraai/east-ui-components";
import { keptRead, useSlotStyles, type KeptReader } from "@elaraai/east-ui-components/internal";

import { Fold } from "./seg.js";

/** Kept folded section pairs (`[section, open]`), persisted across reloads when keyed (#1963). */
const NO_KEPT_FOLDS: readonly (readonly [string, boolean])[] = [];
const readKeptFolds: KeptReader<readonly (readonly [string, boolean])[]> = keptRead.array(keptRead.pair(keptRead.string, keptRead.boolean));

/** The sections the author opened or closed, by name, and how one is opened or closed. */
export interface ConfigureFolds {
    /** Whether each section the author opened or closed is open, by its name; a section not here starts as it starts. */
    readonly open: ReadonlyMap<string, boolean>;
    /** Opens or closes a section, by its name. */
    readonly set: (section: string, open: boolean) => void;
}

/**
 * The sections the author opens and closes, held where it is called: a
 * builder holds them for its life (and persists them when given a storage key),
 * so they stay as left across selections and reloads.
 *
 * @param storageKey - Optional persistence key; omitted keeps state in memory alone
 * @returns The sections opened or closed, and how one is
 */
export function useConfigureFolds(storageKey?: string): ConfigureFolds {
    const [own, setOwn] = useState<ReadonlyMap<string, boolean>>(() => new Map());
    const { state: keptEntries, setState: setKeptEntries } = usePersistedState<readonly (readonly [string, boolean])[]>(
        storageKey ?? "studio.configure.folds.ephemeral",
        NO_KEPT_FOLDS,
        readKeptFolds,
    );
    const open = useMemo(
        () => (storageKey === undefined ? own : new Map(keptEntries)),
        [storageKey, own, keptEntries],
    );
    const set = useCallback((section: string, next: boolean) => {
        if (storageKey === undefined) {
            setOwn((was) => new Map([...was, [section, next]]));
            return;
        }
        setKeptEntries((was) => [...new Map([...was, [section, next]])]);
    }, [storageKey, setKeptEntries]);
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
