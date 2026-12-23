/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How a cell edits by its kind, where a host draws the grid (`Record - DX
 * Proposal.md` P2–P4, K2–K4). The cells that step in place: a cycle walks
 * its register's members in their order, a toggle and a boolean flip. A
 * click, Space or ⏎ takes the next state and ⇧ the one before; ⌫ sets a
 * cycle's first member and a toggle or a boolean off — or empties one a clear
 * empties: a toggle or a boolean from data (#1585), and a cycle whose value
 * is optional, over an Option field or from data (east-workspace#1844). Such
 * a cycle has empty as a state between its last member and its first: a step
 * past the last member, or back before the first, lands on it, and the next
 * step leaves it. A key that is a member's label, key
 * or alias sets that member at once. They never open an editor. A title edits out of place:
 * a click, ⏎ or F2 opens it where the host edits it, never in the cell —
 * unless the host opens it nowhere, and then it edits in its cell as a text
 * does. A cell may hold a control (east-workspace#1915) — a button cell's:
 * a press on it, or ⏎ with the ring on its cell, calls the app where it is on,
 * and does nothing where it is off; it is never a click on its row, and edits
 * nothing. The machine asks by the cell's kind, so the gesture is the shared
 * grid's, whatever draws it.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, variant } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { NULL_CELL, clearEmpties, resolveTyped, type SheetColumnMeta, type SheetRegisterIndex } from "./model.js";
import type { SheetGridHost } from "./parts.js";
import type { SheetControlState } from "./sheet-types.js";
import type { SheetCellValue } from "./values.js";

const stringEqual = equalFor(StringType);

/** A step: the next state, the one before, or the first — a cycle's first member, a toggle's or a boolean's off, or empty where a clear empties the cell. */
export type SheetStep = 1 | -1 | "first";

/**
 * Whether a column's cells step in place rather than open an editor.
 *
 * @param meta - The column
 * @returns Whether its cell is a cycle, a toggle or a boolean
 */
export function stepsInPlace(meta: SheetColumnMeta | undefined): boolean {
    return meta?.kind === "cycle" || meta?.kind === "toggle" || meta?.kind === "boolean";
}

/**
 * Whether a column's cells compose themselves in an editor of their own rather than take text (east-workspace#1955):
 * a variant's (its case beside its value) or a calculated column's (its input form and preview). What the machine's
 * `composesAt` asks.
 *
 * @param meta - The column
 * @returns Whether its cell composes itself
 */
export function composesItself(meta: SheetColumnMeta | undefined): boolean {
    return meta?.kind === "variant" || meta?.kind === "calculated";
}

/**
 * Whether a column's cells edit out of place: the host opens them where it
 * edits them, and no editor, typing, paste or clear reaches them in the grid.
 * A host that opens nothing — a Record with no inspector — edits a title in
 * its cell, as a text.
 *
 * @param meta - The column
 * @param host - The host's grid; `undefined` for the Sheet's own
 * @returns Whether its cell is a title the host opens
 */
export function editsOutOfPlace(meta: SheetColumnMeta | undefined, host: Pick<SheetGridHost, "onOpen"> | undefined): boolean {
    return meta?.kind === "title" && host?.onOpen !== undefined;
}

/** A button cell's control for its row (east-workspace#1915): on or off, why it is off, and what it does for the row. */
export interface SheetButtonControl {
    /** `on`, a press calls the app; `off`, it takes no press. */
    state: SheetControlState;
    /** Why it is off, as the app says it — its title, and the strip's words; `undefined` while it is on. */
    reason: string | undefined;
    /** What it does for the row, as the app says it — the strip's words; `undefined` where the app says nothing. */
    tip: string | undefined;
}

/**
 * A button cell's control for its row (east-workspace#1915), read from the rule cells its column names: none where the
 * row's `when` cell is false, or the row is one added here and never saved — no row the app knows of, so none a press
 * could name to it — else off where its `disabled` cell holds a reason, and on where it holds none.
 *
 * @param meta - The column
 * @param cells - The row's cells, its rule cells among them
 * @param added - Whether the row is one added here, never saved
 * @returns The control; `undefined` for a row left without one, and for any column but a button's
 */
export function buttonControl(meta: SheetColumnMeta | undefined, cells: ReadonlyMap<string, SheetCellValue>, added: boolean): SheetButtonControl | undefined {
    const kind = meta?.raw.kind;
    if (kind?.type !== "button" || added) return undefined;
    const rule = (key: string | undefined): SheetCellValue | undefined => (key === undefined ? undefined : cells.get(key));
    const when = rule(getSomeorUndefined(kind.value.when));
    if (when?.type === "Boolean" && !when.value) return undefined;
    const off = rule(getSomeorUndefined(kind.value.disabled));
    const tip = rule(getSomeorUndefined(kind.value.tip));
    return {
        state: off?.type === "String" ? "off" : "on",
        reason: off?.type === "String" ? off.value : undefined,
        tip: tip?.type === "String" && tip.value !== "" ? tip.value : undefined,
    };
}

/**
 * The control a cell holds (east-workspace#1915), by its column's kind: a button's, on or off for its row; none for any
 * other kind. What the machine asks of a press and of ⏎ (`SheetMachineCtx.controlAt`).
 *
 * @param meta - The column
 * @param cells - The row's cells
 * @param added - Whether the row is one added here, never saved
 * @returns `on`, `off`, or `undefined` where the cell holds none
 */
export function controlOf(meta: SheetColumnMeta | undefined, cells: ReadonlyMap<string, SheetCellValue>, added: boolean): SheetControlState | undefined {
    switch (meta?.kind) {
        case "button": return buttonControl(meta, cells, added)?.state;
        default: return undefined;
    }
}

/**
 * What a press of a cell's control calls (east-workspace#1915), by its column's kind: a button's, the app's `onPress`
 * with the row's id, which the payload reads back as the row's key.
 *
 * @param meta - The column
 * @returns The call; `undefined` for a column whose cells hold no control
 */
export function pressOf(meta: SheetColumnMeta | undefined): ((id: string) => void) | undefined {
    const kind = meta?.raw.kind;
    switch (kind?.type) {
        case "button": {
            const press = kind.value.press;
            return (id) => { press(id); };
        }
        default: return undefined;
    }
}

/**
 * A boolean's or a toggle's typed text as its state: a toggle's own words
 * first, then the words every checkbox reads.
 *
 * @param meta - The boolean or toggle column
 * @param text - What was typed
 * @returns The state, or `undefined` for text that names none
 */
export function booleanOf(meta: SheetColumnMeta, text: string): boolean | undefined {
    const typed = text.trim().toLowerCase();
    if (meta.states !== undefined) {
        if (stringEqual(typed, meta.states.on.toLowerCase())) return true;
        if (stringEqual(typed, meta.states.off.toLowerCase())) return false;
    }
    if (["true", "yes", "y", "1", "x", "on"].some((word) => stringEqual(word, typed))) return true;
    if (["false", "no", "n", "0", "off"].some((word) => stringEqual(word, typed))) return false;
    return undefined;
}

/**
 * A stepping cell's next state: a cycle's next member in the register's
 * order, round to the first — from no member, the first (the last going
 * back) — or its first; a toggle's or a boolean's other state, or its first:
 * off, or empty where a clear empties it. A cycle whose cell a clear empties
 * ({@link clearEmpties}, east-workspace#1844) goes to empty in the first's
 * place, and past its last member or back before its first, never round.
 *
 * @param meta - The column
 * @param cell - The cell as it stands
 * @param registers - The registers
 * @param step - Which way, or the first
 * @returns The cell after the step; `undefined` for a column that does not step, or a step it does not take
 */
export function stepCell(meta: SheetColumnMeta | undefined, cell: SheetCellValue | undefined, registers: SheetRegisterIndex, step: SheetStep): SheetCellValue | undefined {
    if (meta === undefined) return undefined;
    switch (meta.kind) {
        case "cycle": {
            const members = registers.byName.get(meta.register ?? "") ?? [];
            const n = members.length;
            if (n === 0) return undefined;
            // ⌫: empty where a clear empties the cell (east-workspace#1844), else the first member.
            if (step === "first") return clearEmpties(meta) ? NULL_CELL : variant("String", members[0]!.key);
            const at = cell?.type === "String" ? members.findIndex((m) => stringEqual(m.key, cell.value)) : -1;
            // From no member — empty among them — the first, or the last going back.
            if (at < 0) return variant("String", members[step > 0 ? 0 : n - 1]!.key);
            const next = at + step;
            // Past the last member, or back before the first: empty where a clear empties the cell, else round.
            if (next < 0 || next >= n) return clearEmpties(meta) ? NULL_CELL : variant("String", members[(next + n) % n]!.key);
            return variant("String", members[next]!.key);
        }
        case "toggle":
        case "boolean":
            // ⌫ (#1585): off, as a cycle goes back to its first — empty where a clear empties it, a column from data's
            // whose clear removes its entry; a toggle or a boolean over a field goes to off.
            if (step === "first") return getSomeorUndefined(meta.raw.from)?.clears === true ? NULL_CELL : variant("Boolean", false);
            return variant("Boolean", !(cell?.type === "Boolean" && cell.value));
        default:
            return undefined;
    }
}

/**
 * The cell a key sets on a stepping cell (K4): on a cycle, the member the
 * key names — by its key or an alias, else by its label, as every register
 * column is typed; nothing on a toggle or a boolean.
 *
 * @param meta - The column
 * @param key - The key pressed
 * @param registers - The registers
 * @returns The cell, or `undefined` where the key names no member
 */
export function keyedCell(meta: SheetColumnMeta | undefined, key: string, registers: SheetRegisterIndex): SheetCellValue | undefined {
    if (meta?.kind !== "cycle" || key.trim() === "") return undefined;
    const member = resolveTyped(registers, meta.register, key);
    return member === undefined ? undefined : variant("String", member.key);
}
